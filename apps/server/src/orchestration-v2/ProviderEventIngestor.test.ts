import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
  type ModelSelection,
  type OrchestrationV2PlanArtifact,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";

const threadId = ThreadId.make("thread:ingest-plan");
const instanceId = ProviderInstanceId.make("acp");
const originRunId = RunId.make("run:ingest-plan:origin");
const laterRunId = RunId.make("run:ingest-plan:later");

const plan: OrchestrationV2PlanArtifact = {
  id: PlanId.make("plan:ingest-plan"),
  threadId,
  runId: originRunId,
  nodeId: NodeId.make("node:ingest-plan"),
  status: "active",
  kind: "todo_list",
  steps: [{ id: "1", text: "Count to three", status: "running" }],
};

const layer = (() => {
  const database = SqlitePersistence.layerMemory;
  const stores = Layer.merge(
    EventStore.layer,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
  ).pipe(Layer.provide(database));
  const git = GitVcsDriver.layer.pipe(
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "ingest-plan-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return ProviderEventIngestor.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        stores,
        EventSink.layer.pipe(Layer.provide(Layer.mergeAll(stores, database))),
        IdAllocator.layer,
        ThreadCommandExecutor.layer,
        ProviderInstanceRegistry.layerEmpty,
      ).pipe(Layer.provideMerge(git)),
    ),
  );
})();

const reportedBy = (runId: RunId) =>
  Effect.gen(function* () {
    const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
    const [event] = yield* ingestor.normalize({
      providerSessionId: ProviderSessionId.make("provider-session:ingest-plan"),
      providerInstanceId: instanceId,
      threadId,
      runId,
      event: { type: "plan.updated", driver: ProviderDriverKind.make("acp"), plan },
    });
    assert(event?.type === "plan.updated" && event.payload.kind === "todo_list");
    assert.equal(event.payload.runId, originRunId);
    return event.payload.reportedByRunId;
  });

const createThread = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  yield* eventSink.write({
    events: [
      {
        id: yield* idAllocator.allocate.event({ threadId }),
        type: "thread.created",
        threadId,
        occurredAt: now,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: threadId,
          projectId: ProjectId.make("project:ingest-plan"),
          title: "Plan",
          providerInstanceId: instanceId,
          modelSelection: { instanceId, model: "test" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          branchPullRequest: null,
          activeOrderKey: null,
          activeProviderThreadId: null,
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
      },
    ],
  });
});

describe("ProviderEventIngestor plan updates", () => {
  it.effect("records the run that reported each todo list update", () =>
    Effect.gen(function* () {
      yield* createThread;
      assert.equal(yield* reportedBy(laterRunId), laterRunId);
      assert.equal(yield* reportedBy(originRunId), originRunId);
    }).pipe(Effect.provide(layer)),
  );
});

describe("ProviderEventIngestor provider model switches", () => {
  it.effect("follows a session model switch unless the run or the pick moved on", () =>
    Effect.gen(function* () {
      yield* createThread;
      const now = yield* DateTime.now;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const picked: ModelSelection = { instanceId, model: "test" };
      const switched: ModelSelection = { instanceId, model: "fallback" };
      const run = {
        id: originRunId,
        threadId,
        ordinal: 1,
        providerInstanceId: instanceId,
        modelSelection: picked,
        providerThreadId: null,
        userMessageId: MessageId.make("message:ingest-switch"),
        rootNodeId: null,
        activeAttemptId: RunAttemptId.make("attempt:ingest-switch"),
        status: "running",
        requestedAt: now,
        startedAt: now,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      } satisfies OrchestrationV2Run;
      const write = (
        event:
          | { readonly type: "run.created" | "run.updated"; readonly payload: OrchestrationV2Run }
          | { readonly type: "thread.model-selection-updated"; readonly model: string },
      ) =>
        Effect.gen(function* () {
          const id = yield* idAllocator.allocate.event({ threadId });
          const thread = yield* projections.getThread(threadId);
          yield* eventSink.write({
            events: [
              event.type === "thread.model-selection-updated"
                ? {
                    id,
                    type: event.type,
                    threadId,
                    occurredAt: now,
                    payload: { ...thread, modelSelection: { instanceId, model: event.model } },
                  }
                : { id, type: event.type, threadId, occurredAt: now, payload: event.payload },
            ],
          });
        });
      const reportSwitch = (modelSelection: ModelSelection) =>
        ingestor.ingestNormalized({
          providerSessionId: ProviderSessionId.make("provider-session:ingest-switch"),
          providerInstanceId: instanceId,
          threadId,
          event: {
            type: "app_thread.model_selection.updated",
            runId: run.id,
            attemptId: run.activeAttemptId,
            driver: ProviderDriverKind.make("acp"),
            threadId,
            previousModelSelection: picked,
            modelSelection,
          },
        });
      const threadModel = projections
        .getThread(threadId)
        .pipe(Effect.map((thread) => thread.modelSelection.model));
      yield* write({ type: "run.created", payload: run });

      assert.lengthOf(
        yield* reportSwitch({ ...switched, instanceId: ProviderInstanceId.make("other") }),
        0,
      );
      assert.lengthOf(yield* reportSwitch(switched), 1);
      assert.equal(yield* threadModel, "fallback");

      // A pick the user made while the run was active wins.
      yield* write({ type: "thread.model-selection-updated", model: "user-pick" });
      assert.lengthOf(yield* reportSwitch(switched), 0);
      assert.equal(yield* threadModel, "user-pick");

      // A run that is no longer current cannot move the thread.
      yield* write({ type: "thread.model-selection-updated", model: "test" });
      yield* write({
        type: "run.updated",
        payload: { ...run, status: "interrupted", completedAt: now },
      });
      assert.lengthOf(yield* reportSwitch(switched), 0);
      assert.equal(yield* threadModel, "test");
    }).pipe(Effect.provide(layer)),
  );
});
