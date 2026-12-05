import {
  INVITATION_ENDED_REFUSAL,
  INVITATION_USED_REFUSAL,
  type LinkDescription,
  type LinkOpens,
} from "@t3tools/contracts/j5";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";

/** What the page shows for a link before anything is spent. */
export type JoinPageState =
  /** Not a J5 link, or nothing can be said of it: upstream's pairing page takes it. */
  | { readonly kind: "upstream" }
  | { readonly kind: "dead" }
  /** An invitation, told apart as used or ended (J5 Connect AC23). */
  | { readonly kind: "invitation-used" }
  | { readonly kind: "invitation-ended" }
  /**
   * An invitation opened in a browser already paired here, adding nothing for that person: no
   * sign-in starts (J5 Connect AC58).
   */
  | {
      readonly kind: "already-here";
      readonly name: string | null;
      /** The server's name when the description gave it; a refusal doesn't. */
      readonly server: string | null;
    }
  | { readonly kind: "described"; readonly description: LinkDescription };

/** How long the page waits to be told what a link opens before upstream's page takes it. */
export const DESCRIBE_TIMEOUT_MS = 5_000;

/**
 * Only a link carrying J5's mark is J5's; an ordinary pairing link goes to upstream's page at once,
 * with no request made. A marked link the server refuses to describe does not work, one state
 * whatever the reason (AC42). When the server cannot be asked or does not answer in time (`status`
 * is `null`), upstream's page takes it.
 */
export function joinPageState(input: {
  readonly marked: boolean;
  readonly status: number | null;
  readonly body: unknown;
}): JoinPageState {
  if (!input.marked) return { kind: "upstream" };
  if (input.status === 200 && isDescription(input.body)) {
    const { device, signIn, use } = input.body;
    // One for one person adds nothing for someone already here; one for many adds nothing they
    // already reach.
    if (signIn !== null && device.state === "paired" && (use === "one" || device.reaches)) {
      return { kind: "already-here", name: device.name, server: input.body.serverName };
    }
    return { kind: "described", description: input.body };
  }
  const refusal = invitationRefusal(input.status ?? 0, input.body);
  const paired = pairedOf(input.body);
  if (refusal !== null && paired !== null) {
    return { kind: "already-here", name: paired.name, server: null };
  }
  if (refusal === "invitation-used") return { kind: "invitation-used" };
  if (refusal === "invitation-ended") return { kind: "invitation-ended" };
  if (input.status === 404) return { kind: "dead" };
  return { kind: "upstream" };
}

/** Who the browser is, told with a used or ended invitation when it is paired here. */
const pairedOf = (body: unknown): { readonly name: string | null } | null => {
  if (typeof body !== "object" || body === null || !("paired" in body)) return null;
  const paired = (body as { readonly paired: unknown }).paired;
  if (typeof paired !== "object" || paired === null) return null;
  const name = (paired as { readonly name?: unknown }).name;
  return { name: typeof name === "string" ? name : null };
};

/** Whether the server refused an invitation as used or ended; `null` for any other answer. */
export function invitationRefusal(
  status: number,
  body: unknown,
): "invitation-used" | "invitation-ended" | null {
  const error =
    typeof body === "object" && body !== null && "error" in body
      ? (body as { readonly error: unknown }).error
      : null;
  if (status === 410 && error === INVITATION_USED_REFUSAL) return "invitation-used";
  if (status === 404 && error === INVITATION_ENDED_REFUSAL) return "invitation-ended";
  return null;
}

/**
 * What the page asks of the person, from what the browser already is on the server (design §4):
 * a name to give, prefilled for a link that names someone; nothing for a browser already on the
 * server joining a link for many (AC33); or a refusal that leaves the link usable (AC32, AC43).
 */
export type JoinView =
  | { readonly kind: "name"; readonly prefill: string; readonly placeholder: string | null }
  | { readonly kind: "confirm" }
  | { readonly kind: "as-yourself"; readonly name: string | null }
  | { readonly kind: "someone-elses"; readonly name: string | null }
  | { readonly kind: "already-yours" };

export function joinView(description: LinkDescription, resolve: MessageResolver = m): JoinView {
  const { device } = description;
  if (description.use === "one" && device.state === "paired") {
    return device.samePerson
      ? { kind: "already-yours" }
      : { kind: "someone-elses", name: description.personName };
  }
  if (description.use === "many" && device.state === "paired") {
    return { kind: "as-yourself", name: device.name };
  }
  // A device link pairs a further device of someone already on the server, under their name.
  if (description.kind === "device") return { kind: "confirm" };
  return description.personName === null
    ? {
        kind: "name",
        prefill: "",
        placeholder: resolve(
          msg("What should people and agents on {server} call you?", {
            server: description.serverName,
          }),
        ),
      }
    : { kind: "name", prefill: description.personName, placeholder: null };
}

/**
 * The refusals the join route answers with a reason the page words itself. `invalid_request` is
 * a join without a name where one is needed, as when the browser joining as itself turns out to
 * be no one's: the page then asks for a name.
 */
export type JoinRefusal =
  | "dead"
  | "name_taken"
  | "paired_as_someone_else"
  | "already_yours"
  | "invalid_request";

export function joinRefusal(status: number, body: unknown): JoinRefusal | null {
  const error =
    typeof body === "object" && body !== null && "error" in body
      ? (body as { readonly error: unknown }).error
      : null;
  if (status === 404) return "dead";
  if (status === 400 && error === "invalid_request") return "invalid_request";
  if (status === 409 && error === "name_taken") return "name_taken";
  if (status === 409 && error === "paired_as_someone_else") return "paired_as_someone_else";
  if (status === 409 && error === "already_yours") return "already_yours";
  return null;
}

/** "Someone on openclaw already has that name." and the rest, by refusal. */
export function refusalWords(
  refusal: JoinRefusal,
  description: LinkDescription,
  resolve: MessageResolver = m,
): string {
  const server = description.serverName;
  switch (refusal) {
    case "dead":
      return resolve(
        msg(
          "This link does not work. It may have been used, expired or revoked. Ask whoever sent it for a new one.",
        ),
      );
    // A browser already on the server joins a link for many as itself, but is turned away by a
    // link for one person.
    case "name_taken":
      return description.kind === "device"
        ? resolve(msg("Someone on {server} already has that name.", { server }))
        : description.use === "many"
          ? resolve(
              msg(
                "Someone on {server} already has that name. If it is yours, open the link on the device you paired before, or ask for a link for this device.",
                { server },
              ),
            )
          : resolve(
              msg(
                "Someone on {server} already has that name. If it is yours, ask whoever sent this link for a link for this device.",
                { server },
              ),
            );
    case "paired_as_someone_else":
      return someoneElsesWords(description.personName, resolve);
    case "already_yours":
      return resolve(ALREADY_YOURS);
    case "invalid_request":
      return resolve(msg("Give the name people and agents should call you, then join."));
  }
}

export const ALREADY_YOURS = msg(
  "This device is already yours. Open the link on the device you want to add.",
);

export const someoneElsesWords = (name: string | null, resolve: MessageResolver = m) =>
  name === null
    ? resolve(
        msg("This link is for someone new, and this device is already someone's. Send it to them."),
      )
    : resolve(msg("This link is for {name}. Send it to them.", { name }));

const opensWords = (opens: LinkOpens) => ({
  title:
    opens.kind === "server"
      ? null
      : opens.kind === "project"
        ? opens.projectTitle
        : opens.threadTitle,
});

/** "This link adds <thread> as a Viewer." for a browser already on the server (AC33). */
export function asYourselfWords(
  description: LinkDescription,
  name: string | null,
  resolve: MessageResolver = m,
): string {
  const { title } = opensWords(description.opens);
  const server = description.serverName;
  // Each level is its own sentence, so a language can make the level's words agree.
  const level = description.level ?? "viewer";
  if (name === null) {
    return title === null
      ? resolve(
          msg(
            "{level, select, viewer {You are already on {server}. This link adds the whole server as a Viewer.} collaborator {You are already on {server}. This link adds the whole server as a Collaborator.} other {You are already on {server}. This link adds the whole server as an Owner.}}",
            { server, level },
          ),
        )
      : resolve(
          msg(
            "{level, select, viewer {You are already on {server}. This link adds {title} as a Viewer.} collaborator {You are already on {server}. This link adds {title} as a Collaborator.} other {You are already on {server}. This link adds {title} as an Owner.}}",
            { server, title, level },
          ),
        );
  }
  // A name that ends in a full stop, "Priya K.", ends the sentence itself.
  if (name.endsWith(".")) {
    return title === null
      ? resolve(
          msg(
            "{level, select, viewer {You are already on {server} as {name} This link adds the whole server as a Viewer.} collaborator {You are already on {server} as {name} This link adds the whole server as a Collaborator.} other {You are already on {server} as {name} This link adds the whole server as an Owner.}}",
            { server, name, level },
          ),
        )
      : resolve(
          msg(
            "{level, select, viewer {You are already on {server} as {name} This link adds {title} as a Viewer.} collaborator {You are already on {server} as {name} This link adds {title} as a Collaborator.} other {You are already on {server} as {name} This link adds {title} as an Owner.}}",
            { server, name, title, level },
          ),
        );
  }
  return title === null
    ? resolve(
        msg(
          "{level, select, viewer {You are already on {server} as {name}. This link adds the whole server as a Viewer.} collaborator {You are already on {server} as {name}. This link adds the whole server as a Collaborator.} other {You are already on {server} as {name}. This link adds the whole server as an Owner.}}",
          { server, name, level },
        ),
      )
    : resolve(
        msg(
          "{level, select, viewer {You are already on {server} as {name}. This link adds {title} as a Viewer.} collaborator {You are already on {server} as {name}. This link adds {title} as a Collaborator.} other {You are already on {server} as {name}. This link adds {title} as an Owner.}}",
          { server, name, title, level },
        ),
      );
}

function isDescription(body: unknown): body is LinkDescription {
  if (typeof body !== "object" || body === null) return false;
  const value = body as Partial<LinkDescription>;
  return (
    (value.kind === "device" || value.kind === "invite") &&
    (value.use === "one" || value.use === "many") &&
    typeof value.serverName === "string" &&
    typeof value.opens === "object" &&
    value.opens !== null &&
    typeof value.device === "object" &&
    value.device !== null
  );
}
