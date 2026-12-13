import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { ServerConfig } from "../../config.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as Analytics from "../../telemetry/AnalyticsService.ts";

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("J5 telemetry", (it) => {
  it.effect("keeps the verification tag out of anonymous feedback requests", () =>
    Effect.gen(function* () {
      const requests: string[] = [];
      const client = HttpClient.make((request) => {
        if (request.body._tag === "Uint8Array") {
          requests.push(new TextDecoder().decode(request.body.body));
        }
        return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null)));
      });
      const analytics = Analytics.layer.pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "j5-feedback-" })),
        Layer.provide(ManagedPolicy.layerTest()),
        Layer.provide(Layer.succeed(HostProcess.Environment, {})),
        Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              T3CODE_TELEMETRY_ENABLED: true,
              J5CODE_TELEMETRY_TAG: "synthetic-run",
            }),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* Analytics.AnalyticsService;
        yield* service.record("test.ordinary");
        yield* service.record("test.feedback", {}, { anonymous: true });
        yield* service.flush;
      }).pipe(Effect.provide(analytics));
      assert.lengthOf(requests, 2);
      assert.include(requests[0]!, "synthetic-run");
      assert.include(requests[1]!, "test.feedback");
      assert.notInclude(requests[1]!, "synthetic-run");
    }),
  );
});
