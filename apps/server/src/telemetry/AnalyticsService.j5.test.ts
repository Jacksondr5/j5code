import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as AnalyticsService from "./AnalyticsService.ts";

interface SentBatch {
  readonly url: string;
  readonly body: {
    readonly api_key?: unknown;
    readonly batch?: ReadonlyArray<{ readonly properties?: { readonly telemetryTag?: unknown } }>;
  };
}

const sendWith = (config: Record<string, unknown>, count = 1) =>
  Effect.gen(function* () {
    const sent: Array<SentBatch> = [];
    const client = HttpClient.make((request) =>
      Effect.sync(() => {
        if (request.body._tag === "Uint8Array") {
          sent.push({
            url: request.url,
            body: JSON.parse(new TextDecoder().decode(request.body.body)),
          });
        }
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }),
    );
    yield* Effect.gen(function* () {
      const analytics = yield* AnalyticsService.AnalyticsService;
      for (let index = 0; index < count; index++) {
        yield* analytics.record("test.j5.event", { index });
      }
      yield* analytics.flush;
    }).pipe(
      Effect.provide(
        AnalyticsService.layer.pipe(
          Layer.provideMerge(
            ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "j5-telemetry-" }),
          ),
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config))),
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(HostProcess.Platform, "linux"),
              Layer.succeed(HostProcess.Architecture, "x64"),
              Layer.succeed(HostProcess.Environment, {}),
              Layer.succeed(HttpClient.HttpClient, client),
              ManagedPolicy.layerTest(),
            ),
          ),
        ),
      ),
    );
    return sent;
  });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("AnalyticsService in J5", (it) => {
  // Register D27: released builds report to J5's PostHog project, never upstream's relay.
  it.effect("sends to J5's PostHog project by default", () =>
    Effect.gen(function* () {
      const sent = yield* sendWith({});
      assert.deepEqual(
        sent.map(({ url, body }) => ({ url, apiKey: body.api_key })),
        [
          {
            url: "https://us.i.posthog.com/batch/",
            apiKey: "phc_BSjtyFQBUZoDkwGKpgCT24devkjfiR9uhK9U7Qme5xcf",
          },
        ],
      );
    }),
  );

  // FORK.md case 63: a tester's tag rides on every event, trimmed.
  it.effect("tags every event with J5CODE_TELEMETRY_TAG", () =>
    Effect.gen(function* () {
      const sent = yield* sendWith(
        {
          T3CODE_TELEMETRY_ENABLED: true,
          T3CODE_POSTHOG_KEY: "phc_test_key",
          T3CODE_POSTHOG_HOST: "http://localhost",
          T3CODE_TELEMETRY_FLUSH_BATCH_SIZE: 20,
          J5CODE_TELEMETRY_TAG: " verify-run-42 ",
        },
        45,
      );
      const tags = sent.flatMap(({ body }) =>
        (body.batch ?? []).map((event) => event.properties?.telemetryTag),
      );
      assert.lengthOf(tags, 45);
      assert.deepEqual(new Set(tags), new Set(["verify-run-42"]));
    }),
  );
});
