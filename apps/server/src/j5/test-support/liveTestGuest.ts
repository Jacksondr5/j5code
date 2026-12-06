// @effect-diagnostics nodeBuiltinImport:off - reads the live-test J5 Connect's client secret.
// The live-test rig's `guest`, made over the socket as the People page makes it. Adds the test
// account to the rig's J5 Connect (`liveTestConnect.ts`), and joins it first if the server isn't
// joined to it. Takes a Manage token on stdin, flags as `parseArgs` below; prints
// `{"kind":"signIn"|"new","url":...,"account":...}`. `--sign-in-if-here` gives someone already
// here the server's sign-in page.
import * as NodeFS from "node:fs";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeUtil from "node:util";
import {
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
  ProjectId,
  ThreadId,
  WsRpcGroup,
} from "@t3tools/contracts";
import {
  J5_IDENTITY_CLI_JOIN_PATH,
  J5_IDENTITY_WS_METHODS,
  J5_PEOPLE_WS_METHODS,
  markedAsShareLink,
  type PersonLevel,
  type PersonScope,
} from "@t3tools/contracts/j5";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";

import { personNameKey } from "../sharing/PersonAccess.ts";
import {
  LIVE_TEST_CLIENT_ID,
  addLiveTestAccount,
  liveTestConnectFiles,
} from "./liveTestConnect.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    server: { type: "string" },
    name: { type: "string" },
    web: { type: "string" },
    level: { type: "string" },
    scope: { type: "string" },
    "scope-id": { type: "string" },
    issuer: { type: "string" },
    "connect-dir": { type: "string" },
    "sign-in-if-here": { type: "boolean" },
  },
});

const LEVELS: ReadonlyArray<string> = ["viewer", "collaborator", "owner"];

const scopeOf = (kind: string | undefined, id: string | undefined): PersonScope | undefined =>
  kind === "server"
    ? { kind: "server" }
    : kind === "project" && id !== undefined
      ? { kind: "project", projectId: ProjectId.make(id) }
      : kind === "thread" && id !== undefined
        ? { kind: "thread", threadId: ThreadId.make(id) }
        : undefined;

const WebSocketTicket = Schema.Struct({ ticket: Schema.String });

class GuestRefusal extends Schema.TaggedError<GuestRefusal>()("GuestRefusal", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

const program = Effect.gen(function* () {
  const { server, web, name, issuer } = values;
  const connectDir = values["connect-dir"];
  if (
    server === undefined ||
    web === undefined ||
    name === undefined ||
    issuer === undefined ||
    connectDir === undefined
  ) {
    return yield* new GuestRefusal({
      reason: "Give --server, --web, --name, --issuer and --connect-dir.",
    });
  }
  const files = liveTestConnectFiles(connectDir);
  const urlFor = (token: string) =>
    markedAsShareLink(setPairingTokenOnUrl(new URL("/pair", web), token).toString());
  if (values.level !== undefined && !LEVELS.includes(values.level)) {
    return yield* new GuestRefusal({ reason: `--level is one of ${LEVELS.join(", ")}.` });
  }
  const token = (yield* Effect.promise(() => new Response(process.stdin).text())).trim();

  // A bearer client opens the socket with a ticket, as a remote app does.
  const client = yield* HttpClient.HttpClient;
  const answer = yield* client.execute(
    HttpClientRequest.post(`${server}/api/auth/websocket-ticket/rpc`).pipe(
      HttpClientRequest.bearerToken(token),
    ),
  );
  if (answer.status !== 200) {
    return yield* new GuestRefusal({
      reason: `The server refused the token (HTTP ${answer.status}).`,
    });
  }
  const { ticket } = yield* answer.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(WebSocketTicket)),
  );
  const socketUrl = new URL(`${server.replace(/^http/, "ws")}/ws`);
  socketUrl.searchParams.set(
    ORCHESTRATION_PROTOCOL_QUERY_PARAM,
    String(ORCHESTRATION_PROTOCOL_VERSION),
  );
  socketUrl.searchParams.set("wsTicket", ticket);
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(NodeSocket.layerWebSocket(socketUrl.toString())),
      Layer.provide(RpcSerialization.layerJson),
    ),
  );
  const rpc = yield* RpcClient.make(WsRpcGroup).pipe(Effect.provideContext(protocol));

  // Joined once; a server joined to another J5 Connect is left for whoever joined it to undo.
  const { connect } = yield* rpc[J5_IDENTITY_WS_METHODS.getIdentity]({});
  if (connect !== null && connect.issuer !== issuer) {
    return yield* new GuestRefusal({
      reason: `This server is joined to ${connect.issuer}, not the live-test J5 Connect. Leave it first: node apps/server/src/bin.ts auth connect leave --base-dir <home>`,
    });
  }
  if (connect === null) {
    // The token is a CLI session, so the server takes it where the j5 CLI joins.
    const joined = yield* HttpClientRequest.post(`${server}${J5_IDENTITY_CLI_JOIN_PATH}`).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.bodyJson({
        issuer,
        clientId: LIVE_TEST_CLIENT_ID,
        clientSecret: NodeFS.readFileSync(files.secret, "utf8").trim(),
        addresses: [web],
      }),
      Effect.flatMap(client.execute),
    );
    if (joined.status !== 200) {
      return yield* new GuestRefusal({
        reason: `The server did not join the live-test J5 Connect (HTTP ${joined.status}): ${yield* joined.text}`,
      });
    }
  }

  const { name: accountName, email } = addLiveTestAccount(files.accounts, name, personNameKey);
  const account = { name: accountName, email };
  const { people } = yield* rpc[J5_PEOPLE_WS_METHODS.listPeople]({});
  const here = people.some(
    (entry) => entry.name !== null && personNameKey(entry.name) === personNameKey(name),
  );
  if (here) {
    // An invitation never changes the access of someone already here (People and access AC33).
    if (values["sign-in-if-here"] !== true) {
      return yield* new GuestRefusal({
        reason: `${name} is already on this server. Change their level on the People page, or run guest "${name}" with no flags to sign in on another device.`,
      });
    }
    return { kind: "signIn" as const, url: new URL("/pair", web).toString(), account };
  }
  const scope = scopeOf(values.scope, values["scope-id"]);
  if (scope === undefined) {
    return yield* new GuestRefusal({
      reason:
        "This home has no test project to add someone to. Give --server, --project <id> or --thread <id>.",
    });
  }
  const link = yield* rpc[J5_PEOPLE_WS_METHODS.createLink]({
    kind: "invite",
    scope,
    level: (values.level ?? "viewer") as PersonLevel,
    use: "one",
    name,
    signIn: true,
  });
  return { kind: "new" as const, url: urlFor(link.token), account };
});

if (import.meta.main) {
  Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer))).then(
    (made) => process.stdout.write(`${JSON.stringify(made)}\n`),
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
