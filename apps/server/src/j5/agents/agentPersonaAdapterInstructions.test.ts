import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  MessageId,
  type ModelSelection,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as CursorAgentSdk from "@t3tools/provider-cursor/server/CursorAgentSdk";
import { makeCursorAdapterV2 } from "@t3tools/provider-cursor/testing";
import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";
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

  it.effect.each([{ hasT3Mcp: true }, { hasT3Mcp: false }])(
    "prepends persona instructions to Cursor's prompt until a Compact (MCP $hasT3Mcp)",
    ({ hasT3Mcp }) =>
      Effect.gen(function* () {
        const workspace = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({
          prefix: "cursor-persona-",
        });
        const sent: Array<string> = [];
        const instanceId = ProviderInstanceId.make("cursor");
        const threadId = ThreadId.make("cursor-persona-thread");
        if (hasT3Mcp) {
          yield* (yield* McpProviderSessions.McpProviderSessions).set({
            environmentId: EnvironmentId.make("cursor-persona-environment"),
            threadId,
            providerSessionId: "cursor-persona-session",
            providerInstanceId: instanceId,
            endpoint: "http://127.0.0.1:43123/mcp",
            authorizationHeader: "Bearer synthetic-cursor-token",
            browserToolsAvailable: true,
          });
        }
        const modelSelection = { instanceId, model: "composer-2.5" };
        const runtimePolicy = ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: workspace,
          agentPersonaInstructions: "Begin every reply with ZEBRA-7.",
        });
        const adapter = yield* makeCursorAdapterV2({
          instanceId,
          environment: { HOME: workspace },
        }).pipe(
          Effect.provideService(CursorAgentSdk.CursorAgentSdkRunner, {
            assertComplete: Effect.void,
            open: () =>
              Effect.succeed({
                agentId: "native-cursor-persona",
                listMessages: Effect.succeed([]),
                close: Effect.void,
                send: (input) =>
                  Effect.sync(() => {
                    sent.push(
                      typeof input.message === "string" ? input.message : input.message.text,
                    );
                    const runId = `native-cursor-persona-run-${sent.length}`;
                    return {
                      agentId: "native-cursor-persona",
                      runId,
                      wait: Effect.succeed({
                        id: runId,
                        requestId: `native-cursor-persona-request-${sent.length}`,
                        status: "finished" as const,
                        model: { id: "composer-2.5" },
                        durationMs: 1,
                      }),
                      cancel: Effect.void,
                    };
                  }),
              }),
          }),
          Effect.provide(TestProviderHost.layer({ cwd: workspace })),
        );
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("cursor-persona-session"),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });
        const now = yield* DateTime.now;
        let runOrdinal = 0;
        const send = Effect.fnUntraced(function* (compact = false) {
          runOrdinal += 1;
          const turnInput = {
            threadId,
            providerThread,
            modelSelection,
            runtimePolicy,
            runId: RunId.make(`cursor-persona-run-${runOrdinal}`),
            runOrdinal,
            providerTurnOrdinal: runOrdinal,
            attemptId: RunAttemptId.make(`cursor-persona-attempt-${runOrdinal}`),
            rootNodeId: NodeId.make(`cursor-persona-root-${runOrdinal}`),
            appThread: {
              id: threadId,
              projectId: ProjectId.make("cursor-persona-project"),
              createdBy: "user" as const,
              creationSource: "web" as const,
              title: "Cursor persona",
              providerInstanceId: instanceId,
              modelSelection,
              runtimeMode: "full-access" as const,
              interactionMode: "default" as const,
              branch: null,
              worktreePath: null,
              activeProviderThreadId: providerThread.id,
              lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
              archivedAt: null,
              settledOverride: null,
              settledAt: null,
              lastVisitedAt: null,
              deletedAt: null,
            },
            message: {
              messageId: MessageId.make(`cursor-persona-message-${runOrdinal}`),
              createdBy: "user" as const,
              creationSource: "web" as const,
              text: "Say hello.",
              attachments: [],
            },
          };
          yield* compact ? runtime.compactThread!(turnInput) : runtime.startTurn(turnInput);
          yield* runtime.events.pipe(
            Stream.takeUntil((event) => event.type === "turn.terminal"),
            Stream.runDrain,
          );
          return sent.at(-1)!.includes("Begin every reply with ZEBRA-7.");
        });

        assert.isTrue(yield* send(), "the first turn carries the persona");
        if (!hasT3Mcp) return;
        assert.isFalse(yield* send(), "a told conversation is not told again");
        yield* send(true);
        assert.isTrue(yield* send(), "a Compact drops the persona, so it is sent again");
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.mergeAll(NodeServices.layer, IdAllocator.layer, McpProviderSessions.layer),
        ),
      ),
  );
});
