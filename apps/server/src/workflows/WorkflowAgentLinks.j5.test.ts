import { assert, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as WorkflowAgentLinks from "./WorkflowAgentLinks.ts";

it.effect("refuses to continue a linked thread before sending the prompt to the peer", () =>
  Effect.gen(function* () {
    const links = yield* WorkflowAgentLinks.make;
    const error = yield* links
      .start(
        {
          key: "run-1/check/1",
          origin: { runId: "run-1", workflow: "review", step: "check" },
          title: "Review",
          prompt: "Submit the missing result.",
          outputSchema: { type: "object" },
          model: undefined,
          project: undefined,
          environment: "remote",
          thread: "thread-1",
        },
        "remote",
        "workflow:check",
        EnvironmentId.make("local"),
      )
      .pipe(Effect.flip);
    assert.include(error.reason, "cannot continue a thread in a linked environment");
  }).pipe(
    Effect.provide(
      Layer.merge(
        Layer.mock(PeerLinks.PeerLinks)({ enabled: Effect.succeed(true) }),
        Layer.mock(PeerMcpClient.PeerMcpClient)({
          call: () => Effect.die("A linked continuation must not reach the peer"),
        }),
      ),
    ),
  ),
);
