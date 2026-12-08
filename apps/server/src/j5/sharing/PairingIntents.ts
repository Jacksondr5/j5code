// @effect-diagnostics nodeBuiltinImport:off - hashes the credential an intent is found by.
import * as NodeCrypto from "node:crypto";

import { type AuthSessionId, parseMcpApprovalCode } from "@t3tools/contracts";
import {
  devicePermissions,
  highestLevel,
  levelReaches,
  samePermissions,
} from "@t3tools/contracts/j5";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { PAIRING_TOKEN_PATTERN } from "../../auth/PairingGrantStore.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import { ParticipantId } from "../a2a/contracts.ts";
import { ReadChanges, layer as readChangesLayer } from "../a2a/ReadChanges.ts";
import { signInLive } from "../identity/signInLive.ts";
import {
  FIRST_OWNER_SUBJECTS,
  PersonAccess,
  type SessionIdentity,
  layer as personAccessLayer,
} from "./PersonAccess.ts";

/**
 * Who a device belongs to, decided as upstream issues its session (AC1 to AC4). J5 adds no column
 * to upstream's tables, so a credential's person is recorded here by its hash, which upstream's
 * pairing code holds at issue and passes to `makePairingSessionIssuer` (FORK.md case 70). Without
 * an intent, `PersonAccess.sessionReach` tells first owner, service and unplaced apart by subject.
 */

/**
 * The subject of the single-use pairing credential J5 mints when a person opens a J5 link. It
 * approves no MCP client: the link's level, not an Owner, decided what it holds.
 */
export const J5_LINK_PAIRING_SUBJECT = "j5:link";

/** A J5 link pairs a phone or browser like upstream's pairing link, so its session renews too. */
export const renewsLikeAPairingLink = (subject: string) => subject === J5_LINK_PAIRING_SUBJECT;

/** The subject of a guest's share link before levels; retired, and pairs nothing now. */
const RETIRED_GUEST_SUBJECT = "j5:guest";

/**
 * What a browser already paired as one person is told on opening a pairing link made for another
 * (People and access AC32). Upstream would replace the browser's session with the new person's,
 * so it is refused before upstream exchanges the credential, and the link stays usable.
 */
export const PAIRED_AS_SOMEONE_ELSE =
  "This device is already paired as someone else on this server. Open the link on the device it is for.";

/** The name the refusal goes by on the wire, where the pairing page reads it. */
export const PAIRED_AS_SOMEONE_ELSE_REFUSAL = "paired_as_someone_else" as const;

/** Whether a rejected credential is J5's refusal of a browser paired as someone else. */
export const isPairedAsSomeoneElse = (error: { readonly diagnostic?: string | undefined }) =>
  error.diagnostic === PAIRED_AS_SOMEONE_ELSE;

export class PairingIntentError extends Schema.TaggedError<PairingIntentError>()(
  "PairingIntentError",
  {
    reason: Schema.Literals([
      "not_wired",
      "retired",
      "scopes",
      "no_person",
      "link_revoked",
      "sign_in_ended",
      "not_an_owner",
      "storage",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not_wired":
        return "This server cannot pair a person's device: sharing is not set up in it.";
      case "retired":
        return "This share link was made before this server's update and no longer works.";
      case "scopes":
        return "This link carries more than its person may hold now, and pairs nothing.";
      case "no_person":
        return "This link was made for someone who is no longer on this server.";
      case "link_revoked":
        return "This link was revoked before the device paired.";
      case "sign_in_ended":
        return "This sign-in ended before the device paired. Sign in again.";
      case "not_an_owner":
        return "Only an Owner's device can make a pairing link.";
      case "storage":
        return "Could not record whose device this is.";
    }
  }
}

/** What upstream's pairing code knows of a link when it is about to issue a session from it. */
export interface PairingGrant {
  readonly subject: string;
  readonly scopes: ReadonlyArray<string>;
}

export interface PairingIntent {
  readonly pairingLinkId: string;
  readonly personId: ParticipantId;
  /** The J5 link it was minted for, when it was. */
  readonly linkId: string | null;
  /** The J5 Connect account whose sign-in it was minted for, when it was. */
  readonly signInAccountId: string | null;
  readonly ceiling: ReadonlyArray<string> | null;
  /** Made with no person on the server's own machine: its device is the first owner's (AC5). */
  readonly pairedOnMachine: boolean;
}

/** Upstream's own failure to issue, carried out of the transaction unchanged. */
class IssueFailed {
  readonly error: unknown;
  constructor(error: unknown) {
    this.error = error;
  }
}
const issueFailed = (error: unknown) => new IssueFailed(error);
const isPairingIntentError = Schema.is(PairingIntentError);

/** Hashes a credential in the form upstream reads it in when it spends one. */
const hashCredential = (credential: string) => {
  const compact = credential.replace(/[\s-]/g, "");
  const canonical = PAIRING_TOKEN_PATTERN.test(compact)
    ? compact.toUpperCase()
    : (parseMcpApprovalCode(credential)?.code ?? credential);
  return NodeCrypto.createHash("sha256").update(canonical).digest("hex");
};

export interface PairingIntentsShape {
  /** Records the person a pairing credential pairs a device for. */
  readonly record: (input: {
    readonly pairingLinkId: string;
    readonly credential: string;
    readonly personId: ParticipantId;
    readonly linkId: string | null;
    /** The J5 Connect account whose sign-in it pairs; absent for every other pairing. */
    readonly signInAccountId?: string | null;
    readonly ceiling: ReadonlyArray<string> | null;
  }) => Effect.Effect<void, PairingIntentError>;
  /**
   * Records that a link `j5 auth pairing create` made with no person, on the server's own machine,
   * pairs a device for the first owner (AC5). Only this marks the device as paired there.
   */
  readonly recordForFirstOwner: (input: {
    readonly pairingLinkId: string;
    readonly credential: string;
    readonly ceiling: ReadonlyArray<string> | null;
  }) => Effect.Effect<void, PairingIntentError>;
  /**
   * Records that a Connections-settings link pairs a device for the creator's person, under the
   * permissions chosen there (AC3, AC18). Only an Owner's device makes one (AC5): a session that
   * is no person's, or a person's below Owner, is refused.
   */
  readonly recordForCreator: (input: {
    readonly creator: SessionIdentity;
    readonly pairingLinkId: string;
    readonly credential: string;
    readonly scopes: ReadonlyArray<string>;
  }) => Effect.Effect<void, PairingIntentError>;
  /** The intent a credential carries, read without using it; `null` for none. */
  readonly intentOf: (
    credential: string,
  ) => Effect.Effect<PairingIntent | null, PairingIntentError>;
  /** Forgets an intent, as when its link is revoked; `false` when there was none. */
  readonly forget: (pairingLinkId: string) => Effect.Effect<boolean, PairingIntentError>;
  /**
   * Whether a one-time pairing code may approve an MCP client in place of an Owner's browser
   * (upstream's consent page). Approving one hands out the server, so only a code an Owner's
   * level backs does: not a J5 link's, and not one made for someone who is not an Owner.
   */
  readonly approvesMcpClient: (
    grant: PairingGrant,
    credential: string,
  ) => Effect.Effect<boolean, PairingIntentError>;
  /**
   * Runs `issue`, which issues the session a pairing credential pairs, and ties that session to
   * the person the credential's intent names. The two commit together or not at all.
   */
  readonly issueSession: <
    S extends { readonly sessionId: AuthSessionId; readonly scopes: ReadonlyArray<string> },
    E,
    R,
  >(input: {
    readonly grant: PairingGrant;
    readonly credential: string;
    readonly issue: Effect.Effect<S, E, R>;
    /** Given, once both commit, each session `issue` ended, as a browser pairing again does. */
    readonly ended?: (sessionIds: ReadonlyArray<AuthSessionId>) => Effect.Effect<void>;
  }) => Effect.Effect<S, E | PairingIntentError, R>;
}

export class PairingIntents extends Context.Service<PairingIntents, PairingIntentsShape>()(
  "t3/j5/sharing/PairingIntents",
) {}

const StoredCeiling = Schema.fromJsonString(Schema.Array(Schema.String));
const encodeCeiling = Schema.encodeSync(StoredCeiling);
const decodeCeiling = Schema.decodeUnknownOption(StoredCeiling);

interface IntentRow {
  readonly pairing_link_id: string;
  readonly person_id: string;
  readonly link_id: string | null;
  readonly sign_in_account_id: string | null;
  readonly ceiling_scopes: string | null;
  readonly paired_on_machine: number;
}

const toIntent = (row: IntentRow): PairingIntent => ({
  pairingLinkId: row.pairing_link_id,
  personId: ParticipantId.make(row.person_id),
  linkId: row.link_id,
  signInAccountId: row.sign_in_account_id,
  ceiling:
    row.ceiling_scopes === null
      ? null
      : Option.getOrElse(decodeCeiling(row.ceiling_scopes), () => []),
  pairedOnMachine: row.paired_on_machine === 1,
});

const make: Layer.Layer<PairingIntents, never, SqlClient.SqlClient | ReadChanges | PersonAccess> =
  Layer.effect(
    PairingIntents,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const people = yield* PersonAccess;
      // The People page lists each person's devices, which are written here.
      const peopleChanged = (yield* ReadChanges).notify("sharing");
      const storage = (cause: unknown) => new PairingIntentError({ reason: "storage", cause });

      const writeIntent = Effect.fn("j5.sharing.pairingIntents.record")(function* (
        input: Parameters<PairingIntentsShape["record"]>[0],
        pairedOnMachine: boolean,
      ) {
        const createdAt = DateTime.formatIso(yield* DateTime.now);
        const ceiling = input.ceiling === null ? null : encodeCeiling(input.ceiling);
        const rows = yield* sql`
          INSERT INTO j5_a2a_pairing_intent (
            pairing_link_id, credential_hash, person_id, link_id, sign_in_account_id,
            ceiling_scopes, paired_on_machine, created_at
          )
          SELECT ${input.pairingLinkId}, ${hashCredential(input.credential)}, person_id,
            ${input.linkId}, ${input.signInAccountId ?? null}, ${ceiling},
            ${pairedOnMachine ? 1 : 0}, ${createdAt}
          FROM j5_a2a_human_person
          WHERE person_id = ${input.personId} AND removed_at IS NULL
          RETURNING pairing_link_id
        `.pipe(Effect.mapError(storage));
        if (rows.length !== 1) return yield* new PairingIntentError({ reason: "no_person" });
        yield* peopleChanged;
      });
      const record: PairingIntentsShape["record"] = (input) => writeIntent(input, false);

      const intentOf: PairingIntentsShape["intentOf"] = (credential) =>
        sql<IntentRow>`
        SELECT pairing_link_id, person_id, link_id, sign_in_account_id, ceiling_scopes,
          paired_on_machine
        FROM j5_a2a_pairing_intent
        WHERE credential_hash = ${hashCredential(credential)}
      `.pipe(
          Effect.map((rows) => (rows[0] === undefined ? null : toIntent(rows[0]))),
          Effect.mapError(storage),
          Effect.withSpan("j5.sharing.pairingIntents.intentOf"),
        );

      return PairingIntents.of({
        record,

        recordForFirstOwner: Effect.fn("j5.sharing.pairingIntents.recordForFirstOwner")(
          function* (input) {
            const owner = yield* people.firstOwner.pipe(Effect.mapError(storage));
            yield* writeIntent(
              {
                pairingLinkId: input.pairingLinkId,
                credential: input.credential,
                personId: owner.personId,
                linkId: null,
                ceiling: input.ceiling,
              },
              true,
            );
          },
        ),

        recordForCreator: Effect.fn("j5.sharing.pairingIntents.recordForCreator")(
          function* (input) {
            const reach = yield* people.sessionReach(input.creator).pipe(Effect.mapError(storage));
            if (reach.kind !== "person") {
              return yield* new PairingIntentError({ reason: "not_an_owner" });
            }
            // The person and the sign-in come from one read of the maker's binding, recorded only
            // while it holds: a device paired from a signed-in one is that sign-in's too, so
            // offboarding the account reaches it (J5 Connect, Offboarding). Only the first owner's
            // own devices hold their person without a binding.
            yield* sql
              .withTransaction(
                Effect.gen(function* () {
                  const [binding] = yield* sql<{
                    readonly person_id: string;
                    readonly sign_in_account_id: string | null;
                  }>`
                    SELECT person_id, sign_in_account_id FROM j5_a2a_person_session
                    WHERE session_id = ${input.creator.sessionId}
                  `;
                  if (binding === undefined && !FIRST_OWNER_SUBJECTS.has(input.creator.subject)) {
                    return yield* new PairingIntentError({ reason: "no_person" });
                  }
                  const personId =
                    binding === undefined
                      ? reach.person.personId
                      : ParticipantId.make(binding.person_id);
                  // Read under the same lock as a change of level, so one lowered just before is seen.
                  const levels = yield* people.listLevels(personId);
                  if (
                    !levels.some(
                      (held) => held.scope.kind === "server" && levelReaches(held.level, "owner"),
                    )
                  ) {
                    return yield* new PairingIntentError({ reason: "not_an_owner" });
                  }
                  yield* record({
                    pairingLinkId: input.pairingLinkId,
                    credential: input.credential,
                    personId,
                    linkId: null,
                    signInAccountId: binding?.sign_in_account_id ?? null,
                    ceiling: input.scopes,
                  });
                }),
              )
              .pipe(
                Effect.mapError((error) => (isPairingIntentError(error) ? error : storage(error))),
              );
          },
        ),

        intentOf,

        forget: Effect.fn("PairingIntents.forget")(function (pairingLinkId) {
          return sql`
          DELETE FROM j5_a2a_pairing_intent WHERE pairing_link_id = ${pairingLinkId}
          RETURNING pairing_link_id
        `.pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.mapError(storage),
            Effect.tap((forgotten) => (forgotten ? peopleChanged : Effect.void)),
            Effect.withSpan("j5.sharing.pairingIntents.forget"),
          );
        }),

        approvesMcpClient: Effect.fn("j5.sharing.pairingIntents.approvesMcpClient")(
          function* (grant, credential) {
            if (
              grant.subject === J5_LINK_PAIRING_SUBJECT ||
              grant.subject === RETIRED_GUEST_SUBJECT
            ) {
              return false;
            }
            const intent = yield* intentOf(credential);
            if (intent === null) return true;
            const levels = yield* people.listLevels(intent.personId).pipe(Effect.mapError(storage));
            return levels.some(
              (held) => held.scope.kind === "server" && levelReaches(held.level, "owner"),
            );
          },
        ),

        issueSession: Effect.fn("j5.sharing.pairingIntents.issueSession")(function* (input) {
          if (input.grant.subject === RETIRED_GUEST_SUBJECT) {
            return yield* new PairingIntentError({ reason: "retired" });
          }
          // Upstream ends the session a pairing replaces as it issues the new one, so inside this
          // transaction; the sessions it ended are read here to be told of after the commit.
          const liveSessions = sql<{ readonly session_id: AuthSessionId }>`
            SELECT session_id FROM auth_sessions WHERE revoked_at IS NULL
          `;
          const issueEnding = Effect.gen(function* () {
            const before = yield* liveSessions;
            const session = yield* input.issue.pipe(Effect.mapError(issueFailed));
            const after = new Set((yield* liveSessions).map((row) => row.session_id));
            const ended = before.map((row) => row.session_id).filter((id) => !after.has(id));
            return { session, ended };
          });
          // Read, checked, issued and bound in one transaction. A transaction holds the database's
          // write lock from its start, so a change of level (`Access`) either commits first, and
          // this reads the new level and refuses a credential that carries more, or waits for
          // this to commit, and then finds the new device and renews it.
          const issued = yield* sql
            .withTransaction(
              Effect.gen(function* () {
                const intent = yield* intentOf(input.credential);
                if (intent === null) {
                  // A J5 link's credential always has an intent until it is used; one without
                  // was made for someone since removed, and pairs no one's device.
                  if (input.grant.subject === J5_LINK_PAIRING_SUBJECT) {
                    return yield* new PairingIntentError({ reason: "no_person" });
                  }
                  const { session, ended } = yield* issueEnding;
                  // The startup link's and the desktop app's devices are the first owner's (AC2),
                  // bound like anyone's so that every list of devices finds them.
                  if (!FIRST_OWNER_SUBJECTS.has(input.grant.subject)) {
                    return { session, ended, intent };
                  }
                  const owner = yield* people.firstOwner;
                  const boundAt = DateTime.formatIso(yield* DateTime.now);
                  yield* sql`
                    INSERT INTO j5_a2a_person_session (session_id, person_id, bound_at, ceiling_scopes)
                    VALUES (${session.sessionId}, ${owner.personId}, ${boundAt}, NULL)
                  `;
                  return { session, ended, intent: null, boundTo: owner.personId };
                }
                // An intent outlives its person: one for someone removed refuses the credential,
                // whatever pairing path it came by.
                const person = yield* people.readPerson(intent.personId);
                if (person === null) return yield* new PairingIntentError({ reason: "no_person" });
                // A J5 link revoked after its join pairs nothing, even from a credential upstream
                // took before the revocation. A link spent by the join is still good for it.
                if (intent.linkId !== null) {
                  const link = yield* sql<{ readonly revoked_at: string | null }>`
                    SELECT revoked_at FROM j5_a2a_link WHERE link_id = ${intent.linkId}
                  `;
                  if (link[0] !== undefined && link[0].revoked_at !== null) {
                    return yield* new PairingIntentError({ reason: "link_revoked" });
                  }
                }
                // A sign-in's credential pairs only while its account still vouches for the person.
                if (
                  intent.signInAccountId !== null &&
                  !(yield* signInLive(sql, intent.signInAccountId, intent.personId))
                ) {
                  return yield* new PairingIntentError({ reason: "sign_in_ended" });
                }
                const levels = yield* people.listLevels(intent.personId);
                const allowed = devicePermissions(
                  highestLevel(levels.map((held) => held.level)),
                  intent.ceiling,
                );
                // A credential made before its person's level was lowered pairs nothing rather
                // than a device holding more than they may.
                if (!input.grant.scopes.every((scope) => allowed.includes(scope as never))) {
                  return yield* new PairingIntentError({ reason: "scopes" });
                }
                const { session, ended } = yield* issueEnding;
                // A device that asked for fewer permissions than its credential carries keeps to
                // what it asked for; one that took them all follows its level from now on.
                const ceiling = samePermissions(session.scopes, input.grant.scopes)
                  ? intent.ceiling
                  : session.scopes;
                const boundAt = DateTime.formatIso(yield* DateTime.now);
                yield* sql`
                  INSERT INTO j5_a2a_person_session (
                    session_id, person_id, bound_at, ceiling_scopes, sign_in_account_id,
                    paired_on_machine
                  ) VALUES (
                    ${session.sessionId}, ${intent.personId}, ${boundAt},
                    ${ceiling === null ? null : encodeCeiling(ceiling)}, ${intent.signInAccountId},
                    ${intent.pairedOnMachine ? 1 : 0}
                  )
                `;
                yield* sql`
                  DELETE FROM j5_a2a_pairing_intent WHERE pairing_link_id = ${intent.pairingLinkId}
                `;
                return { session, ended, intent };
              }),
            )
            .pipe(
              Effect.mapError((error) =>
                error instanceof IssueFailed
                  ? (error.error as Effect.Error<typeof input.issue>)
                  : isPairingIntentError(error)
                    ? error
                    : storage(error),
              ),
            );
          // Committed: the credential is used up and the person has a device.
          const boundTo =
            issued.intent !== null
              ? issued.intent.personId
              : "boundTo" in issued
                ? issued.boundTo
                : null;
          if (issued.ended.length > 0 && input.ended !== undefined)
            yield* input.ended(issued.ended);
          if (boundTo !== null) yield* people.announce(boundTo);
          return issued.session;
        }),
      });
    }),
  );

// `readChangesLayer` is the one the rest of the server provides, so it is the same instance
// (see `a2a/runtimeLayer.ts`).
const layer: Layer.Layer<PairingIntents, never, SqlClient.SqlClient | PersonAccess> = make.pipe(
  Layer.provide(readChangesLayer),
);

/**
 * People and the record of whose each device is, for upstream's auth layer to be built over:
 * its pairing code ties each session to its person through this (FORK.md case 70), and the gate
 * reads the same `PersonAccess`.
 */
export const peopleLayer: Layer.Layer<PairingIntents | PersonAccess, never, SqlClient.SqlClient> =
  layer.pipe(Layer.provideMerge(personAccessLayer));

/**
 * For upstream's pairing code, read once where `EnvironmentAuth` is built: wraps the step that
 * issues a session from a pairing credential, as a step in its pipe. A credential with no intent
 * costs one read by primary key and two of the live sessions. On a server where sharing is not
 * wired in, the step passes through, and no device is anyone's.
 */
export const makePairingSessionIssuer = Effect.all([
  Effect.serviceOption(PairingIntents),
  SessionStore.SessionStore,
]).pipe(
  Effect.map(
    ([intents, sessions]) =>
      (grant: PairingGrant, credential: string) =>
      <
        S extends { readonly sessionId: AuthSessionId; readonly scopes: ReadonlyArray<string> },
        E,
        R,
      >(
        issue: Effect.Effect<S, E, R>,
      ): Effect.Effect<S, E | PairingIntentError, R> =>
        Option.match(intents, {
          onNone: () =>
            grant.subject === RETIRED_GUEST_SUBJECT || grant.subject === J5_LINK_PAIRING_SUBJECT
              ? Effect.fail(new PairingIntentError({ reason: "not_wired" }))
              : issue,
          onSome: (service) =>
            service.issueSession({
              grant,
              credential,
              issue,
              // A socket reads committed rows, so one on an ended session wakes only now: told a
              // session with no live row is gone, upstream publishes its removal, closing it.
              ended: (sessionIds) =>
                Effect.forEach(sessionIds, sessions.markDisconnected, { discard: true }),
            }),
        }),
  ),
);

/** For upstream's MCP consent: whether a pairing code may approve an MCP client (FORK.md case 70). */
export const makeMcpApprovalCheck = Effect.serviceOption(PairingIntents).pipe(
  Effect.map(
    (intents) =>
      (grant: PairingGrant, credential: string): Effect.Effect<boolean, PairingIntentError> =>
        Option.match(intents, {
          onNone: () =>
            Effect.succeed(
              grant.subject !== RETIRED_GUEST_SUBJECT && grant.subject !== J5_LINK_PAIRING_SUBJECT,
            ),
          onSome: (service) => service.approvesMcpClient(grant, credential),
        }),
  ),
);

/**
 * For upstream's Connections link handler: records that the link it just made pairs a device for
 * the person whose device made it (FORK.md case 70). On a server where sharing is not wired in,
 * nothing is recorded.
 */
export const recordConnectionsLinkCreator = Effect.fn(
  "j5.sharing.pairingIntents.recordConnectionsLinkCreator",
)(function* (input: {
  readonly creator: SessionIdentity;
  readonly link: { readonly id: string; readonly credential: string };
  readonly scopes: ReadonlyArray<string>;
}) {
  const intents = yield* Effect.serviceOption(PairingIntents);
  if (Option.isNone(intents)) return;
  yield* intents.value.recordForCreator({
    creator: input.creator,
    pairingLinkId: input.link.id,
    credential: input.link.credential,
    scopes: input.scopes,
  });
});

/** Whether a refusal from `recordConnectionsLinkCreator` is the maker's, not the server's. */
export const isConnectionsLinkRefusal = (error: unknown) =>
  isPairingIntentError(error) && (error.reason === "not_an_owner" || error.reason === "no_person");
