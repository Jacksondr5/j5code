import type { AuthSessionId } from "@t3tools/contracts";
import {
  J5_NOT_SHARED_MESSAGE,
  type PeopleEntry,
  type PersonDevice,
  type PersonLevel,
  type PersonScope,
  type ProjectOrThreadScope,
  type ScopePeople,
  ScopePeople as ScopePeopleSchema,
  type ScopeReach,
  levelReaches,
} from "@t3tools/contracts/j5";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as SessionStore from "../../auth/SessionStore.ts";
import { AuthSessionRepository } from "../../persistence/AuthSessions.ts";
import { ParticipantId } from "../a2a/contracts.ts";
import { accessEndsAt } from "../identity/suspension.ts";
import { Access, type AccessRenewalError } from "./Access.ts";
import {
  Links,
  type LinkStorageError,
  type ScopeNotFoundError,
  type SharingNeedsJ5ConnectError,
  requireJ5Connect,
  requireScope,
} from "./Links.ts";
import {
  type PersonNameError,
  type PersonNamedByAccountError,
  accountName,
  checkedPersonName,
} from "./personNames.ts";
import {
  type FirstOwnerFixedError,
  type OwnerOutsideServerError,
  PersonAccess,
  type PersonAccessStorageError,
  PersonNotFoundError,
  type SessionIdentity,
  isWide,
  sameScope,
  scopeColumns,
} from "./PersonAccess.ts";
import type { PairingIntentError } from "./PairingIntents.ts";

/**
 * People and their levels, for the People page and Share dialog, and who else reaches a thread or
 * project. Changes go through `Access`, which renews devices and runs its write hook; transports
 * require upstream's Manage access, which only an Owner's devices hold. No agent tool reaches
 * this: an agent cannot share (AC34).
 */

export class ScopeNotSharedError extends Schema.TaggedError<ScopeNotSharedError>()(
  "ScopeNotSharedError",
  {},
) {
  override get message(): string {
    return J5_NOT_SHARED_MESSAGE;
  }
}

export class DeviceNotAPersonsError extends Schema.TaggedError<DeviceNotAPersonsError>()(
  "DeviceNotAPersonsError",
  { sessionId: Schema.String },
) {
  override get message(): string {
    return `Device ${this.sessionId} is not paired as anyone on this server.`;
  }
}

export class NotAPersonError extends Schema.TaggedError<NotAPersonError>()("NotAPersonError", {}) {
  override get message(): string {
    return "This device is no one's on this server yet. Say who you are first.";
  }
}

export class DeviceEndError extends Schema.TaggedError<DeviceEndError>()("DeviceEndError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "Could not end the device.";
  }
}

type StorageError =
  | PersonAccessStorageError
  | LinkStorageError
  | PairingIntentError
  | PeopleStorageError;
type ChangeError =
  | StorageError
  | PersonNotFoundError
  | FirstOwnerFixedError
  | OwnerOutsideServerError
  | AccessRenewalError;

export class PeopleStorageError extends Schema.TaggedError<PeopleStorageError>()(
  "PeopleStorageError",
  { operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not ${this.operation}.`;
  }
}

export interface PeopleShape {
  /** Everyone on the server, with their levels, devices and unused device links. */
  readonly list: (
    asker: SessionIdentity,
  ) => Effect.Effect<ReadonlyArray<PeopleEntry>, StorageError>;
  /**
   * Who reaches a thread or project, for a connection that reaches it itself (AC26), with each
   * person's id and verified email (AC74, AC76). Only an Owner is told where each level is held.
   */
  readonly scopePeople: (
    asker: SessionIdentity,
    scope: ProjectOrThreadScope,
  ) => Effect.Effect<ScopePeople, StorageError | ScopeNotSharedError>;
  /** A count that moves each time `scopePeople` would answer differently for that connection. */
  readonly watchScopePeople: (
    asker: SessionIdentity,
    scope: ProjectOrThreadScope,
  ) => Stream.Stream<number, StorageError | ScopeNotSharedError>;
  /**
   * Gives a person a level at a scope, or changes the one they hold there. On a server joined to
   * no J5 Connect, only lowering a level held there is allowed (People and access AC34).
   */
  readonly setLevel: (input: {
    readonly personId: string;
    readonly scope: PersonScope;
    readonly level: PersonLevel;
  }) => Effect.Effect<void, ChangeError | ScopeNotFoundError | SharingNeedsJ5ConnectError>;
  readonly removeLevel: (input: {
    readonly personId: string;
    readonly scope: PersonScope;
  }) => Effect.Effect<void, ChangeError>;
  /** Removes a person: their devices and unused links end, and what they held goes (AC49). */
  readonly remove: (personId: string) => Effect.Effect<void, ChangeError>;
  /** An Owner renames someone with no account (AC63); one with an account is refused (AC59). */
  readonly rename: (input: {
    readonly personId: string;
    readonly name: string;
  }) => Effect.Effect<
    void,
    StorageError | PersonNotFoundError | PersonNameError | PersonNamedByAccountError
  >;
  /** A person with no account renames themselves (AC46, AC59). */
  readonly renameSelf: (
    session: SessionIdentity,
    name: string,
  ) => Effect.Effect<
    void,
    | StorageError
    | PersonNotFoundError
    | PersonNameError
    | PersonNamedByAccountError
    | NotAPersonError
  >;
  /** Ends one device of a person's; the person and their levels stay (AC50). */
  readonly revokeDevice: (
    sessionId: AuthSessionId,
  ) => Effect.Effect<void, StorageError | DeviceNotAPersonsError | DeviceEndError>;
}

export class People extends Context.Service<People, PeopleShape>()("t3/j5/sharing/People") {}

const isParticipantId = Schema.is(ParticipantId);
const encodeScopePeople = Schema.encodeSync(Schema.fromJsonString(ScopePeopleSchema));
const NEARNESS = { thread: 0, ancestor: 1, project: 2, server: 3 } as const;

export const layer: Layer.Layer<
  People,
  never,
  | PersonAccess
  | Access
  | Links
  | SessionStore.SessionStore
  | AuthSessionRepository
  | SqlClient.SqlClient
> = Layer.effect(
  People,
  Effect.gen(function* () {
    const people = yield* PersonAccess;
    const access = yield* Access;
    const links = yield* Links;
    const sessions = yield* SessionStore.SessionStore;
    const repository = yield* AuthSessionRepository;
    const sql = yield* SqlClient.SqlClient;

    /** A person id as a client sent it. One that could not be an id names no one. */
    const personIdOf = (personId: string) =>
      isParticipantId(personId)
        ? Effect.succeed(personId)
        : Effect.fail(new PersonNotFoundError({ personId }));

    /** A typed local name; `Access` refuses it for a person with an account (AC59). */
    const renameLocal = Effect.fn("j5.sharing.people.renameLocal")(function* (
      personId: ParticipantId,
      name: string,
    ) {
      const displayName = yield* checkedPersonName(name);
      yield* access.rename({ personId, displayName });
    });

    const titleOf = Effect.fn("j5.sharing.people.titleOf")(function* (scope: PersonScope) {
      if (scope.kind === "server") return null;
      const rows = yield* (
        scope.kind === "project"
          ? sql<{ readonly title: string }>`
              SELECT title FROM projection_projects WHERE project_id = ${scope.projectId}
            `
          : sql<{ readonly title: string }>`
              SELECT title FROM orchestration_v2_projection_threads
              WHERE thread_id = ${scope.threadId}
            `
      ).pipe(
        Effect.mapError(
          (cause) => new PeopleStorageError({ operation: "read what is shared", cause }),
        ),
      );
      return rows[0]?.title ?? null;
    });

    const scopePeople: PeopleShape["scopePeople"] = Effect.fn("j5.sharing.people.scopePeople")(
      function* (asker, scope) {
        const reach = yield* people.sessionReach(asker);
        if (!isWide(reach)) {
          const held =
            reach.kind !== "person"
              ? null
              : scope.kind === "thread"
                ? yield* people.threadLevel(reach.person.personId, scope.threadId)
                : yield* people.projectLevel(reach.person.personId, scope.projectId);
          if (!levelReaches(held, "viewer")) return yield* new ScopeNotSharedError({});
        }
        const owner = reach.kind === "person" && levelReaches(reach.serverLevel, "owner");
        const askerId = reach.kind === "person" ? reach.person.personId : null;
        const everyone = yield* people.scopePeople(scope);
        // Only an email the J5 Connect verified is stored, for the person's card (AC76).
        const emails = new Map(
          (yield* sql<{ readonly person_id: string; readonly email: string | null }>`
            SELECT person_id, email FROM j5_identity_account WHERE person_id IS NOT NULL
          `.pipe(
            Effect.mapError(
              (cause) => new PeopleStorageError({ operation: "read sign-ins", cause }),
            ),
          )).map((row) => [row.person_id, row.email]),
        );
        const titles = new Map<string, string | null>();
        const title = Effect.fn("j5.sharing.people.title")(function* (held: PersonScope) {
          const columns = scopeColumns(held);
          const key = `${columns.kind}:${columns.id}`;
          if (!titles.has(key)) titles.set(key, yield* titleOf(held));
          return titles.get(key) ?? null;
        });
        return {
          people: yield* Effect.forEach(everyone, (entry) =>
            Effect.gen(function* () {
              // Where a level is held is told only to an Owner: someone narrower would learn of a
              // thread or project above theirs that was never shared with them (AC26).
              const via = !owner
                ? []
                : yield* Effect.forEach(
                    entry.via.toSorted((left, right) => NEARNESS[left.via] - NEARNESS[right.via]),
                    (held): Effect.Effect<ScopeReach, PeopleStorageError> =>
                      title(held.scope).pipe(
                        Effect.map((scopeTitle) => ({
                          via: held.via,
                          level: held.level,
                          scope: held.scope,
                          scopeTitle,
                        })),
                      ),
                  );
              return {
                // Everyone's avatar colour comes from it (AC74); agents are told it too (AC78).
                personId: entry.person.personId,
                name: entry.person.displayName,
                email: emails.get(entry.person.personId) ?? null,
                level: entry.level,
                via,
                firstOwner: entry.person.firstOwner,
                you: entry.person.personId === askerId,
              };
            }),
          ),
        };
      },
    );

    return People.of({
      list: Effect.fn("j5.sharing.people.list")(function* (asker) {
        const askerReach = yield* people.sessionReach(asker);
        const askerId = askerReach.kind === "person" ? askerReach.person.personId : null;
        const records = yield* people.listPeople;
        const active = yield* sessions
          .listActive()
          .pipe(
            Effect.mapError(
              (cause) => new PeopleStorageError({ operation: "list devices", cause }),
            ),
          );
        const sessionById = new Map(active.map((session) => [session.sessionId, session]));
        // A device J5 ended so it can renew is no longer live upstream, but is still theirs, and
        // an Owner may end it for good before it comes back.
        const at = yield* DateTime.now;
        const awaiting = new Map<string, Omit<PersonDevice, "signedIn">>();
        for (const record of records) {
          for (const device of record.devices) {
            if (sessionById.has(device.sessionId) || device.renewPendingSince === null) continue;
            const stored = yield* repository
              .getById({ sessionId: device.sessionId })
              .pipe(
                Effect.mapError(
                  (cause) => new PeopleStorageError({ operation: "read a device", cause }),
                ),
              );
            if (Option.isNone(stored) || !DateTime.isGreaterThan(stored.value.expiresAt, at)) {
              continue;
            }
            const { client } = stored.value;
            awaiting.set(device.sessionId, {
              sessionId: device.sessionId,
              client: {
                deviceType: client.deviceType,
                ...(client.label ? { label: client.label } : {}),
                ...(client.ipAddress ? { ipAddress: client.ipAddress } : {}),
                ...(client.userAgent ? { userAgent: client.userAgent } : {}),
                ...(client.os ? { os: client.os } : {}),
                ...(client.browser ? { browser: client.browser } : {}),
              },
              issuedAt: stored.value.issuedAt,
              expiresAt: stored.value.expiresAt,
              lastConnectedAt: stored.value.lastConnectedAt,
              connected: false,
              permissions: [...stored.value.scopes],
              ceiling: device.ceiling === null ? null : [...device.ceiling],
            });
          }
        }
        const deviceLinks = (yield* links.list).filter((link) => link.kind === "device");
        // Who signs in through J5 Connect, and which devices came from it (J5 Connect AC30).
        const signedInDevices = new Set(
          (yield* sql<{ readonly session_id: string }>`
            SELECT session_id FROM j5_a2a_person_session WHERE sign_in_account_id IS NOT NULL
          `.pipe(
            Effect.mapError(
              (cause) => new PeopleStorageError({ operation: "read signed-in devices", cause }),
            ),
          )).map((row) => row.session_id),
        );
        const accounts = new Map(
          (yield* sql<{
            readonly person_id: string;
            readonly account_id: string;
            readonly email: string | null;
            readonly name: string | null;
            readonly username: string | null;
            readonly last_confirmed_at: string | null;
            readonly suspended_at: string | null;
            readonly needs_sign_in: number;
            readonly confirmed_or_bound_at: string | null;
          }>`
            SELECT person_id, account_id, email, name, username, last_confirmed_at, suspended_at,
              refresh_token IS NULL AS needs_sign_in,
              COALESCE(last_confirmed_at, bound_at) AS confirmed_or_bound_at
            FROM j5_identity_account WHERE person_id IS NOT NULL
          `.pipe(
            Effect.mapError(
              (cause) => new PeopleStorageError({ operation: "read sign-ins", cause }),
            ),
          )).map((row) => [
            row.person_id,
            {
              accountId: row.account_id,
              email: row.email,
              name: accountName(row),
              lastConfirmedAt:
                row.last_confirmed_at === null ? null : DateTime.makeUnsafe(row.last_confirmed_at),
              suspendedAt: row.suspended_at === null ? null : DateTime.makeUnsafe(row.suspended_at),
              // Until the suspension, which says why on its own (J5 Connect AC192).
              ...(row.needs_sign_in === 1 &&
              row.suspended_at === null &&
              row.confirmed_or_bound_at !== null
                ? { signInNeededBy: accessEndsAt(row.confirmed_or_bound_at) }
                : {}),
            },
          ]),
        );
        const withSignIn = (device: Omit<PersonDevice, "signedIn">): PersonDevice => ({
          ...device,
          signedIn: signedInDevices.has(device.sessionId),
        });
        return records.map((record): PeopleEntry => ({
          personId: record.person.personId,
          name: record.person.displayName,
          firstOwner: record.person.firstOwner,
          you: record.person.personId === askerId,
          levels: record.levels,
          // A recorded session upstream no longer lists, and that is not waiting to renew, has
          // expired or been ended.
          devices: record.devices.flatMap((device) => {
            const session = sessionById.get(device.sessionId);
            const waiting = awaiting.get(device.sessionId);
            return session === undefined
              ? waiting === undefined
                ? []
                : [withSignIn(waiting)]
              : [
                  withSignIn({
                    sessionId: session.sessionId,
                    client: session.client,
                    issuedAt: session.issuedAt,
                    expiresAt: session.expiresAt,
                    lastConnectedAt: session.lastConnectedAt,
                    connected: session.connected,
                    permissions: [...(session.permissions ?? session.scopes)],
                    ceiling: device.ceiling === null ? null : [...device.ceiling],
                  }),
                ];
          }),
          signIn: accounts.get(record.person.personId) ?? null,
          unusedLinks: deviceLinks.filter((link) => link.personId === record.person.personId),
        }));
      }),

      scopePeople,

      watchScopePeople: (asker, scope) =>
        Stream.unwrap(
          Effect.gen(function* () {
            // Subscribed before the first read, so no change between the two is missed.
            const changes = yield* people.subscribeChanges;
            const read = scopePeople(asker, scope).pipe(Effect.map(encodeScopePeople));
            return Stream.fromEffect(read).pipe(
              Stream.concat(Stream.fromSubscription(changes).pipe(Stream.mapEffect(() => read))),
              Stream.changes,
              Stream.zipWithIndex,
              Stream.map(([, index]) => index),
            );
          }),
        ),

      setLevel: Effect.fn("j5.sharing.people.setLevel")(function* (input) {
        const personId = yield* personIdOf(input.personId);
        yield* requireScope(sql, input.scope);
        const held = (yield* people.listLevels(personId)).find((level) =>
          sameScope(level.scope, input.scope),
        );
        if (!levelReaches(held?.level, input.level)) yield* requireJ5Connect(sql);
        yield* access.setLevel({ personId, scope: input.scope, level: input.level });
      }),

      removeLevel: Effect.fn("j5.sharing.people.removeLevel")(function* (input) {
        const personId = yield* personIdOf(input.personId);
        // Read first, so a level on someone who does not exist is a refusal and not a silent no.
        if ((yield* people.readPerson(personId)) === null) {
          return yield* new PersonNotFoundError({ personId });
        }
        yield* access.removeLevel({ personId, scope: input.scope });
      }),

      remove: Effect.fn("j5.sharing.people.remove")(function* (rawPersonId) {
        // `Access` ends their devices and revokes their unused links with them.
        yield* access.removePerson(yield* personIdOf(rawPersonId));
      }),

      rename: Effect.fn("j5.sharing.people.rename")(function* (input) {
        const personId = yield* personIdOf(input.personId);
        yield* renameLocal(personId, input.name);
      }),

      renameSelf: Effect.fn("j5.sharing.people.renameSelf")(function* (session, name) {
        const reach = yield* people.sessionReach(session);
        if (reach.kind !== "person") return yield* new NotAPersonError({});
        yield* renameLocal(reach.person.personId, name);
      }),

      revokeDevice: Effect.fn("j5.sharing.people.revokeDevice")(function* (sessionId) {
        // Its renewal mark is cleared, upstream ends it, then it is cut loose from its person, so it
        // can never renew (AC49, AC50). Upstream's revoke runs outside any J5 transaction: it
        // publishes as it writes, and an open socket closes only on the committed row.
        const storage = (cause: unknown) =>
          new PeopleStorageError({ operation: "end a device", cause });
        const cleared = yield* sql<{ readonly session_id: string }>`
          UPDATE j5_a2a_person_session SET renew_pending_since = NULL
          WHERE session_id = ${sessionId}
          RETURNING session_id
        `.pipe(Effect.mapError(storage));
        if (cleared.length === 0) return yield* new DeviceNotAPersonsError({ sessionId });
        yield* sessions
          .revoke(sessionId)
          .pipe(Effect.mapError((cause) => new DeviceEndError({ cause })));
        yield* people.unbindSession(sessionId).pipe(Effect.mapError(storage));
      }),
    });
  }),
);
