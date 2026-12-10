import { NodeHttpServer } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import { FetchHttpClient, HttpClient, HttpClientError } from "effect/http";

import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as PeerLinks from "./PeerLinks.ts";
import * as PeerMcpClient from "./PeerMcpClient.ts";
import { descriptorOf, layerLinkingEnvironment, linkTo, servePeer } from "./PeerLinks.testkit.ts";

// J5 (register D46): an absent machine reads apart from other failures.
const Result = Schema.Struct({ modes: Schema.String });
const toolkit = Toolkit.make(
  Tool.make("probe", { description: "Answers.", success: Result }),
  Tool.make("refuse", {
    description: "Refuses the call.",
    success: Result,
    failure: OrchestratorMcpFailure,
    failureMode: "return",
  }),
);
const handlers = McpToolAccess.toLayer(toolkit, {
  probe: McpToolAccess.reads(() => Effect.succeed({ modes: "" })),
  refuse: McpToolAccess.reads(() =>
    Effect.fail(new OrchestratorMcpFailure({ code: "thread_not_found", message: "Gone." })),
  ),
});
const call = (client: PeerMcpClient.PeerMcpClient["Service"], tool: "probe" | "refuse") =>
  client
    .call({
      environmentId: descriptorOf("environment-box", "Box").environmentId,
      tool,
      arguments: {},
      limits: { runtimeMode: "full-access", interactionMode: "default" },
      success: Result,
    })
    .pipe(Effect.flip);

it.effect("says an address that no longer answers as the linked machine is unreachable", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* servePeer(
        descriptorOf("environment-box", "Box"),
        McpHttpServer.toolkitRegistration(toolkit, handlers),
      );
      const context = yield* Layer.build(
        layerLinkingEnvironment(descriptorOf("environment-a", "A")),
      );
      yield* linkTo(Context.get(context, PeerLinks.PeerLinks), b);
      const client = Context.get(context, PeerMcpClient.PeerMcpClient);
      expect(yield* call(client, "refuse")).toMatchObject({ code: "thread_not_found" });

      yield* Ref.set(b.descriptor, descriptorOf("environment-elsewhere", "Elsewhere"));
      expect(yield* call(client, "refuse")).toMatchObject({ code: "peer_unreachable" });
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("says a call cut on the way got no answer", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* servePeer(
        descriptorOf("environment-box", "Box"),
        McpHttpServer.toolkitRegistration(toolkit, handlers),
      );
      const context = yield* Layer.build(
        layerLinkingEnvironment(descriptorOf("environment-a", "A")),
      );
      yield* linkTo(Context.get(context, PeerLinks.PeerLinks), b);
      const fetch = yield* HttpClient.HttpClient.pipe(Effect.provide(FetchHttpClient.layer));
      // The session opens; the tool call's connection drops before any answer.
      const cutting = HttpClient.make((request) =>
        request.body._tag === "Uint8Array" &&
        new TextDecoder().decode(request.body.body).includes('"tools/call"')
          ? Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({ request, description: "cut" }),
              }),
            )
          : fetch.execute(request),
      );
      const client = Context.get(
        yield* Layer.build(
          PeerMcpClient.layer.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, cutting)),
            Layer.provide(Layer.succeedContext(context)),
          ),
        ),
        PeerMcpClient.PeerMcpClient,
      );
      expect(yield* call(client, "probe")).toMatchObject({ code: "peer_unreachable" });
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);
