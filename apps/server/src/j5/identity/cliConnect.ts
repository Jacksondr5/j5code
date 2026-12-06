// @effect-diagnostics nodeBuiltinImport:off - reads the client secret from a file or stdin.
import * as NodeFS from "node:fs";

import { AuthAccessWriteScope } from "@t3tools/contracts";
import {
  J5_IDENTITY_CLI_JOIN_PATH,
  J5_IDENTITY_CLI_LEAVE_PATH,
  J5_IDENTITY_CLI_LEAVE_WARNING_PATH,
  J5_IDENTITY_CLI_RETURN_URLS_PATH,
  J5_IDENTITY_CLI_START_JOIN_PATH,
  type JoinConnectRequest,
  JoinedConnectJson,
  LeaveWarning,
  ReturnUrls,
} from "@t3tools/contracts/j5";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag, GlobalFlag } from "effect/cli";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { authLocationFlags, resolveCliAuthConfig } from "../../cli/config.ts";
import * as ServerConfig from "../../config.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ProcessRunner from "../../processRunner.ts";
import { acquireServerOwnership } from "../../serverOwnership.ts";
import {
  clearPersistedServerRuntimeState,
  readLiveServerRuntimeState,
} from "../../serverRuntimeState.ts";
import { cliEnvironmentAuth } from "../sharing/AccessGate.ts";
import { ownedHomeAuth } from "../sharing/cliPairing.ts";
import * as Identity from "./Identity.ts";

/**
 * `j5 auth connect join` and `leave`: an Owner's way, from the server's own machine, to trust a
 * J5 Connect or stop trusting it. A running server makes the change, so its open sockets see a
 * leave at once; with none running, it is made here while holding the home's lock.
 */

export class ConnectCommandError extends Schema.TaggedError<ConnectCommandError>()(
  "ConnectCommandError",
  { reason: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.reason;
  }
}

const CLI_SESSION_TTL = Duration.minutes(2);
const SERVER_TIMEOUT = Duration.seconds(60);
const decodeJoined = Schema.decodeUnknownEffect(JoinedConnectJson);
const decodeReturnUrls = Schema.decodeUnknownEffect(ReturnUrls);

/** The client secret, from a file or, for `-`, stdin; never from the command line. */
const readSecret = (path: string) =>
  Effect.try({
    try: () => NodeFS.readFileSync(path === "-" ? 0 : path, "utf8").trim(),
    catch: (cause) =>
      new ConnectCommandError({
        reason: `Could not read the client secret from ${path === "-" ? "stdin" : path}.`,
        cause,
      }),
  }).pipe(
    Effect.filterOrFail(
      (secret) => secret.length > 0,
      () => new ConnectCommandError({ reason: "The client secret file is empty." }),
    ),
  );

const field = (body: unknown, name: string) =>
  typeof body === "object" && body !== null && name in body
    ? (body as Record<string, unknown>)[name]
    : undefined;

/** Asks the running server at `origin`, signed in as a short session revoked afterwards. */
const throughServer = Effect.fn("j5.identity.cli.throughServer")(function* (input: {
  readonly origin: string;
  readonly path: string;
  readonly body: unknown;
}) {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const client = yield* HttpClient.HttpClient;
  const reply = yield* Effect.acquireUseRelease(
    auth.issueSession({
      scopes: [AuthAccessWriteScope],
      label: "j5 auth connect",
      ttl: CLI_SESSION_TTL,
    }),
    (issued) =>
      HttpClientRequest.post(new URL(input.path, input.origin).toString()).pipe(
        HttpClientRequest.bearerToken(issued.token),
        HttpClientRequest.acceptJson,
        HttpClientRequest.bodyJson(input.body),
        Effect.flatMap(client.execute),
        Effect.flatMap((response) =>
          response.text.pipe(
            Effect.map((text) => {
              try {
                return { status: response.status, body: JSON.parse(text) as unknown };
              } catch {
                return { status: response.status, body: null as unknown };
              }
            }),
          ),
        ),
        Effect.timeout(SERVER_TIMEOUT),
      ),
    (issued) => auth.revokeSession(issued.sessionId).pipe(Effect.ignore({ log: true })),
  ).pipe(
    Effect.mapError(
      (cause) =>
        new ConnectCommandError({
          reason: `The server at ${input.origin} did not answer, so the change may or may not have been made. Check before you retry.`,
          cause,
        }),
    ),
  );
  if (reply.status !== 200) {
    const message = field(reply.body, "message");
    return yield* new ConnectCommandError({
      reason:
        typeof message === "string"
          ? message
          : reply.status === 404
            ? `The server at ${input.origin} does not know this command. It may be an older build: restart it on this one.`
            : `The server at ${input.origin} refused (HTTP ${String(reply.status)}).`,
    });
  }
  return reply.body;
});

/**
 * Runs `viaServer` against the server running for the home, or `locally` while holding the
 * home's lock when none is.
 */
const change = Effect.fn("j5.identity.cli.change")(function* <A>(input: {
  readonly flags: { readonly baseDir: Option.Option<string>; readonly devUrl: Option.Option<URL> };
  readonly viaServer: (
    origin: string,
  ) => Effect.Effect<
    A,
    ConnectCommandError,
    EnvironmentAuth.EnvironmentAuth | HttpClient.HttpClient
  >;
  readonly locally: Effect.Effect<A, ConnectCommandError, Identity.Identity>;
}) {
  const logLevel = yield* GlobalFlag.LogLevel;
  const config = yield* resolveCliAuthConfig(input.flags, logLevel, { quietLogs: true });
  const runtime = <X, XE, XR>(layer: Layer.Layer<X, XE, XR>) =>
    layer.pipe(
      Layer.provide(ServerConfig.layer(config)),
      Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
    );
  const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
  if (Option.isSome(running)) {
    return yield* input
      .viaServer(running.value.origin)
      .pipe(
        Effect.provide(
          runtime(EnvironmentAuth.layerRuntime).pipe(Layer.merge(FetchHttpClient.layer)),
        ),
      );
  }
  // The lock first, then the database on it: upstream's own runtime layer would wait on the lock
  // to run pending migrations, which this process already holds (`ownedHomeAuth`).
  return yield* acquireServerOwnership(config.serverRuntimeStatePath).pipe(
    Effect.provide(ProcessRunner.layer),
    Effect.andThen(
      input.locally.pipe(
        Effect.provide(
          runtime(
            Identity.layer.pipe(
              Layer.provideMerge(cliEnvironmentAuth(ownedHomeAuth)),
              Layer.provideMerge(ServerSecretStore.layer),
              Layer.provideMerge(ManagedPolicy.layer),
              Layer.provideMerge(FetchHttpClient.layer),
              Layer.provideMerge(ServerConfig.layer(config)),
            ),
          ),
        ),
      ),
    ),
    Effect.tap(() => clearPersistedServerRuntimeState(config.serverRuntimeStatePath)),
    Effect.scoped,
  );
});

const yesFlag = Flag.Boolean("yes").pipe(
  Flag.withDescription(
    "Leave the J5 Connect this server is joined to without asking first. Leaving signs people out.",
  ),
  Flag.withDefault(false),
);

const decodeLeaveWarning = Schema.decodeUnknownEffect(LeaveWarning);

/** What leaving would end, as `j5 auth connect leave` and a switching `join` print it (AC7). */
function leaveWarningLines(
  warning: NonNullable<LeaveWarning["warning"]>,
  action: "leave" | "switch",
): ReadonlyArray<string> {
  const lines = [
    action === "leave"
      ? `Leaving ${warning.host} signs people out.`
      : `Joining another J5 Connect, or joining ${warning.host} again, leaves ${warning.host} first. That signs people out.`,
  ];
  if (warning.signedOut.length > 0) {
    lines.push(
      "These people sign in through it. Every device they signed in on is signed out, and so is every device paired from one of those:",
      ...warning.signedOut.map((person) =>
        person.name === null
          ? `  ${person.email ?? "Someone without a name yet"}`
          : person.email === null
            ? `  ${person.name}`
            : `  ${person.name} (${person.email})`,
      ),
    );
  }
  if (warning.waiting > 0) {
    lines.push(
      warning.waiting === 1
        ? "1 person is waiting to be let in, and their request ends."
        : `${String(warning.waiting)} people are waiting to be let in, and their requests end.`,
    );
  }
  if (warning.invitations > 0) {
    lines.push(
      warning.invitations === 1
        ? "1 invitation is still open, and it ends."
        : `${String(warning.invitations)} invitations are still open, and they end.`,
    );
  }
  lines.push(
    "Nobody is removed. Everyone keeps their levels on this server.",
    `Nothing has changed yet. To ${action === "leave" ? "leave" : "join"}, run this again with --yes.`,
  );
  return lines;
}

/**
 * Refuses, after printing what would end, to leave the J5 Connect this server is joined to unless
 * `--yes` was given (AC7, AC66). Joining the client this server already trusts leaves nothing.
 */
const confirmLeaving = Effect.fn("j5.identity.cli.confirmLeaving")(function* (
  flags: {
    readonly baseDir: Option.Option<string>;
    readonly devUrl: Option.Option<URL>;
    readonly yes: boolean;
  },
  joining: { readonly issuer: string; readonly clientId: string | null } | null,
) {
  if (flags.yes) return;
  const { warning } = yield* change({
    flags,
    viaServer: (origin) =>
      throughServer({ origin, path: J5_IDENTITY_CLI_LEAVE_WARNING_PATH, body: {} }).pipe(
        Effect.flatMap((body) =>
          decodeLeaveWarning(body).pipe(
            Effect.mapError(
              (cause) =>
                new ConnectCommandError({ reason: "The server's answer was unreadable.", cause }),
            ),
          ),
        ),
      ),
    locally: Effect.flatMap(Identity.Identity, (identity) => identity.leaveWarning).pipe(
      Effect.mapError((cause) => new ConnectCommandError({ reason: cause.message, cause })),
    ),
  });
  const lines = unconfirmedLeave(warning, joining);
  if (lines === null) return;
  yield* Console.error([...lines.slice(0, -1), ""].join("\n"));
  return yield* new ConnectCommandError({ reason: lines.at(-1)! });
});

/**
 * The warning a command without `--yes` stops at, or `null` when it leaves nothing: the server is
 * joined to none, or `joining` names the client it already trusts.
 */
export function unconfirmedLeave(
  warning: LeaveWarning["warning"],
  joining: { readonly issuer: string; readonly clientId: string | null } | null,
): ReadonlyArray<string> | null {
  if (warning === null) return null;
  if (
    joining !== null &&
    joining.issuer === warning.issuer &&
    joining.clientId === warning.clientId
  ) {
    return null;
  }
  return leaveWarningLines(warning, joining === null ? "leave" : "switch");
}

const addressesFlag = Flag.String("address").pipe(
  Flag.withDescription(
    "Another address this server is reached at, such as an HTTPS name in front of it. Repeat for several.",
  ),
  Flag.atLeast(0),
);

const redirectUrisCommand = Command.make("redirect-uris", {
  ...authLocationFlags,
  addresses: addressesFlag,
}).pipe(
  Command.withDescription(
    "Print the redirect URIs a J5 Connect's operator registers for this server before it joins.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const returnUrls = yield* change({
        flags,
        viaServer: (origin) =>
          throughServer({
            origin,
            path: J5_IDENTITY_CLI_RETURN_URLS_PATH,
            body: { addresses: flags.addresses },
          }).pipe(
            Effect.flatMap((body) =>
              decodeReturnUrls(body).pipe(
                Effect.map((decoded) => decoded.returnUrls),
                Effect.mapError(
                  (cause) =>
                    new ConnectCommandError({
                      reason: "The server's answer was unreadable.",
                      cause,
                    }),
                ),
              ),
            ),
          ),
        locally: Effect.flatMap(Identity.Identity, (identity) =>
          identity.returnUrls(flags.addresses),
        ),
      });
      yield* Console.log([...returnUrls, ""].join("\n"));
    }),
  ),
);

/**
 * Starts joining by signing in, through the running server, which the browser comes back to at
 * the address this machine reaches it at. With no server running, nothing could take it back.
 */
const joinBySigningIn = Effect.fn("j5.identity.cli.joinBySigningIn")(function* (flags: {
  readonly baseDir: Option.Option<string>;
  readonly devUrl: Option.Option<URL>;
  readonly issuer: string;
  readonly addresses: ReadonlyArray<string>;
}) {
  const authorizationUrl = yield* change({
    flags,
    viaServer: (origin) =>
      throughServer({
        origin,
        path: J5_IDENTITY_CLI_START_JOIN_PATH,
        body: { issuer: flags.issuer, returnAddress: origin, addresses: flags.addresses },
      }).pipe(
        Effect.flatMap((body) => {
          const url = field(body, "authorizationUrl");
          return typeof url === "string"
            ? Effect.succeed(url)
            : Effect.fail(
                new ConnectCommandError({ reason: "The server's answer was unreadable." }),
              );
        }),
      ),
    locally: Effect.fail(
      new ConnectCommandError({
        reason: "Start the server first: joining by signing in comes back to it.",
      }),
    ),
  });
  yield* Console.log(
    [
      "Open this address in a browser on this machine and sign in, as this server's owner, to join:",
      `  ${authorizationUrl}`,
      "It expires in ten minutes.",
      "",
    ].join("\n"),
  );
});

const joinCommand = Command.make("join", {
  ...authLocationFlags,
  issuer: Argument.String("issuer-url").pipe(
    Argument.withDescription("The J5 Connect's issuer URL, such as https://connect.example.com."),
  ),
  clientId: Flag.String("client-id").pipe(
    Flag.withDescription(
      "Only to join by hand: the client id the J5 Connect's operator registered for this server.",
    ),
    Flag.optional,
  ),
  clientSecretFile: Flag.String("client-secret-file").pipe(
    Flag.withDescription(
      "Only to join by hand: a file holding the client's secret, or `-` to read it from stdin.",
    ),
    Flag.optional,
  ),
  addresses: addressesFlag,
  yes: yesFlag,
}).pipe(
  Command.withDescription(
    "Trust a J5 Connect to sign people in. Prints an address to sign in at, on this machine, which registers this server; with --client-id and --client-secret-file, joins with a client its operator registered by hand. On a server already joined, it says who would be signed out and asks for --yes.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      if (Option.isNone(flags.clientId) && Option.isNone(flags.clientSecretFile)) {
        // Signing in registers a new client, so it leaves even the J5 Connect it names (AC66).
        yield* confirmLeaving(flags, { issuer: flags.issuer, clientId: null });
        return yield* joinBySigningIn(flags);
      }
      if (Option.isNone(flags.clientId) || Option.isNone(flags.clientSecretFile)) {
        return yield* new ConnectCommandError({
          reason: "Joining by hand takes both --client-id and --client-secret-file.",
        });
      }
      yield* confirmLeaving(flags, { issuer: flags.issuer, clientId: flags.clientId.value });
      const secret = yield* readSecret(flags.clientSecretFile.value);
      const request: JoinConnectRequest = {
        issuer: flags.issuer,
        clientId: flags.clientId.value,
        clientSecret: secret,
        addresses: flags.addresses,
      };
      const joined = yield* change({
        flags,
        viaServer: (origin) =>
          throughServer({ origin, path: J5_IDENTITY_CLI_JOIN_PATH, body: request }).pipe(
            Effect.flatMap((body) =>
              decodeJoined(body).pipe(
                Effect.mapError(
                  (cause) =>
                    new ConnectCommandError({
                      reason: "The server's answer was unreadable.",
                      cause,
                    }),
                ),
              ),
            ),
          ),
        locally: Effect.gen(function* () {
          const identity = yield* Identity.Identity;
          return yield* identity.join({
            issuer: request.issuer,
            clientId: request.clientId,
            clientSecret: request.clientSecret,
            addresses: flags.addresses,
          });
        }).pipe(
          Effect.mapError((cause) => new ConnectCommandError({ reason: cause.message, cause })),
        ),
      });
      yield* Console.log(
        [
          `This server now trusts ${joined.issuer} (client ${joined.clientId}).`,
          "People sign in at these addresses:",
          ...joined.returnUrls.map((url) => `  ${new URL(url).origin}`),
          "",
        ].join("\n"),
      );
    }),
  ),
);

const leaveCommand = Command.make("leave", { ...authLocationFlags, yes: yesFlag }).pipe(
  Command.withDescription(
    "Stop trusting the J5 Connect: clears its bindings and requests, and ends every session that came from sign-in. Says who would be signed out and asks for --yes.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      yield* confirmLeaving(flags, null);
      yield* change({
        flags,
        viaServer: (origin) =>
          throughServer({ origin, path: J5_IDENTITY_CLI_LEAVE_PATH, body: {} }).pipe(Effect.asVoid),
        locally: Effect.gen(function* () {
          const identity = yield* Identity.Identity;
          yield* identity.leave(null);
        }).pipe(
          Effect.mapError((cause) => new ConnectCommandError({ reason: cause.message, cause })),
        ),
      });
      yield* Console.log("This server no longer trusts a J5 Connect.\n");
    }),
  ),
);

/** `j5 auth connect`; upstream's `j5 auth connect-device` and `j5 connect` are other commands. */
export const authConnectCommand = Command.make("connect").pipe(
  Command.withDescription("Sign people in through a J5 Connect."),
  Command.withSubcommands([redirectUrisCommand, joinCommand, leaveCommand]),
);
