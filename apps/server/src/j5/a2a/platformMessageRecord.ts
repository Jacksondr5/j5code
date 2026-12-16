import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2InternalCommand,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Ref from "effect/Ref";

import { ProjectionStoreV2 } from "../../orchestration-v2/ProjectionStore.ts";

type PlatformMessageRecordCommand = Extract<
  OrchestrationV2InternalCommand,
  { readonly type: "platform-message.record" }
>;
type Events = Ref.Ref<Array<OrchestrationV2DomainEvent>>;

/**
 * The orchestrator's `platform-message.record` dispatch: a platform message joins the run's
 * history as a system steer, without starting or queuing a run.
 */
export const makePlatformMessageRecord = Effect.fn("j5.a2a.makePlatformMessageRecord")(function* <
  D,
  EmitError,
  OrdinalError,
>(deps: {
  readonly emit: (
    events: Events,
    command: PlatformMessageRecordCommand,
  ) => (event: Omit<OrchestrationV2DomainEvent, "id">) => Effect.Effect<unknown, EmitError>;
  readonly mapDispatchError: (
    command: PlatformMessageRecordCommand,
  ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, D, R>;
  readonly nextTurnItemOrdinal: (
    projection: Pick<OrchestrationV2ThreadProjection, "thread">,
  ) => Effect.Effect<number, OrdinalError>;
}) {
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const projectionStore = yield* ProjectionStoreV2;
  return Effect.fn("orchestrationV2.dispatch.platformMessageRecord")(function* (
    command: PlatformMessageRecordCommand,
    events: Events,
  ) {
    const projection = yield* projectionStore
      .getThreadRecords(command.threadId, ["runs"])
      .pipe(deps.mapDispatchError(command));
    const run = projection.runs.find((candidate) => candidate.id === command.runId);
    if (run === undefined) {
      return yield* deps.mapDispatchError(command)(
        Effect.fail(`Run ${command.runId} is not in thread ${command.threadId}.`),
      );
    }
    const now = yield* DateTime.now;
    const emitEvent = deps.emit(events, command);
    yield* emitEvent({
      type: "message.updated",
      threadId: command.threadId,
      runId: run.id,
      ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
      providerInstanceId: run.providerInstanceId,
      occurredAt: now,
      payload: {
        id: command.messageId,
        threadId: command.threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        role: "user",
        text: command.text,
        attachments: [],
        streaming: false,
        createdBy: "system",
        creationSource: "server",
        createdAt: now,
        updatedAt: now,
      },
    });
    // A steer never opens a new response group, so the agent's work stays under its assignment.
    yield* emitEvent({
      type: "turn-item.updated",
      threadId: command.threadId,
      runId: run.id,
      ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
      providerInstanceId: run.providerInstanceId,
      occurredAt: now,
      payload: {
        id: idAllocator.derive.userTurnItem({ messageId: command.messageId }),
        threadId: command.threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        providerThreadId: run.providerThreadId,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: yield* deps.nextTurnItemOrdinal({ thread: projection.thread }),
        status: "completed",
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "user_message",
        messageId: command.messageId,
        inputIntent: "steer",
        text: command.text,
        attachments: [],
        createdBy: "system",
        creationSource: "server",
      },
    });
  });
});
