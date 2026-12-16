import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  type ConnectionAccess,
  J5_ACTION_FAILED,
  J5_NOT_SHARED_MESSAGE,
  type J5PeopleRefusalCode,
  J5_ACCESS_WS_METHODS,
  J5_PEOPLE_WS_METHODS,
  J5_SHARED_CONVERSATION_WS_METHODS,
  type PersonLevel,
  type PersonScope,
  higherLevel,
  highestLevel,
  levelReaches,
} from "@t3tools/contracts/j5";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import { request } from "../rpc/client.ts";
import type { RpcSession } from "../rpc/session.ts";
import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "../state/runtime.ts";

/**
 * What one connection is on its server; it only shapes what a client shows, since the server
 * checks every request. `null` means no answer yet, or a server from before people: nothing is
 * withheld then, so a composer does not flicker to read-only, and upstream's permissions decide.
 */
export type KnownConnectionAccess = ConnectionAccess | null;

/** The level the person holds at server scope, if any. */
const serverLevelOf = (access: KnownConnectionAccess): PersonLevel | null =>
  access?.kind === "person"
    ? highestLevel(
        access.levels.flatMap((held) => (held.scope.kind === "server" ? [held.level] : [])),
      )
    : null;

/**
 * Whether the connection reaches the whole server: a person with a level at server scope, or a
 * session that is no person's. Someone who does not is shown only what their levels cover, and
 * none of the server's own pages (People and access AC23, AC25).
 */
export const reachesServer = (access: KnownConnectionAccess): boolean =>
  access === null || access.kind === "service" || serverLevelOf(access) !== null;

/**
 * Whether the server holds the connection to upstream's checks alone (its `isWide`): a session
 * that is no person's, or a person who writes to the whole server. Upstream's Workflows are for
 * these (People and access AC96), so a Viewer at server scope reaches the server without them.
 */
export const writesWholeServer = (access: KnownConnectionAccess): boolean =>
  access === null || access.kind === "service" || (access.kind === "person" && access.wide);

/** Whether the connection's person owns the server. A server that cannot say is treated as upstream's. */
export const isOwnerAccess = (access: KnownConnectionAccess): boolean =>
  access === null || access.kind === "service" || (access.kind === "person" && access.owner);

/**
 * The level a connection holds over one thread. A person who writes to the whole server holds
 * their server level everywhere, so only someone else's level is asked of the server, which works
 * out what covers the thread: the thread itself, a thread above it, its project or the server.
 */
export const threadLevelFor = (
  access: KnownConnectionAccess,
  streamed: PersonLevel | null,
): PersonLevel | null => {
  if (access === null) return null;
  if (access.kind === "service") return "owner";
  if (access.kind === "unknown") return null;
  return access.wide ? serverLevelOf(access) : streamed;
};

/**
 * The level a connection holds over a project, from the project itself or the server. Every
 * thread in the project is held at least at this level, a thread being started there included,
 * which the server does not know yet. A level on one of the project's threads does not reach the
 * project.
 */
export const projectLevelFor = (
  access: KnownConnectionAccess,
  projectId: string,
): PersonLevel | null => {
  if (access === null) return null;
  if (access.kind === "service") return "owner";
  if (access.kind === "unknown") return null;
  return highestLevel(
    access.levels.flatMap((held) =>
      held.scope.kind === "server" ||
      (held.scope.kind === "project" && held.scope.projectId === projectId)
        ? [held.level]
        : [],
    ),
  );
};

/**
 * The level a connection holds over a thread in a project: the thread's own, as the server last
 * sent it, and never less than the project's. The server's answer for a thread is sent again only
 * when people or levels change, so one given for a draft's id, before its thread existed, would
 * otherwise hold the thread back once it does.
 */
export const threadLevelInProject = (input: {
  readonly access: KnownConnectionAccess;
  readonly threadLevel: PersonLevel | null;
  readonly projectId: string | null;
}): PersonLevel | null =>
  higherLevel(
    input.threadLevel,
    input.projectId === null ? null : projectLevelFor(input.access, input.projectId),
  );

/** Whether the level a connection holds over a thread lets it write there; see `KnownConnectionAccess`. */
export const sharingAllowsOperate = (input: {
  readonly access: KnownConnectionAccess;
  readonly level: PersonLevel | null;
}): boolean => input.access === null || levelReaches(input.level, "collaborator");

/**
 * Whether a connection may start something new on its server: a thread, or a fork, in a project,
 * which the project's level decides (People and access AC14), or, given no project, a project of
 * its own, which only a level at server scope reaches (AC19). A level on one thread starts nothing.
 */
export const sharingAllowsStart = (
  access: KnownConnectionAccess,
  projectId: string | null,
): boolean =>
  sharingAllowsOperate({
    access,
    level:
      projectId !== null
        ? projectLevelFor(access, projectId)
        : access?.kind === "service"
          ? "owner"
          : serverLevelOf(access),
  });

/**
 * Whether a connection may start anything on its server: a project of its own, or a thread in a
 * project it holds. Read from its levels alone, so it is known before the server lists projects.
 */
export const sharingAllowsStartAnywhere = (access: KnownConnectionAccess): boolean =>
  access?.kind === "person"
    ? access.levels.some(
        (held) => held.scope.kind !== "thread" && levelReaches(held.level, "collaborator"),
      )
    : sharingAllowsStart(access, null);

/**
 * Whether some saved server lets this device start what `allows` asks: that server's levels and its
 * session's "Operate tasks" (`operates`) together, so one server's grant opens no other's door.
 * A server switched off is left out, since it never answers. With no saved server switched on
 * nothing is refused, so upstream's doors stay as they are.
 */
export const someServerAllowsStart = (
  servers: ReadonlyArray<{
    readonly access: KnownConnectionAccess;
    readonly operates: boolean;
    readonly enabled?: boolean;
  }>,
  allows: (access: KnownConnectionAccess) => boolean,
): boolean => {
  const enabled = servers.filter((server) => server.enabled !== false);
  return enabled.length === 0 || enabled.some((server) => server.operates && allows(server.access));
};

/**
 * The first listed server that stops the device: one that cannot place it (People and access
 * AC5), or one whose unnamed first owner is asked their name (AC6). "Not now" (`putOff`) skips a
 * server only while it cannot place the device, so an unnamed first owner there is still asked.
 */
export function serverToAskNameFor<Id>(
  servers: ReadonlyArray<{ readonly id: Id; readonly access: KnownConnectionAccess }>,
  putOff: ReadonlySet<Id> = new Set(),
): { readonly id: Id; readonly kind: "unplaced" | "first-owner" } | null {
  for (const server of servers) {
    if (server.access?.kind === "unknown") {
      if (putOff.has(server.id)) continue;
      return { id: server.id, kind: "unplaced" };
    }
    if (
      server.access?.kind === "person" &&
      server.access.firstOwner &&
      server.access.name === null
    ) {
      return { id: server.id, kind: "first-owner" };
    }
  }
  return null;
}

const LEVEL_LABELS: Record<PersonLevel, string> = {
  viewer: msg("Viewer", { $context: "access level a person holds" }),
  collaborator: msg("Collaborator", { $context: "access level a person holds" }),
  owner: msg("Owner", { $context: "access level a person holds" }),
};
export const levelLabel = (level: PersonLevel, resolve: MFunctionType = mFallback) =>
  resolve(LEVEL_LABELS[level]);

/** The levels offered at a scope: Owner only at server scope (AC8). */
export const levelsAt = (scope: PersonScope): ReadonlyArray<PersonLevel> =>
  scope.kind === "server" ? ["viewer", "collaborator", "owner"] : ["viewer", "collaborator"];

/**
 * Whether changing someone to `to` gives them writing they did not have, which shows the
 * statement of AC37 before it applies (AC35).
 */
export const raisesToWriting = (from: PersonLevel | null, to: PersonLevel) =>
  levelReaches(to, "collaborator") && !levelReaches(from, to);

/** What an Owner is told before a person is removed altogether (AC49). */
export function removePersonWarning(name: string | null, resolve: MFunctionType = mFallback) {
  return name === null
    ? resolve(
        msg(
          "Remove this person? Everything they reach is taken away, every device paired as them is signed out at once and their unused links stop working. Their messages stay under their name.",
        ),
      )
    : resolve(
        msg(
          "Remove {name}? Everything they reach is taken away, every device paired as them is signed out at once and their unused links stop working. Their messages stay under their name.",
          { name },
        ),
      );
}

/**
 * The statement before someone is given writing (AC37). Raising someone already on the server
 * is no invitation (AC35), so it says so.
 */
export function writingWarning(
  name: string | null,
  change: "invite" | "raise",
  resolve: MFunctionType = mFallback,
) {
  const who = name === null || name.trim() === "" ? null : name.trim();
  return {
    lead:
      change === "raise"
        ? who === null
          ? resolve(
              msg(
                "You are giving them the ability to talk to and control an AI agent on your device.",
              ),
            )
          : resolve(
              msg(
                "You are giving {who} the ability to talk to and control an AI agent on your device.",
                { who },
              ),
            )
        : who === null
          ? resolve(msg("You are inviting them to talk to and control an AI agent on your device."))
          : resolve(
              msg("You are inviting {who} to talk to and control an AI agent on your device.", {
                who,
              }),
            ),
    rest:
      who === null
        ? resolve(
            msg("Make sure you trust them. Anything the agent can do, they can ask it to do."),
          )
        : resolve(
            msg("Make sure you trust them. Anything the agent can do, {who} can ask it to do.", {
              who,
            }),
          ),
  };
}

/** What a person is told when a name is not one the server will take, before it is sent. */
export const NAME_NOT_USABLE = msg(
  "Use a name of one line, up to 80 characters, with no invisible characters, no square or angle brackets, and no level in parentheses such as (owner).",
);
const NO_PERSON = (server: string) =>
  msg("This device doesn't belong to anyone on {server} yet. Say who you are first.", { server });
const CONNECT_UNREACHABLE = (server: string) =>
  msg(
    "Signing in through the J5 Connect that {server} uses didn't work. Try again, and if it keeps happening, ask whoever runs that J5 Connect to take a look.",
    { server },
  );

const NOT_SHARED = (server: string) => msg("This isn't shared with you on {server}.", { server });

/** `null` keeps the server's words: an older server's one code for three different refusals. */
const REFUSAL_WORDS: Record<J5PeopleRefusalCode, ((server: string) => string) | null> = {
  IdentityNotJoinedError: (server) =>
    msg("{server} hasn't joined a J5 Connect. An owner can join one in Settings › People.", {
      server,
    }),
  J5ConnectPolicyRefusedError: (server) =>
    msg("Your organization doesn't allow J5 Connect sign-in on {server}.", { server }),
  OidcError: CONNECT_UNREACHABLE,
  J5ConnectUnreachableError: CONNECT_UNREACHABLE,
  JoinNeedsAddressError: (server) =>
    msg("To join, open {server} at its own address, not over SSH or a relay.", { server }),
  AccountNotFoundError: () =>
    msg(
      "That request isn't waiting to be let in anymore. Another owner may have already decided it, or it ran out of time.",
    ),
  AccountUnnamedError: (server) =>
    msg(
      "This account has no name, verified email or username, so {server} can't tell who is signing in. Ask the person to add a name or a verified email with their identity provider and then sign in again.",
      { server },
    ),
  PersonAlreadyBoundError: (server) =>
    msg(
      "You already sign in to {server} with an account. To use a different one, remove that sign-in first.",
      { server },
    ),
  PersonNotBoundError: (server) =>
    msg("That person's sign-in on {server} is already gone, so there's nothing to remove.", {
      server,
    }),
  NoPersonError: NO_PERSON,
  NotAPersonError: NO_PERSON,
  AddressNotRegisteredError: (server) =>
    msg(
      "Sign-in isn't set up for this address. Open {server} at an address it joined J5 Connect from, or ask an owner to join again from this one.",
      { server },
    ),
  SignInSessionsLiveError: (server) =>
    msg(
      "The sign-in is gone, but some devices are still signed in to {server}. Sign them out in Settings › People.",
      { server },
    ),
  PersonNotFoundError: (server) => msg("That person isn't on {server} anymore.", { server }),
  PersonNameError: () => NAME_NOT_USABLE,
  PersonNamedByAccountError: (server) =>
    msg(
      "This person's name comes from their J5 Connect account, so it can't be changed on {server}. To change it, they can update their name with their identity provider.",
      { server },
    ),
  FirstOwnerFixedError: (server) =>
    msg("{server} runs on the first owner's machine, so that person always stays an owner.", {
      server,
    }),
  NotYoursToLeaveError: (server) =>
    msg(
      "There's nothing of your own to leave here. You reach this through wider access on {server}.",
      { server },
    ),
  NotTheFirstOwnerError: (server) =>
    msg("Only the first owner of {server} can set that name.", { server }),
  OwnerOutsideServerError: (server) =>
    msg(
      "Owner covers all of {server}, so it can't be given for one project or thread. Pick another level here.",
      { server },
    ),
  ScopeNotFoundError: (server) =>
    msg("That project or thread isn't on {server} anymore.", { server }),
  ScopeNotSharedError: NOT_SHARED,
  DeviceNotAPersonsError: (server) =>
    msg("That device doesn't belong to anyone on {server}.", { server }),
  LinkForManyIsViewerError: () =>
    msg(
      "A link for many people always gives Viewer. To bring someone in at a higher level, make a link for one person.",
    ),
  LinkNotFoundError: (server) => msg("That link isn't on {server} anymore.", { server }),
  OwnerNameNeededError: (server) =>
    msg(
      "The first owner of {server} needs to set a name before anyone new is brought in, so people know whose server it is.",
      { server },
    ),
  SharingNeedsJ5ConnectError: (server) =>
    msg(
      "{server} hasn't joined a J5 Connect, so it can't invite people or give anyone more access. Join one in Settings › People.",
      { server },
    ),
  AccessRenewalError: null,
  AccessRenewalUnchangedError: () =>
    msg("Nothing was changed, because a device couldn't be updated. Try again in a moment."),
  AccessRenewalSavedError: (server) =>
    msg(
      "The change is saved, but a device or app is still connected to {server} with its old access. An owner can sign it out under Authorized clients in Settings › Sharing & access, on web or desktop.",
      { server },
    ),
  PersonNotRemovedError: (server) =>
    msg(
      "This person wasn't removed, because one of their devices couldn't be signed out of {server}. Try again.",
      { server },
    ),
};

/**
 * A J5 failure in the person's language, naming the server by its label: a J5 Connect, people or
 * links refusal, any J5 action the server itself failed (`J5_ACTION_FAILED`), and the access gate's
 * "not shared" refusal of any request. `null` for anything else, or before the server's label is
 * known, which keep the server's words.
 */
export function refusalWords(
  error: unknown,
  server: string | null,
  resolve: MFunctionType = mFallback,
): string | null {
  if (server === null || typeof error !== "object" || error === null) return null;
  const { code, message } = error as { readonly code?: unknown; readonly message?: unknown };
  if (code === J5_ACTION_FAILED) {
    return resolve(
      msg("{server} ran into a problem and couldn't finish this. Try again in a moment.", {
        server,
      }),
    );
  }
  if (message === J5_NOT_SHARED_MESSAGE) return resolve(NOT_SHARED(server));
  if (typeof code !== "string" || !Object.hasOwn(REFUSAL_WORDS, code)) return null;
  const words = REFUSAL_WORDS[code as J5PeopleRefusalCode];
  return words === null ? null : resolve(words(server));
}

/**
 * What a failed J5 request tells the person: `refusalWords` where the client has its own, else the
 * error's own message, else `fallback`.
 */
export function failureText(
  error: unknown,
  server: string | null,
  fallback: string,
  resolve: MFunctionType = mFallback,
): string {
  return (
    refusalWords(error, server, resolve) ??
    (error instanceof Error && error.message.trim() !== "" ? error.message : fallback)
  );
}

/**
 * Whether a refused change was saved after all, with only a device left to sign out: it is told
 * under `CHANGE_SAVED_TITLE`, with `changeSavedWords`, not under the action's "Could not…" title.
 */
export const changeSaved = (error: unknown): boolean =>
  (error as { readonly code?: unknown } | null)?.code === "AccessRenewalSavedError";

export const CHANGE_SAVED_TITLE = msg("Saved, but a device is still connected");

/**
 * What follows `CHANGE_SAVED_TITLE`; `refusalWords` alone says the change is saved too. Only an
 * Owner can sign the device out, so only an Owner is told where.
 */
export const changeSavedWords = (server: string, owner: boolean) =>
  owner
    ? msg(
        "A device or app is still connected to {server} with its old access. An owner can sign it out under Authorized clients in Settings › Sharing & access, on web or desktop.",
        { server },
      )
    : msg("A device is still connected with its old access.");

/**
 * Whether upstream's "Permissions have changed / pair again" notice is for a connection: not a
 * person's or a device J5 will ask about, whose permissions follow the level. A pending read, or
 * one that failed on the way (as during a re-pair), is no answer. A server from before people
 * refuses the read as an unknown method, a defect, and keeps upstream's notice.
 */
export function permissionNoticeApplies(
  answer: AsyncResult.AsyncResult<KnownConnectionAccess, unknown>,
): boolean {
  if (answer._tag === "Initial") return false;
  if (answer._tag === "Failure" && !Cause.hasDies(answer.cause)) return false;
  const access = Option.getOrNull(AsyncResult.value(answer));
  return access?.kind !== "person" && access?.kind !== "unknown";
}

const asksThreadLevel = (access: KnownConnectionAccess) =>
  access?.kind === "person" && !access.wide;

// The connection's latest answer, kept per socket so a request can be held back on what it says
// without waiting for it. A level that changes without a new session, such as a scope added,
// updates it each time the query below is read again.
interface ConnectionAccessAnswer {
  access: KnownConnectionAccess;
  readonly ask: Effect.Effect<KnownConnectionAccess>;
}
const answers = new WeakMap<RpcSession, ConnectionAccessAnswer>();

const askConnectionAccess = (answer: { access: KnownConnectionAccess }) =>
  request(J5_ACCESS_WS_METHODS.getConnectionAccess, {}).pipe(
    Effect.tap((access) =>
      Effect.sync(() => {
        answer.access = access;
      }),
    ),
  );

const connectionAccessAnswer = Effect.gen(function* () {
  const supervisor = yield* EnvironmentSupervisor;
  const session = yield* SubscriptionRef.get(supervisor.session);
  if (Option.isNone(session)) return null;
  const known = answers.get(session.value);
  if (known !== undefined) return known;
  const answer: ConnectionAccessAnswer = {
    access: null,
    ask: yield* Effect.cached(
      Effect.suspend(() => askConnectionAccess(answer)).pipe(
        // A server that cannot answer is held to nothing here; upstream's permissions decide.
        Effect.catchCause(() => Effect.succeed(null)),
        Effect.provideService(EnvironmentSupervisor, supervisor),
      ),
    ),
  };
  answers.set(session.value, answer);
  return answer;
});

/**
 * What the server says of the environment's connection, asked again each time: a scope can be
 * added without the connection changing. The answer is kept for `connectionIsKnownNarrow`.
 */
const readConnectionAccess = Effect.gen(function* () {
  const answer = yield* connectionAccessAnswer;
  if (answer === null) return null;
  return yield* askConnectionAccess(answer);
});

/**
 * Whether the connection is already known to reach less than the whole server. It never waits:
 * the question is asked in the background the first time, and until it is answered the
 * connection's first requests go out and the server refuses what is not its to read.
 */
export const connectionIsKnownNarrow = Effect.gen(function* () {
  const answer = yield* connectionAccessAnswer;
  if (answer === null) return false;
  if (answer.access === null) yield* Effect.forkDetach(answer.ask);
  return !reachesServer(answer.access);
});

const threadKey = (environmentId: EnvironmentId, threadId: ThreadId | null) =>
  JSON.stringify([environmentId, threadId]);

/**
 * Environment-scoped atoms for what this connection is on each server; web and mobile each build
 * one. `rereadOn` is the server's signal that people or levels changed, so a scope added while
 * the connection stays open is shown; without it the answer is read once per connection.
 */
export function createSharingEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: {
    readonly rereadOn?: (target: {
      readonly environmentId: EnvironmentId;
    }) => Atom.Atom<unknown> | undefined;
  } = {},
) {
  const connectionAccessQuery = createEnvironmentQueryAtomFamily(runtime, {
    label: "j5:access:connection",
    staleTimeMs: options.rereadOn === undefined ? Number.MAX_SAFE_INTEGER : 0,
    execute: (_input: Record<string, never>) => readConnectionAccess,
    ...(options.rereadOn === undefined ? {} : { refreshTrigger: options.rereadOn }),
  });
  // Opened only for a person who does not write to the whole server; the server sends the level
  // again whenever it changes.
  const threadLevelStream = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "j5:access:thread-level",
    tag: J5_ACCESS_WS_METHODS.subscribeThreadLevel,
  });

  /** `null` until the server has answered for this connection. */
  const connectionAccess = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): KnownConnectionAccess =>
      Option.getOrNull(AsyncResult.value(get(connectionAccessQuery({ environmentId, input: {} })))),
    ).pipe(Atom.withLabel(`j5:access:connection-value:${environmentId}`)),
  );

  const threadLevel = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId | null];
    return Atom.make((get): PersonLevel | null => {
      const access = get(connectionAccess(environmentId));
      // A view with no thread on the server, such as a draft, is covered by nothing narrower.
      const streamed =
        threadId === null || !asksThreadLevel(access)
          ? null
          : (Option.getOrNull(
              AsyncResult.value(get(threadLevelStream({ environmentId, input: { threadId } }))),
            )?.level ?? null);
      return threadLevelFor(access, streamed);
    }).pipe(Atom.withLabel(`j5:access:thread-level:${key}`));
  });

  const threadOperable = Atom.family((key: string) => {
    const [environmentId] = JSON.parse(key) as [EnvironmentId, ThreadId | null];
    return Atom.make((get) =>
      sharingAllowsOperate({
        access: get(connectionAccess(environmentId)),
        level: get(threadLevel(key)),
      }),
    ).pipe(Atom.withLabel(`j5:access:thread-operable:${key}`));
  });

  /** Who sent each message of a thread and who answered each prompt (Shared conversations). */
  const threadAuthors = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:j5-shared-conversation:authors",
    tag: J5_SHARED_CONVERSATION_WS_METHODS.listThreadAuthors,
    staleTimeMs: 0,
  });
  const threadAuthorsChanges = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:j5-shared-conversation:authors-changes",
    tag: J5_SHARED_CONVERSATION_WS_METHODS.subscribeThreadAuthorsChanges,
  });
  /** Who reaches one thread or project, for anyone who reaches it (People and access AC26). */
  const scopePeople = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:j5-people:scope",
    tag: J5_PEOPLE_WS_METHODS.listScopePeople,
    staleTimeMs: 0,
  });
  const scopePeopleChanges = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:j5-people:scope-changes",
    tag: J5_PEOPLE_WS_METHODS.subscribeScopePeopleChanges,
  });

  /**
   * Whether the connection is known to reach less than the whole server; false until the server
   * has said. Mobile's screens still call such a person a guest.
   */
  const isNarrow = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => !reachesServer(get(connectionAccess(environmentId)))).pipe(
      Atom.withLabel(`j5:access:narrow:${environmentId}`),
    ),
  );

  return {
    connectionAccessQuery,
    connectionAccess,
    isNarrow,
    threadAuthors,
    threadAuthorsChanges,
    scopePeople,
    scopePeopleChanges,
    /** Reads the connection's access again, after this client changed it (claim, leave, rename). */
    refreshConnectionAccess: (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) =>
      registry.refresh(connectionAccessQuery({ environmentId, input: {} })),
    /**
     * The same answer for code that is not rendering, such as a menu built when it is opened.
     * `permitted` is upstream's own server-wide answer. It reads what the thread's view already
     * holds, and asks nothing.
     */
    readCanOperateThread: (
      registry: AtomRegistry.AtomRegistry,
      input: {
        readonly environmentId: EnvironmentId;
        readonly threadId: ThreadId | null;
        readonly permitted: boolean;
      },
    ): boolean =>
      input.permitted &&
      registry.get(threadOperable(threadKey(input.environmentId, input.threadId))),
    /** The level the connection holds over a thread; `null` for none or not yet known. */
    threadLevel: (environmentId: EnvironmentId, threadId: ThreadId | null) =>
      threadLevel(threadKey(environmentId, threadId)),
    /** Whether the connection's level lets it write to the thread; upstream's permission is separate. */
    threadOperable: (environmentId: EnvironmentId, threadId: ThreadId | null) =>
      threadOperable(threadKey(environmentId, threadId)),
  };
}

/**
 * Whether the person owns a connected server, or `"loading"` until a server says so or all have
 * answered. An empty catalog is a client still starting (its own server is added after the first
 * read). While loading, Settings lists what it lists anyone.
 */
export function ownerSomewhereState(input: {
  readonly catalogReady: boolean;
  /** Each server's answer; `null` for one still being asked. */
  readonly answers: ReadonlyArray<"owner" | "other" | null>;
}): boolean | "loading" {
  if (!input.catalogReady || input.answers.length === 0) return "loading";
  if (input.answers.includes("owner")) return true;
  return input.answers.includes(null) ? "loading" : false;
}

/**
 * What an Owner-only Settings page says, in its place, to someone who reaches it by a link or its
 * address and owns no connected server. Someone who writes nowhere has no agent to ask.
 */
export function ownerOnlySettingsNotice(
  input: {
    readonly serverName: string | null;
    readonly writesSomewhere: boolean;
  },
  resolve: MFunctionType = mFallback,
): { readonly title: string; readonly body: string } {
  const server = input.serverName;
  return {
    title: resolve(msg("Only an Owner can change this")),
    body:
      server === null
        ? input.writesSomewhere
          ? resolve(msg("Ask an Owner of this server, or an agent on a thread you can write to."))
          : resolve(msg("Ask an Owner of this server."))
        : input.writesSomewhere
          ? resolve(
              msg("Ask an Owner of {server}, or an agent on a thread you can write to.", {
                server,
              }),
            )
          : resolve(msg("Ask an Owner of {server}.", { server })),
  };
}

/** What J5's Personas and Playbooks pages say to someone who owns no connected server. */
export const LIBRARY_FOR_OWNERS = msg("Personas and Playbooks are managed by a server's Owners.");

/**
 * What this person is across every connected server, for the pages that list servers (People and
 * access AC23, AC27): web and mobile each build one from their catalog and sharing atoms.
 */
export function createSharingOwnershipAtoms(input: {
  readonly catalogValueAtom: Atom.Atom<{
    readonly isReady: boolean;
    readonly entries: ReadonlyMap<EnvironmentId, unknown>;
  }>;
  readonly sharing: Pick<
    ReturnType<typeof createSharingEnvironmentAtoms>,
    "connectionAccess" | "connectionAccessQuery"
  >;
}) {
  const { catalogValueAtom, sharing } = input;
  const environmentIdsWhere = (label: string, test: (access: KnownConnectionAccess) => boolean) =>
    Atom.make((get) => {
      const ids = new Set<EnvironmentId>();
      for (const id of get(catalogValueAtom).entries.keys()) {
        if (test(get(sharing.connectionAccess(id)))) ids.add(id);
      }
      return ids as ReadonlySet<EnvironmentId>;
    }).pipe(Atom.withLabel(label));

  return {
    /** Known to reach less than the whole server: nothing is left out before a server answers. */
    narrowEnvironmentIds: environmentIdsWhere(
      "j5:access:narrow-environments",
      (access) => access !== null && !reachesServer(access),
    ),
    /** Known to keep its workflows from this person: none is left out before a server answers. */
    workflowsWithheldEnvironmentIds: environmentIdsWhere(
      "j5:access:workflows-withheld-environments",
      (access) => !writesWholeServer(access),
    ),
    /** Owned, or not yet answered: a server is not taken from its Owner while it answers. */
    ownedEnvironmentIds: environmentIdsWhere("j5:access:owned-environments", isOwnerAccess),
    /** Whether the person owns a connected server, or `"loading"`; see `ownerSomewhereState`. */
    ownerSomewhere: Atom.make((get) => {
      const catalog = get(catalogValueAtom);
      return ownerSomewhereState({
        catalogReady: catalog.isReady,
        // A server that cannot answer, one from before people, settles with no answer and holds
        // this client to nothing, as `isOwnerAccess` does; only one still being asked is unknown.
        answers: [...catalog.entries.keys()].map((environmentId) => {
          const result = get(sharing.connectionAccessQuery({ environmentId, input: {} }));
          if (result._tag === "Initial") return null;
          return isOwnerAccess(Option.getOrNull(AsyncResult.value(result))) ? "owner" : "other";
        }),
      });
    }).pipe(Atom.withLabel("j5:access:owner-somewhere")),
    /**
     * Writes to something: a Collaborator's or Owner's level anywhere, or a session that is no
     * person's, so has an agent to ask. Before a server has answered nothing is assumed.
     */
    writesSomewhere: Atom.make((get) => {
      for (const id of get(catalogValueAtom).entries.keys()) {
        const access = get(sharing.connectionAccess(id));
        if (access?.kind === "service") return true;
        if (
          access?.kind === "person" &&
          access.levels.some((held) => levelReaches(held.level, "collaborator"))
        ) {
          return true;
        }
      }
      return false;
    }).pipe(Atom.withLabel("j5:access:writes-somewhere")),
  };
}
