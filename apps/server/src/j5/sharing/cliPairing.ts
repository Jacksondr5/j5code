import {
  type AuthEnvironmentScope,
  AuthAccessWriteScope,
  AuthGrantScope,
} from "@t3tools/contracts";
import {
  type CliPairingRequest,
  CliPairingResponse,
  J5_CLI_PAIRING_PATH,
  devicePermissions,
} from "@t3tools/contracts/j5";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Flag } from "effect/cli";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ProcessRunner from "../../processRunner.ts";
import { ServerAlreadyRunningError, acquireServerOwnership } from "../../serverOwnership.ts";
import { isProcessAlive, readPersistedServerRuntimeState } from "../../serverRuntimeState.ts";
import { ensureLocalOperatorHumanPerson } from "../a2a/HumanPersonRegistry.ts";
import { cliEnvironmentAuth } from "./AccessGate.ts";
import { PairingIntents } from "./PairingIntents.ts";
import { type Person, PersonAccess } from "./PersonAccess.ts";
import { personNameKey } from "./personNames.ts";

/**
 * `j5 pair` and `j5 auth pairing create` link one more device of an Owner's own (D36; People and
 * access AC65 to AC91; FORK.md case 79), and add no one. `--scope` caps the device. A bare `auth
 * pairing create` (upstream's SSH desktop flow) makes a device of the first owner's (AC5).
 */

/** `--person`, which both commands take. */
const ownerNameFlag = Flag.String("person").pipe(
  Flag.withDescription(
    "The Owner the device is for, by name, when that Owner has no J5 Connect account.",
  ),
  Flag.optional,
);

/** `j5 pair`'s flags; `auth pairing create` takes only `--person` (AC89). */
export const personPairingFlags = {
  person: ownerNameFlag,
  email: Flag.String("email").pipe(
    Flag.withDescription(
      "The Owner the device is for, by the verified email of their J5 Connect account.",
    ),
    Flag.optional,
  ),
};

/** The permissions `--scope` asked for, or the command's default, and whether it was given. */
export interface PairingScopes {
  readonly scopes: ReadonlyArray<AuthGrantScope>;
  readonly given: boolean;
}

/**
 * Upstream's `--scope` flag (`cli/authScopes.ts`), which also says whether it was given at all:
 * given, it is the device's ceiling; left out, the device follows its person's level, whatever
 * upstream's default is.
 */
export const pairingScopesFlag = (defaults: ReadonlyArray<AuthGrantScope>) =>
  Flag.Literals("scope", AuthGrantScope.literals).pipe(
    Flag.withDescription(
      `Authorization scope to grant. Repeat for multiple scopes; replaces the default set: ${defaults.join(", ")}.`,
    ),
    Flag.atLeast(0),
    Flag.map((scopes): PairingScopes => ({
      scopes: [...new Set(scopes.length > 0 ? scopes : defaults)],
      given: scopes.length > 0,
    })),
  );

export interface PersonPairingFlags {
  readonly person: Option.Option<string>;
  /** Left out by `auth pairing create`, which takes no `--email`. */
  readonly email?: Option.Option<string>;
}

export class PairingPersonError extends Schema.TaggedError<PairingPersonError>()(
  "PairingPersonError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

/** An Owner `j5 pair` can choose, and how: by account email, or by local name with none. */
interface OwnerChoice {
  readonly person: Person;
  readonly createdAt: string;
  /** Whether the Owner has a J5 Connect account, which is then the only way to choose them. */
  readonly account: boolean;
  /** The account's verified email, if J5 Connect gave one. */
  readonly email: string | null;
}

const emailKey = (email: string) => email.trim().toLowerCase();

const describeOwner = (owner: OwnerChoice, sameName: boolean) => {
  const { displayName, personId } = owner.person;
  // Two people may share a name, so each is told apart by what the server keys them by.
  const which = sameName ? ` (${personId}, added ${owner.createdAt})` : "";
  const how = owner.account
    ? owner.email === null
      ? "has an account with no verified email, so the CLI can't choose them"
      : `--email ${/^[\w.@+-]+$/u.test(owner.email) ? owner.email : shellWord(owner.email)}`
    : displayName === null
      ? "the CLI can choose them once they give a name"
      : `--person ${shellWord(displayName)}`;
  return `  ${displayName ?? "The first owner, with no name yet"}${which}: ${how}`;
};

/** A value as one shell word to paste: double-quoted, or single-quoted when it holds `"$\``. */
const shellWord = (value: string) =>
  /["$`\\]/.test(value) ? `'${value.replaceAll("'", `'\\''`)}'` : `"${value}"`;

/** The Owners a refusal lists, so whoever ran the command can choose one (AC67, AC82, AC83). */
const listOwners = (owners: ReadonlyArray<OwnerChoice>) => {
  if (owners.length === 0) return ["This server has no Owner the CLI can choose."];
  const keys = owners.map((owner) =>
    owner.person.displayName === null ? null : personNameKey(owner.person.displayName),
  );
  return [
    "Owners on this server:",
    ...owners.map((owner, index) =>
      describeOwner(
        owner,
        keys[index] !== null && keys.filter((key) => key === keys[index]).length > 1,
      ),
    ),
  ];
};

/** Makes a pairing link for the Owner `--email` or `--person` chooses, and says what it did. */
export const pairingLinkForPerson = Effect.fn("j5.sharing.cliPairing.pairingLinkForPerson")(
  function* <L extends { readonly id: string; readonly credential: string }, E, R>(input: {
    readonly flags: PersonPairingFlags;
    readonly scopes: PairingScopes;
    readonly mint: (scopes: ReadonlyArray<AuthEnvironmentScope>) => Effect.Effect<L, E, R>;
    /** What a link without `--person` is: refused, or one for a device of the first owner's. */
    readonly withoutPerson: "refuse" | "ask";
  }) {
    const sql = yield* SqlClient.SqlClient;
    const people = yield* PersonAccess;
    const intents = yield* PairingIntents;
    const { flags } = input;
    const email = flags.email ?? Option.none();
    const ceiling = input.scopes.given ? input.scopes.scopes : null;

    if (Option.isNone(flags.person) && Option.isNone(email) && input.withoutPerson === "ask") {
      // Upstream's link as upstream makes it, for the first owner: this runs on the server's own
      // machine, which is their trust (AC5). A home no server has started has no first owner yet.
      yield* ensureLocalOperatorHumanPerson(sql);
      const owner = yield* people.firstOwner;
      const link = yield* sql.withTransaction(
        Effect.gen(function* () {
          const made = yield* input.mint(input.scopes.scopes);
          yield* intents.recordForFirstOwner({
            pairingLinkId: made.id,
            credential: made.credential,
            ceiling,
          });
          return made;
        }),
      );
      return {
        link,
        said: `Made a link for a device of the first owner${owner.displayName === null ? "" : `, ${owner.displayName}`}. Whoever opens it pairs as them.`,
      };
    }

    // Only Owners at server scope are chosen, so the command adds no one and pairs no one below
    // Owner (AC84, AC85). Leaving a J5 Connect deletes its accounts, so who has one is read now.
    const choose = Effect.gen(function* () {
      const accounts = yield* sql<{ readonly person_id: string; readonly email: string | null }>`
      SELECT person_id, email FROM j5_identity_account WHERE person_id IS NOT NULL
    `;
      const accountOf = new Map(accounts.map((row) => [row.person_id, row.email]));
      const owners: ReadonlyArray<OwnerChoice> = (yield* people.listPeople)
        .filter(
          (record) =>
            record.person.firstOwner ||
            record.levels.some((held) => held.level === "owner" && held.scope.kind === "server"),
        )
        .map((record) => ({
          person: record.person,
          createdAt: record.createdAt,
          account: accountOf.has(record.person.personId),
          email: accountOf.get(record.person.personId) ?? null,
        }));
      const refuse = (...reason: ReadonlyArray<string>) =>
        Effect.fail(
          new PairingPersonError({ reason: [...reason, ...listOwners(owners)].join("\n") }),
        );

      let chosen: OwnerChoice;
      if (Option.isSome(flags.person) && Option.isSome(email)) {
        return yield* refuse("Give --email or --person, not both.");
      } else if (Option.isSome(email)) {
        const key = emailKey(email.value);
        const matched = owners.filter(
          (owner) => owner.email !== null && emailKey(owner.email) === key,
        );
        if (matched.length === 0) {
          return yield* refuse(
            `No Owner on this server has an account with the email ${email.value}.`,
          );
        }
        if (matched.length > 1) {
          return yield* refuse(
            `More than one Owner has an account with the email ${email.value}, so the CLI can't tell which one you mean.`,
          );
        }
        chosen = matched[0]!;
      } else if (Option.isSome(flags.person)) {
        const key = personNameKey(flags.person.value);
        const named = owners.filter(
          (owner) =>
            owner.person.displayName !== null && personNameKey(owner.person.displayName) === key,
        );
        const local = named.filter((owner) => !owner.account);
        if (local.length > 1) {
          return yield* refuse(
            `More than one Owner with no account is called ${flags.person.value}, so the CLI can't tell which one you mean.`,
          );
        }
        if (local.length === 0) {
          return yield* refuse(
            named.length === 0
              ? `No Owner on this server with no account is called ${flags.person.value}.`
              : named.some((owner) => owner.email !== null)
                ? `${flags.person.value} has a J5 Connect account, so choose them with \`j5 pair --email\`.`
                : `${flags.person.value} has a J5 Connect account with no verified email, so the CLI can't choose them.`,
          );
        }
        chosen = local[0]!;
      } else {
        return yield* refuse(
          "Choose the Owner this device is for: --email with the verified email of their J5 Connect account, or --person with the name of an Owner who has no account.",
        );
      }

      return chosen;
    });

    const granted = devicePermissions("owner", ceiling);
    if (granted.length === 0) {
      return yield* new PairingPersonError({ reason: "--scope gives nothing an Owner holds." });
    }
    // The choice, the link and the record of whose it is commit together: a link made without
    // the record would pair a device the server could not place, and one made after the Owner lost
    // Owner would pair below it. Upstream's link is written through the same database client
    // (`cliEnvironmentAuth` builds both over one runtime).
    const { chosen, link } = yield* sql.withTransaction(
      Effect.gen(function* () {
        const chosen = yield* choose;
        const made = yield* input.mint(granted);
        yield* intents.record({
          pairingLinkId: made.id,
          credential: made.credential,
          personId: chosen.person.personId,
          linkId: null,
          ceiling,
        });
        return { chosen, link: made };
      }),
    );
    const name = chosen.person.displayName ?? "the first owner";
    return {
      link,
      said: `Made a link for a device of ${name}, an Owner${chosen.email === null || !chosen.account ? "" : ` with the account ${chosen.email}`}. Whoever opens it pairs as them.`,
    };
  },
);

/** The subject upstream gives a session the CLI issues; the pairing route answers only it. */
export const CLI_SESSION_SUBJECT = "cli-issued-session";

/** How long the session the CLI asks a running server with may live, should revoking it fail. */
const CLI_SESSION_TTL = Duration.minutes(2);
const LIVE_SERVER_TIMEOUT = Duration.seconds(10);

/** A server holds the home but could not be reached, so nothing was written. */
export class PairingServerUnreachableError extends Schema.TaggedError<PairingServerUnreachableError>()(
  "PairingServerUnreachableError",
  { origin: Schema.NullOr(Schema.String), cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.origin === null
      ? "A J5 Code server holds this home but has not said where it listens yet, so nothing was written. Retry once it has started."
      : `A J5 Code server is running for this home at ${this.origin}, but it did not answer, so nothing was written. Retry once it answers, or stop it.`;
  }
}

/** The running server was asked, but its answer never arrived, so it may have made the change. */
export class PairingServerUnconfirmedError extends Schema.TaggedError<PairingServerUnconfirmedError>()(
  "PairingServerUnconfirmedError",
  { origin: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `The server at ${this.origin} was asked to make the link, but its answer did not arrive, so it may have made the link. Check \`j5 auth pairing list\` before you retry.`;
  }
}

// A starting server says where it listens a moment after taking the lock. J5 keeps its own bound
// since upstream's `pair` stopped waiting for a runtime file (register D21, retired).
const RUNTIME_FILE_ATTEMPTS = 4;
const RUNTIME_FILE_DELAY = Duration.seconds(1);

/** The wait for a starting server, overridable so tests run without wall-clock time. */
export const RuntimeFileActivationDelay = Context.Reference<
  (duration: Duration.Duration) => Effect.Effect<void>
>("j5/sharing/cliPairing/RuntimeFileActivationDelay", {
  defaultValue: () => Effect.sleep,
});

/** The running server could not make the link, for a reason that is not one of the flags'. */
export class PairingServerError extends Schema.TaggedError<PairingServerError>()(
  "PairingServerError",
  { origin: Schema.String, status: Schema.Number, reason: Schema.String },
) {
  override get message(): string {
    return `The server at ${this.origin} did not make the link (HTTP ${String(this.status)}): ${this.reason}`;
  }
}

const decodeResponse = Schema.decodeUnknownEffect(CliPairingResponse);
const isServerAlreadyRunning = Schema.is(ServerAlreadyRunningError);

// Errors that mean the request never reached the server: anything else may come after it did.
const NOT_CONNECTED_CODES = new Set([
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
]);
const neverConnected = (cause: unknown): boolean => {
  for (let at = cause, depth = 0; typeof at === "object" && at !== null && depth < 4; depth += 1) {
    if ("code" in at && typeof at.code === "string" && NOT_CONNECTED_CODES.has(at.code)) {
      return true;
    }
    at = "cause" in at ? at.cause : undefined;
  }
  return false;
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const field = (body: unknown, name: string) =>
  typeof body === "object" && body !== null && name in body
    ? (body as Record<string, unknown>)[name]
    : undefined;

/** Asks the running server at `origin` to make the link, with a session revoked afterwards. */
const pairThroughServer = Effect.fn("j5.sharing.cliPairing.pairThroughServer")(function* (input: {
  readonly origin: string;
  readonly request: CliPairingRequest;
}) {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const client = yield* HttpClient.HttpClient;
  const call = Effect.fn("j5.sharing.cliPairing.callServer")(
    function* (token: string) {
      const request = yield* HttpClientRequest.post(
        new URL(J5_CLI_PAIRING_PATH, input.origin).toString(),
      ).pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.acceptJson,
        HttpClientRequest.bodyJson(input.request),
      );
      // The timeout covers the body too: a server that stalls mid-answer must not hold the CLI,
      // or its session, open.
      return yield* Effect.gen(function* () {
        const response = yield* client.execute(request);
        // An older server's 404 need not be JSON.
        const body = parseJson(yield* response.text);
        return { status: response.status, body };
      }).pipe(
        Effect.timeout(LIVE_SERVER_TIMEOUT),
        Effect.mapError((cause) =>
          cause._tag === "HttpClientError" &&
          cause.reason._tag === "TransportError" &&
          neverConnected(cause.reason.cause)
            ? new PairingServerUnreachableError({ origin: input.origin, cause })
            : new PairingServerUnconfirmedError({ origin: input.origin, cause }),
        ),
      );
    },
    Effect.catchTags({
      HttpBodyError: (cause) =>
        Effect.fail(new PairingServerUnreachableError({ origin: input.origin, cause })),
    }),
  );
  const reply = yield* Effect.acquireUseRelease(
    auth.issueSession({
      scopes: [AuthAccessWriteScope],
      label: "j5 pair cli",
      ttl: CLI_SESSION_TTL,
    }),
    (issued) => call(issued.token),
    (issued) => auth.revokeSession(issued.sessionId).pipe(Effect.ignore({ log: true })),
  );
  if (reply.status !== 200) {
    const error = field(reply.body, "error");
    const message = field(reply.body, "message");
    const reason =
      typeof message === "string"
        ? message
        : reply.status === 404
          ? "it does not take links from the CLI. It may be an older build: restart it on this one."
          : "it gave no reason.";
    return yield* reply.status === 400 && typeof error === "string" && error !== "invalid_request"
      ? new PairingPersonError({ reason })
      : new PairingServerError({ origin: input.origin, status: reply.status, reason });
  }
  const made = yield* decodeResponse(reply.body).pipe(
    Effect.mapError(
      () =>
        new PairingServerError({
          origin: input.origin,
          status: reply.status,
          reason: "it answered in a shape this CLI does not read.",
        }),
    ),
  );
  const link: EnvironmentAuth.IssuedPairingLink = {
    id: made.id,
    credential: made.credential,
    scopes: made.scopes,
    subject: "one-time-token",
    ...(made.label === undefined ? {} : { label: made.label }),
    createdAt: DateTime.makeUnsafe(made.createdAt),
    expiresAt: DateTime.makeUnsafe(made.expiresAt),
  };
  return { link, said: made.said };
});

/**
 * What `j5 pair` and `j5 auth pairing create` run: the link for the person the flags name, made
 * by the server running for the home in `config`, or written here when none is.
 */
export const pairingLinkFromCli = Effect.fn("j5.sharing.cliPairing.pairingLinkFromCli")(
  function* (input: {
    readonly config: ServerConfig.ServerConfig["Service"];
    readonly minimumLogLevel: ServerConfig.ServerConfig["Service"]["logLevel"];
    readonly flags: PersonPairingFlags;
    readonly scopes: PairingScopes;
    readonly ttl: Option.Option<Duration.Duration>;
    readonly label: Option.Option<string>;
    readonly withoutPerson: "refuse" | "ask";
  }) {
    const { config } = input;
    const runtime = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
      layer.pipe(
        Layer.provide(ServerConfig.layer(config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, input.minimumLogLevel)),
      );
    // The lock is what tells whether a server holds the home, a starting one included.
    const owned = yield* Effect.result(
      acquireServerOwnership(config.serverRuntimeStatePath).pipe(
        Effect.provide(ProcessRunner.layer),
      ),
    );
    if (owned._tag === "Failure") {
      if (!isServerAlreadyRunning(owned.failure)) return yield* owned.failure;
      // A server says where it listens only once it has started, a moment after taking the lock,
      // and the file a crashed one left behind stays until then.
      let origin: string | null = null;
      for (let attempt = 1; origin === null; attempt += 1) {
        const state = yield* readPersistedServerRuntimeState(config.serverRuntimeStatePath);
        if (Option.isSome(state) && isProcessAlive(state.value.pid)) {
          origin = state.value.origin;
        } else if (attempt >= RUNTIME_FILE_ATTEMPTS) {
          return yield* new PairingServerUnreachableError({ origin: null });
        } else {
          yield* (yield* RuntimeFileActivationDelay)(RUNTIME_FILE_DELAY);
        }
      }
      return yield* pairThroughServer({
        origin,
        request: {
          ...(Option.isSome(input.flags.person) ? { person: input.flags.person.value } : {}),
          ...(input.flags.email !== undefined && Option.isSome(input.flags.email)
            ? { email: input.flags.email.value }
            : {}),
          scopes: input.scopes.scopes,
          scopesGiven: input.scopes.given,
          ...(Option.isSome(input.ttl) ? { ttlMs: Duration.toMillis(input.ttl.value) } : {}),
          ...(Option.isSome(input.label) ? { label: input.label.value } : {}),
          withoutPerson: input.withoutPerson,
        },
      }).pipe(
        Effect.provide(
          runtime(EnvironmentAuth.layerRuntime).pipe(Layer.merge(FetchHttpClient.layer)),
        ),
      );
    }
    return yield* Effect.gen(function* () {
      const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
      return yield* pairingLinkForPerson({
        flags: input.flags,
        scopes: input.scopes,
        withoutPerson: input.withoutPerson,
        mint: (scopes) =>
          environmentAuth.createPairingLink({
            scopes,
            subject: "one-time-token",
            ...(Option.isSome(input.ttl) ? { ttl: input.ttl.value } : {}),
            ...(Option.isSome(input.label) ? { label: input.label.value } : {}),
          }),
      });
    }).pipe(Effect.provide(runtime(cliEnvironmentAuth(ownedHomeAuth))));
  },
  Effect.scoped,
);

/**
 * Upstream's `EnvironmentAuth.layerRuntime` on `layerConfig`: this CLI already holds the home's
 * lock, which `layerCliConfig` would wait on to migrate, as upstream's `project` command does.
 * `j5 auth connect` builds on it too (`identity/cliConnect.ts`).
 */
export const ownedHomeAuth = EnvironmentAuth.layer.pipe(
  Layer.provideMerge(ManagedPolicy.layer),
  Layer.provideMerge(Layer.mergeAll(ServerSecretStore.layer, SqlitePersistence.layerConfig)),
  Layer.provideMerge(ServerEnvironment.layerIdentity),
);
