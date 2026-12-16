import type { SDKMessage, SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ClaudeSettings,
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
  type AgentPersonaClaudeCompaction,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import { ProviderAdapterV2RuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";
import { agentThreadShell } from "../test-support/threadShell.ts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import {
  CLAUDE_DEFAULT_INSTANCE_ID as instanceId,
  type ClaudeAgentSdkQueryOptions,
  makeClaudeAdapterV2,
} from "../../orchestration-v2/Adapters/ClaudeAdapterV2.ts";

const defaultSettings = Schema.decodeSync(ClaudeSettings)({});

it.effect(
  "isolates Claude query windows, usage and resume dialogs across a persona and its workers",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const home = yield* fileSystem.makeTempDirectoryScoped();
      const queries = new Map<
        ThreadId,
        { options: ClaudeAgentSdkQueryOptions; messages: Queue.Queue<SDKMessage> }
      >();
      let session = 0;
      const adapter = yield* makeClaudeAdapterV2({
        instanceId,
        settings: {
          ...defaultSettings,
          autoCompactWindow: "150000",
          idleCompaction: "onReturn",
          homePath: home,
        },
        environment: { HOME: home },
        attachmentsDir: home,
        fileSystem,
        path: yield* Path.Path,
        random: yield* SecureRandom.SecureRandom,
        idAllocator: yield* IdAllocator.IdAllocatorV2,
        queryRunner: {
          allocateSessionId: Effect.sync(() => `native-${++session}`),
          open: ({ threadId, options }) =>
            Effect.gen(function* () {
              const messages = yield* Queue.unbounded<SDKMessage>();
              queries.set(threadId, { options, messages });
              return {
                messages: Stream.fromQueue(messages),
                offer: () => Effect.void,
                setModel: () => Effect.void,
                applyFlagSettings: () => Effect.void,
                setPermissionMode: () => Effect.void,
                renameSession: () => Effect.void,
                backgroundTasks: () => Effect.succeed(false),
                mcpServerStatus: Effect.succeed([]),
                readMcpResource: () => Effect.die("unused"),
                callMcpTool: () => Effect.die("unused"),
                mcpAuthenticate: () => Effect.die("unused"),
                mcpSubmitOAuthCallbackUrl: () => Effect.die("unused"),
                reconnectMcpServer: () => Effect.die("unused"),
                listPermissionRules: Effect.succeed([]),
                stopTask: () => Effect.void,
                interrupt: Effect.void,
                close: Effect.void,
              };
            }),
          forkSession: () => Effect.die("unused"),
          subagentLaunchToolUseId: () => Effect.succeed(null),
          subagentModel: () => Effect.succeed(null),
          assertComplete: Effect.void,
        },
      });
      const modelSelection = { instanceId, model: "claude-sonnet-4-6" };
      const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: home,
      });
      const rootThreadId = ThreadId.make("coordinator");
      const run = Effect.fn("test.runClaudePersona")(function* (
        name: string,
        claudeCompaction: AgentPersonaClaudeCompaction | undefined,
        expected: string | undefined,
      ) {
        const threadId = ThreadId.make(name);
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make(name),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });
        const appThread = {
          ...agentThreadShell(threadId, "running"),
          lastVisitedAt: null,
          providerInstanceId: instanceId,
          modelSelection,
          activeProviderThreadId: providerThread.id,
          lineage: {
            parentThreadId: threadId === rootThreadId ? null : rootThreadId,
            relationshipToParent: threadId === rootThreadId ? null : "subagent",
            rootThreadId,
          },
          ...(claudeCompaction === undefined
            ? {}
            : {
                agentPersonaAssignment: {
                  personaId: name,
                  definitionVersion: 1,
                  authorityPolicy: "full-access",
                  resolvedRoute: "primary" as const,
                  resolvedDriver: ProviderDriverKind.make("claudeAgent"),
                  resolvedModelSelection: modelSelection,
                  claudeCompaction,
                },
              }),
        } as const;
        let previous: ClaudeAgentSdkQueryOptions | undefined;
        for (const ordinal of [2, 3]) {
          const id = `${name}-${ordinal}`;
          yield* runtime.startTurn({
            threadId,
            appThread,
            providerThread,
            modelSelection,
            runtimePolicy,
            runId: RunId.make(id),
            runOrdinal: ordinal,
            providerTurnOrdinal: ordinal,
            attemptId: RunAttemptId.make(id),
            rootNodeId: NodeId.make(id),
            message: {
              messageId: MessageId.make(id),
              createdBy: "user",
              creationSource: "web",
              text: "Continue.",
              attachments: [],
            },
          });
          const { options, messages } = queries.get(threadId)!;
          assert.isString(options.resume);
          if (previous) assert.strictEqual(options, previous);
          previous = options;
          const settings = options.settings as
            | { env?: Record<string, string>; autoCompactWindow?: number }
            | undefined;
          assert.equal(settings?.env?.CLAUDE_CODE_AUTO_COMPACT_WINDOW, expected);
          assert.equal(
            settings?.autoCompactWindow,
            expected === undefined ? undefined : Number(expected),
          );
          const dialog = yield* Effect.promise(() =>
            options.onUserDialog!(
              {
                dialogKind: "resume_return",
                payload: { sessionAgeMinutes: 90, estimatedTokens: 250000 },
              },
              { signal: AbortSignal.abort(), requestId: id },
            ),
          );
          assert.deepEqual(
            dialog,
            claudeCompaction?.idleCompaction === "off"
              ? { behavior: "completed", result: "continue" }
              : { behavior: "cancelled" },
          );
          const usage = {
            input_tokens: 1000,
            output_tokens: 10,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          };
          yield* Queue.offer(messages, {
            type: "assistant",
            message: {
              id,
              type: "message",
              role: "assistant",
              model: modelSelection.model,
              content: [{ type: "text", text: "Done." }],
              stop_reason: null,
              stop_sequence: null,
              usage,
            },
            parent_tool_use_id: null,
            uuid: `a-${id}`,
            session_id: options.resume,
          } as SDKMessage);
          yield* Queue.offer(messages, {
            type: "result",
            subtype: "success",
            duration_ms: 1,
            duration_api_ms: 1,
            is_error: false,
            num_turns: 1,
            result: "Done.",
            stop_reason: "end_turn",
            total_cost_usd: 0,
            usage: usage as SDKResultMessage["usage"],
            modelUsage: {},
            permission_denials: [],
            uuid: `r-${id}`,
            session_id: options.resume,
            terminal_reason: "completed",
          } as SDKMessage);
          const events = yield* runtime.events.pipe(
            Stream.takeUntil((event) => event.type === "turn.terminal"),
            Stream.runCollect,
          );
          assert.deepEqual(
            events.flatMap((event) =>
              event.type === "provider_turn.updated" && event.providerTurn.tokenUsage
                ? [event.providerTurn.tokenUsage.autoCompactThreshold]
                : [],
            ),
            [expected === undefined ? undefined : Number(expected) - 33000],
          );
        }
      });
      yield* Effect.all(
        [
          run("coordinator", { autoCompactWindow: "180000", idleCompaction: "off" }, "180000"),
          run("plain", undefined, "150000"),
          run("reviewer", { autoCompactWindow: "" }, undefined),
        ],
        { concurrency: "unbounded" },
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          IdAllocator.layer,
          McpProviderSessions.layer,
          NodeServices.layer,
          NodeCrypto.layer,
        ),
      ),
    ),
);
