// The live-test rig's `guest` link, made over the socket as the People page makes it, since
// `j5 pair` pairs only Owners. Takes a Manage token on stdin, flags as `parseArgs` below; prints
// `{"kind":"device"|"new","url":...}`. `--device-if-here` gives someone already here a device link.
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

const { values } = NodeUtil.parseArgs({
  options: {
    server: { type: "string" },
    name: { type: "string" },
    web: { type: "string" },
    level: { type: "string" },
    scope: { type: "string" },
    "scope-id": { type: "string" },
    "device-if-here": { type: "boolean" },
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
  const { server, web, name } = values;
  if (server === undefined || web === undefined || name === undefined) {
    return yield* new GuestRefusal({ reason: "Give --server, --web and --name." });
  }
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

  const { people } = yield* rpc[J5_PEOPLE_WS_METHODS.listPeople]({});
  const here = people.find(
    (entry) => entry.name !== null && personNameKey(entry.name) === personNameKey(name),
  );
  if (here !== undefined && values["device-if-here"] === true) {
    const link = yield* rpc[J5_PEOPLE_WS_METHODS.createLink]({
      kind: "device",
      personId: here.personId,
    });
    return { kind: "device" as const, url: urlFor(link.token) };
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
  });
  return { kind: "new" as const, url: urlFor(link.token) };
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
