import {
  INVITATION_ENDED_REFUSAL,
  INVITATION_USED_REFUSAL,
  type LinkDescription,
} from "@t3tools/contracts/j5";

/** What the page shows for a link before anything is spent. */
export type JoinPageState =
  /** Not a J5 link, or nothing can be said of it: upstream's pairing page takes it. */
  | { readonly kind: "upstream" }
  | { readonly kind: "dead" }
  /** An invitation, told apart as used or ended (J5 Connect AC23). */
  | { readonly kind: "invitation-used" }
  | { readonly kind: "invitation-ended" }
  /**
   * An invitation opened in a browser already paired here, a suspended person's included: no
   * sign-in starts, and the page says who they are (J5 Connect AC58, AC172).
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
    const { device, signIn } = input.body;
    // Only an invitation, used by signing in, works (J5 Connect AC8, AC170).
    if (signIn === null) return { kind: "dead" };
    // An invitation never changes the access of someone already here, so nothing starts
    // (People and access AC33).
    if (device.state === "paired") {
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
