import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { type ModelSelection, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PULL_REQUEST_LINKING_INSTRUCTIONS } from "@t3tools/provider-core/server/runtimeInstructions";
import type { AcpAdapterV2RuntimeInput } from "@t3tools/provider-acp/server/adapter";

import {
  CLAUDE_PROVIDER,
  makeClaudeQueryOptions,
} from "../../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import { buildCodexTurnStartParams } from "../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import { makeAntigravityAcpAdapterFlavor } from "../../orchestration-v2/Adapters/AntigravityAdapterV2.ts";
import { T3_CODE_ORCHESTRATION_INSTRUCTIONS } from "@t3tools/provider-core/server/orchestrationInstructions";

const CLAUDE_TEST_MODEL_SELECTION = {
  instanceId: ProviderInstanceId.make(CLAUDE_PROVIDER),
  model: "claude-sonnet-4-6",
  options: [{ id: "effort", value: "ultrathink" }],
} satisfies ModelSelection;

describe("agent persona adapter instructions", () => {
  it("adds persona instructions to Claude's system prompt without requiring MCP", () => {
    const options = makeClaudeQueryOptions({
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "native-builder-instructions",
      resume: false,
      cwd: "/workspace",
      agentPersonaInstructions: "Builder instructions",
    });

    assert.isObject(options.systemPrompt);
    const systemPrompt = options.systemPrompt as { readonly append?: string };
    assert.include(systemPrompt.append ?? "", "Builder instructions");
    assert.include(systemPrompt.append ?? "", "<runtime_info>");
    assert.notInclude(systemPrompt.append ?? "", T3_CODE_ORCHESTRATION_INSTRUCTIONS);
  });

  it.effect("adds persona instructions without requiring the T3 MCP server", () =>
    Effect.gen(function* () {
      const params = yield* buildCodexTurnStartParams({
        nativeThreadId: "native-builder-instructions",
        codexInput: [{ type: "text", text: "implement this handoff" }],
        runtimePolicy: {
          runtimeMode: "auto-accept-edits",
          interactionMode: "default",
          cwd: "/workspace",
          agentPersonaInstructions: "Builder instructions",
        },
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.6-sol",
        },
        hasT3Mcp: false,
      });

      assert.deepEqual(params.additionalContext, {
        j5_agent_persona: { kind: "application", value: "Builder instructions" },
      });
    }),
  );

  it.effect.each([
    {
      persona: "Builder instructions",
      append: `${PULL_REQUEST_LINKING_INSTRUCTIONS}\n\nBuilder instructions`,
    },
    { persona: undefined, append: PULL_REQUEST_LINKING_INSTRUCTIONS },
  ])(
    "appends persona instructions ($persona) to Antigravity's session system prompt",
    ({ persona, append }) =>
      Effect.gen(function* () {
        let sessionSystemPromptAppend: string | undefined;
        const flavor = makeAntigravityAcpAdapterFlavor({
          instanceId: ProviderInstanceId.make("antigravity"),
          random: undefined as never,
          fileSystem: undefined as never,
          path: undefined as never,
          host: undefined as never,
          selfInvocation: undefined as never,
          makeRuntime: (input) => {
            sessionSystemPromptAppend = input.sessionSystemPromptAppend;
            return Effect.succeed({} as never);
          },
          withProcess: (_stop, task) => task,
          defaultModel: Effect.undefined,
        });
        yield* flavor.makeRuntime({
          cwd: "/workspace",
          runtimePolicy: {
            runtimeMode: "full-access",
            interactionMode: "default",
            cwd: "/workspace",
            ...(persona === undefined ? {} : { agentPersonaInstructions: persona }),
          },
        } as AcpAdapterV2RuntimeInput);

        assert.equal(sessionSystemPromptAppend, append);
      }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );
});
