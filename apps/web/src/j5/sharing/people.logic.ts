import type {
  HeldPersonLevel,
  PeopleEntry,
  PeopleLink,
  PersonDevice,
  PersonLevel,
  PersonScope,
  ScopePerson,
  ScopeReach,
} from "@t3tools/contracts/j5";
import { LEVEL_PERMISSIONS, levelReaches } from "@t3tools/contracts/j5";
import {
  levelLabel,
  levelsAt,
  raisesToWriting,
  removePersonWarning,
  writingWarning,
} from "@t3tools/client-runtime/j5/sharing";
import { AUTH_SCOPE_OPTIONS } from "@t3tools/shared/authScopeOptions";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { lifetimeLeft } from "./shareLink.logic";

export { levelLabel, levelsAt, raisesToWriting, removePersonWarning, writingWarning };

export const sameScope = (left: PersonScope, right: PersonScope) =>
  left.kind === "server"
    ? right.kind === "server"
    : left.kind === "project"
      ? right.kind === "project" && left.projectId === right.projectId
      : right.kind === "thread" && left.threadId === right.threadId;

const RANK: Record<PersonLevel, number> = { owner: 0, collaborator: 1, viewer: 2 };

/**
 * One row of the Share dialog's "Who has it" list. `here` is the level held on the thing being
 * shared itself, which an Owner changes or removes in the dialog; `wider` is the highest level
 * held somewhere that covers it, shown with that place and changed only there (AC36).
 */
export interface AccessRow {
  readonly personId: string | null;
  readonly name: string | null;
  /** The account's verified email, for the person's card (AC76). */
  readonly email: string | null;
  readonly level: PersonLevel;
  readonly here: PersonLevel | null;
  readonly wider: ScopeReach | null;
  readonly firstOwner: boolean;
  readonly you: boolean;
}

const VIA_FOR: Record<PersonScope["kind"], ScopeReach["via"]> = {
  server: "server",
  project: "project",
  thread: "thread",
};

const byStanding = (left: AccessRow, right: AccessRow) =>
  RANK[left.level] - RANK[right.level] || (left.name ?? "").localeCompare(right.name ?? "");

/** Everyone who reaches a thread or project, as the server answers it, Owners first. */
export function accessRowsFromScope(
  people: ReadonlyArray<ScopePerson>,
  scope: PersonScope,
): ReadonlyArray<AccessRow> {
  const via = VIA_FOR[scope.kind];
  return people
    .map((person) => {
      const here = person.via.find((reach) => reach.via === via) ?? null;
      const wider =
        person.via
          .filter((reach) => reach.via !== via)
          .toSorted((left, right) => RANK[left.level] - RANK[right.level])[0] ?? null;
      return {
        personId: person.personId,
        name: person.name,
        email: person.email ?? null,
        level: person.level,
        here: here?.level ?? null,
        wider,
        firstOwner: person.firstOwner,
        you: person.you,
      };
    })
    .toSorted(byStanding);
}

/** Everyone with a level at server scope, from an Owner's list of people, Owners first. */
export function accessRowsForServer(people: ReadonlyArray<PeopleEntry>): ReadonlyArray<AccessRow> {
  return people
    .flatMap((person) => {
      const held = person.levels.find((level) => level.scope.kind === "server");
      return held === undefined
        ? []
        : [
            {
              personId: person.personId,
              name: person.name,
              email: person.signIn?.email ?? null,
              level: held.level,
              here: held.level,
              wider: null,
              firstOwner: person.firstOwner,
              you: person.you,
            },
          ];
    })
    .toSorted(byStanding);
}

/** "Owner · server", "Viewer · via Live test repo": where a wider level is held. */
export function widerLabel(reach: ScopeReach, resolve: MessageResolver = m): string {
  const level = levelLabel(reach.level, resolve);
  const place = reach.scopeTitle;
  switch (reach.via) {
    case "server":
      return resolve(
        msg("{level} · server", { $context: "an access level held on the whole server", level }),
      );
    case "project":
      return place === null
        ? resolve(msg("{level} · via its project", { level }))
        : resolve(msg("{level} · via {place}", { level, place }));
    case "ancestor":
      return place === null
        ? resolve(msg("{level} · via the thread above", { level }))
        : resolve(msg("{level} · via {place}", { level, place }));
    case "thread":
      return level;
  }
}

/** What sharing a thing gives away, said every time (AC37). */
export function historyNote(scope: PersonScope, resolve: MessageResolver = m): string {
  switch (scope.kind) {
    case "thread":
      return resolve(
        msg("Sharing a thread shares the agent's whole history, including any agents it spawned."),
      );
    case "project":
      return resolve(
        msg(
          "Sharing a project shares every thread in it and its artifacts, including any agents they spawned.",
        ),
      );
    case "server":
      return resolve(
        msg(
          "Sharing the server shares every project and thread on it, including any agents they spawned.",
        ),
      );
  }
}

/** The instant `useNowMinute` names: its UTC minute carries no zone, so a bare parse is local. */
export const minuteMs = (nowMinute: string) => Date.parse(`${nowMinute}:00Z`);

/** Whether a link is still in force: it can be copied again or revoked (AC41). */
export const linkInForce = (link: PeopleLink, nowMs: number) =>
  link.expiresAt.epochMilliseconds > nowMs;

/** "Anyone with the link · Viewer · 6 days left · 2 joined", or "link unused · 2 days left". */
export function linkMeta(link: PeopleLink, nowMs: number, resolve: MessageResolver = m): string {
  const left = lifetimeLeft(link.expiresAt.epochMilliseconds, nowMs, resolve);
  const { joined } = link;
  if (link.use === "one") {
    // An invitation's list never calls it a link.
    if (link.signIn) {
      return left === null
        ? resolve(msg("not used yet · expired"))
        : resolve(msg("not used yet · {left} left", { left }));
    }
    return left === null
      ? resolve(msg("link unused · expired"))
      : resolve(msg("link unused · {left} left", { left }));
  }
  if (link.level === null) {
    return left === null
      ? resolve(msg("Anyone with the link · expired · {joined} joined", { joined }))
      : resolve(msg("Anyone with the link · {left} left · {joined} joined", { left, joined }));
  }
  const level = levelLabel(link.level, resolve);
  return left === null
    ? resolve(msg("Anyone with the link · {level} · expired · {joined} joined", { level, joined }))
    : resolve(
        msg("Anyone with the link · {level} · {left} left · {joined} joined", {
          level,
          left,
          joined,
        }),
      );
}

/** The person someone typed, when the name is exactly one already on the server (AC44's rule). */
export function personNamed(people: ReadonlyArray<PeopleEntry>, typed: string): PeopleEntry | null {
  const key = nameKey(typed);
  if (key === "") return null;
  return people.find((person) => person.name !== null && nameKey(person.name) === key) ?? null;
}

/**
 * Who "Add a person" is for, and the people offered as the Owner types. On a joined server the
 * field is an invitation's label, which never picks a person (People and access AC53; J5 Connect AC170): an
 * Owner raises someone already here from their row in People (AC35).
 */
export function addingFor(
  people: ReadonlyArray<PeopleEntry>,
  typed: string,
  joined: boolean,
): { readonly existing: PeopleEntry | null; readonly matches: ReadonlyArray<PeopleEntry> } {
  if (joined) return { existing: null, matches: [] };
  const existing = personNamed(people, typed);
  return { existing, matches: existing === null ? peopleMatching(people, typed) : [] };
}

/** The people whose name holds what was typed, offered as the Owner types. */
function peopleMatching(
  people: ReadonlyArray<PeopleEntry>,
  typed: string,
): ReadonlyArray<PeopleEntry> {
  const key = nameKey(typed);
  if (key === "") return [];
  return people.filter((person) => person.name !== null && nameKey(person.name).includes(key));
}

// Names are compared without case and surrounding or repeated whitespace (AC44).
const nameKey = (name: string) => name.trim().replace(/\s+/gu, " ").toLowerCase();

export function filterPeople(
  people: ReadonlyArray<PeopleEntry>,
  query: string,
  resolve: MessageResolver = m,
): ReadonlyArray<PeopleEntry> {
  const key = nameKey(query);
  if (key === "") return people;
  // Matches the label People shows for a person with no name.
  const unnamed = resolve(msg("Someone without a name yet"));
  return people.filter(
    (person) =>
      nameKey(person.name ?? unnamed).includes(key) || person.personId.toLowerCase().includes(key),
  );
}

/** One part of a person's summary: a level and where it is held. */
export type SummaryPart =
  | { readonly kind: "server"; readonly level: PersonLevel }
  | { readonly kind: "project"; readonly level: PersonLevel; readonly projectId: string }
  | { readonly kind: "threads"; readonly level: PersonLevel; readonly count: number };

/**
 * What a person holds, highest first, for the line under their name: "Owner · whole server",
 * "Collaborator · [icon] Live test repo · Viewer · 1 thread". Threads at one level are counted.
 */
export function summaryParts(levels: ReadonlyArray<HeldPersonLevel>): ReadonlyArray<SummaryPart> {
  const parts: SummaryPart[] = [];
  for (const level of ["owner", "collaborator", "viewer"] as const) {
    const held = levels.filter((entry) => entry.level === level);
    if (held.some((entry) => entry.scope.kind === "server")) parts.push({ kind: "server", level });
    for (const entry of held) {
      if (entry.scope.kind === "project") {
        parts.push({ kind: "project", level, projectId: entry.scope.projectId });
      }
    }
    const threads = held.filter((entry) => entry.scope.kind === "thread").length;
    if (threads > 0) parts.push({ kind: "threads", level, count: threads });
  }
  return parts;
}

export const devicesLabel = (devices: number, resolve: MessageResolver = m) =>
  devices === 0
    ? resolve(msg("no devices"))
    : resolve(
        msg("{devices, plural, one {{devices} device} other {{devices} devices}}", { devices }),
      );

export const threadsLabel = (threads: number, resolve: MessageResolver = m) =>
  resolve(msg("{threads, plural, one {{threads} thread} other {{threads} threads}}", { threads }));

/** "Desktop · Linux · Chrome", from what the device said of itself when it paired. */
export function deviceLabel(device: PersonDevice, resolve: MessageResolver = m): string {
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- session metadata a device gave of itself, not an RPC client
  const { deviceType, os, browser } = device.client;
  const parts = [
    deviceType === "unknown" ? null : `${deviceType[0]?.toUpperCase()}${deviceType.slice(1)}`,
    os ?? null,
    browser ?? null,
  ].filter((part): part is string => part !== null && part !== "");
  return parts.length === 0 ? resolve(msg("Unknown device")) : parts.join(" · ");
}

/**
 * The permissions a device was paired with in Connections or by `--scope`, by upstream's own
 * labels; `null` for a device paired with none, or with every permission, which holds nothing
 * back. A device keeps only these, whatever its person's level (AC18), so one frozen narrow can be
 * found here and paired again.
 */
export function deviceCeiling(
  device: Pick<PersonDevice, "ceiling">,
  resolve: MessageResolver = m,
): ReadonlyArray<string> | null {
  const { ceiling } = device;
  if (ceiling === null || LEVEL_PERMISSIONS.owner.every((scope) => ceiling.includes(scope))) {
    return null;
  }
  return ceiling.map((scope) => {
    const title = AUTH_SCOPE_OPTIONS.find((option) => option.scope === scope)?.title;
    return title === undefined ? scope : resolve(title);
  });
}

/** What an Owner is told before one level is removed. */
/** "Make Collaborator": the button that gives someone a level. One string per level, via select. */
export const makeLevelLabel = (level: PersonLevel, resolve: MessageResolver = m) =>
  resolve(
    msg(
      "{level, select, viewer {Make Viewer} collaborator {Make Collaborator} other {Make Owner}}",
      { level, $context: "button that gives someone a level" },
    ),
  );

/** The People menu's items that widen a person to a project, or the whole server, at a level. */
export const widenLabel = (
  level: PersonLevel,
  to: "project" | "server",
  resolve: MessageResolver = m,
) =>
  to === "project"
    ? resolve(
        msg(
          "{level, select, viewer {Make Viewer on project} collaborator {Make Collaborator on project} other {Make Owner on project}}",
          { level },
        ),
      )
    : resolve(
        msg(
          "{level, select, viewer {Make Viewer on whole server…} collaborator {Make Collaborator on whole server…} other {Make Owner on whole server…}}",
          { level },
        ),
      );

/** The question before widening someone; `title` is the project's, `null` the whole server. */
export function widenQuestion(
  level: PersonLevel,
  name: string | null,
  title: string | null,
  resolve: MessageResolver = m,
) {
  if (title === null)
    return name === null
      ? resolve(
          msg(
            "{level, select, viewer {Make this person Viewer on the whole server?} collaborator {Make this person Collaborator on the whole server?} other {Make this person Owner on the whole server?}}",
            { level },
          ),
        )
      : resolve(
          msg(
            "{level, select, viewer {Make {name} Viewer on the whole server?} collaborator {Make {name} Collaborator on the whole server?} other {Make {name} Owner on the whole server?}}",
            { level, name },
          ),
        );
  return name === null
    ? resolve(
        msg(
          "{level, select, viewer {Make this person Viewer on {title}?} collaborator {Make this person Collaborator on {title}?} other {Make this person Owner on {title}?}}",
          { level, title },
        ),
      )
    : resolve(
        msg(
          "{level, select, viewer {Make {name} Viewer on {title}?} collaborator {Make {name} Collaborator on {title}?} other {Make {name} Owner on {title}?}}",
          { level, name, title },
        ),
      );
}

/**
 * Where a level is held, as a sentence names it: the whole server, or a project or thread by its
 * title, `null` when it is no longer listed. Sentences pick their words with `select` on `where`.
 */
export type HeldPlace =
  | { readonly kind: "server" }
  | { readonly kind: "project" | "thread"; readonly title: string | null };

export const heldPlaceVariables = (place: HeldPlace) => ({
  where:
    place.kind === "server"
      ? "server"
      : place.title !== null
        ? "named"
        : place.kind === "project"
          ? "missingProject"
          : "missingThread",
  title: place.kind === "server" ? "" : (place.title ?? ""),
});

/** The place on its own, as a row's label. */
export const heldPlaceLabel = (place: HeldPlace, resolve: MessageResolver = m) =>
  resolve(
    msg(
      "{where, select, server {whole server} missingProject {a project that is no longer listed} missingThread {a thread that is no longer listed} other {{title}}}",
      { ...heldPlaceVariables(place), $context: "where a level is held" },
    ),
  );

export function removeLevelWarning(
  name: string | null,
  place: HeldPlace,
  resolve: MessageResolver = m,
): string {
  const values = heldPlaceVariables(place);
  return name === null
    ? resolve(
        msg(
          "{where, select, server {Take whole server away from this person? It leaves their list unless something wider still covers it.} missingProject {Take a project that is no longer listed away from this person? It leaves their list unless something wider still covers it.} missingThread {Take a thread that is no longer listed away from this person? It leaves their list unless something wider still covers it.} other {Take {title} away from this person? It leaves their list unless something wider still covers it.}}",
          values,
        ),
      )
    : resolve(
        msg(
          "{where, select, server {Take whole server away from {name}? It leaves their list unless something wider still covers it.} missingProject {Take a project that is no longer listed away from {name}? It leaves their list unless something wider still covers it.} missingThread {Take a thread that is no longer listed away from {name}? It leaves their list unless something wider still covers it.} other {Take {title} away from {name}? It leaves their list unless something wider still covers it.}}",
          { ...values, name },
        ),
      );
}

/** What a person is told before leaving a scope they hold (AC48); `title` is `null` when unknown. */
export function leaveWording(
  scope: PersonScope,
  title: string | null,
  resolve: MessageResolver = m,
) {
  return {
    title:
      title !== null
        ? resolve(msg("Leave {title}?", { title }))
        : scope.kind === "thread"
          ? resolve(msg("Leave this thread?"))
          : scope.kind === "project"
            ? resolve(msg("Leave this project?"))
            : resolve(msg("Leave this server?")),
    description:
      scope.kind === "thread"
        ? resolve(
            msg("It disappears from your list. To get it back, ask an Owner to share it again."),
          )
        : scope.kind === "project"
          ? resolve(
              msg(
                "Every thread in it disappears from your list. To get them back, ask an Owner to share it again.",
              ),
            )
          : resolve(
              msg(
                "Everything on this server that you reach through it disappears from your list. To get it back, ask an Owner to share it again.",
              ),
            ),
  };
}

/**
 * What one row of "Who has it" says (AC26, AC36): the level the person reaches the thing with and,
 * when it comes from a wider scope, that scope; and whether a level held on the thing itself is
 * shown beside it, as its own control. A level held here that a wider one outranks is still the
 * one an Owner changes here, so it is labelled as this thing's.
 */
export function accessRowView(
  row: AccessRow,
  resolve: MessageResolver = m,
): {
  readonly effective: string;
  /** The level held on the thing itself, when there is one. */
  readonly here: PersonLevel | null;
  /** Whether that level is not the one the person reaches the thing with. */
  readonly hereIsOutranked: boolean;
} {
  const widerWins =
    row.wider !== null && (row.here === null || RANK[row.wider.level] < RANK[row.here]);
  return {
    effective:
      widerWins && row.wider !== null
        ? widerLabel(row.wider, resolve)
        : levelLabel(row.level, resolve),
    here: row.here,
    hereIsOutranked: widerWins && row.here !== null,
  };
}

/**
 * Where each link in force on a thing is listed (AC41): a further-device link under the person
 * it is for, when they are in the list, and every other link after the list, an unused link for
 * one person named by the name it offers.
 */
export function placeLinks(input: {
  readonly links: ReadonlyArray<PeopleLink>;
  readonly scope: PersonScope;
  readonly listed: ReadonlySet<string>;
  readonly nowMs: number;
}): {
  readonly underPerson: ReadonlyMap<string, ReadonlyArray<PeopleLink>>;
  readonly after: ReadonlyArray<PeopleLink>;
} {
  const underPerson = new Map<string, PeopleLink[]>();
  const after: PeopleLink[] = [];
  for (const link of input.links) {
    if (!linkInForce(link, input.nowMs)) continue;
    if (link.kind === "device") {
      if (link.personId === null || !input.listed.has(link.personId)) continue;
      underPerson.set(link.personId, [...(underPerson.get(link.personId) ?? []), link]);
      continue;
    }
    if (link.scope === null || !sameScope(link.scope, input.scope)) continue;
    if (link.personId !== null && input.listed.has(link.personId)) {
      underPerson.set(link.personId, [...(underPerson.get(link.personId) ?? []), link]);
    } else after.push(link);
  }
  return { underPerson, after };
}

/**
 * The projects whose people someone who manages no access is shown on People (AC26): each listed
 * project they hold a level on, and every listed project when they hold the server, in the
 * server's order. A thread's people are shown on the thread.
 */
export function rosterProjectIds(
  levels: ReadonlyArray<HeldPersonLevel>,
  listedProjectIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  if (levels.some((held) => held.scope.kind === "server")) return listedProjectIds;
  const held = new Set<string>(
    levels.flatMap((level) => (level.scope.kind === "project" ? [level.scope.projectId] : [])),
  );
  return listedProjectIds.filter((projectId) => held.has(projectId));
}

/**
 * Whether People has a server to show, or why not. A client lists no server for a moment while
 * it starts, and again while a renewed session reloads it, so an empty list means "starting"
 * unless the client has no server of its own at all (the desktop app with its local server off)
 * and the list has been read.
 */
export function peopleServerState(input: {
  readonly catalogReady: boolean;
  readonly listed: number;
  readonly hasOwnServer: boolean;
}): "ready" | "starting" | "none" {
  if (input.listed > 0) return "ready";
  return input.catalogReady && !input.hasOwnServer ? "none" : "starting";
}

/**
 * Where an Owner can widen a person, by level: at their highest level, the server and then each
 * listed project not yet reached at it, in server order; nothing when they already hold the server
 * at that level, as an Owner does. Narrower levels stay for the Owner to remove. Someone who holds
 * no level gets every level for the Owner to choose from, Owner at the server only (AC8, AC35).
 */
export function widenTargets(
  levels: ReadonlyArray<HeldPersonLevel>,
  listedProjectIds: ReadonlyArray<string>,
): ReadonlyArray<{ readonly level: PersonLevel; readonly projectIds: ReadonlyArray<string> }> {
  const level = levels
    .map((held) => held.level)
    .toSorted((left, right) => RANK[left] - RANK[right])[0];
  if (level === undefined) {
    return [
      { level: "viewer", projectIds: listedProjectIds },
      { level: "collaborator", projectIds: listedProjectIds },
      { level: "owner", projectIds: [] },
    ];
  }
  const reachedAt = (scope: (held: HeldPersonLevel) => boolean) =>
    levels.some((held) => scope(held) && levelReaches(held.level, level));
  if (reachedAt((held) => held.scope.kind === "server")) return [];
  const projectIds = listedProjectIds.filter(
    (projectId) =>
      !reachedAt((held) => held.scope.kind === "project" && held.scope.projectId === projectId),
  );
  return [{ level, projectIds }];
}
