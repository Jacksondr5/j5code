import type { CommandId, OrchestrationV2ThreadShell, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  latestActiveRun,
  ThreadManagementService,
} from "../../orchestration-v2/ThreadManagementService.ts";
import { isAutoSettlementCandidate } from "../../orchestration-v2/ThreadSettlementService.ts";
import * as TerminalManager from "../../terminal/Manager.ts";
import { ArchiveAgentService } from "./ArchiveAgentService.ts";
import { A2AArchiveFacts } from "./ArchiveFactsService.ts";
import type { LedgerProjectId, ParticipantId } from "./contracts.ts";
import { CrewWorktrees } from "./CrewWorktrees.ts";
import { AGENT_STOP_REASON, stopThread } from "./stopThread.ts";
import { getThreadRecordsIfPresent } from "./threadProjectionReads.ts";

/**
 * Each act on one Crew seat, run the same way for a seat here and, through the host's
 * `j5_crew_seat`, for a seat on another machine (Crews AC34).
 */

export class CrewSeatActError extends Schema.TaggedError<CrewSeatActError>()("CrewSeatActError", {
  phase: Schema.String,
  seatName: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message() {
    return `${this.phase} (seat ${this.seatName}) failed: ${this.cause instanceof Error ? this.cause.message : String(this.cause)}`;
  }
}

export interface CrewSeatRef {
  readonly seatName: string;
  readonly threadId: ThreadId;
}

/** `never_created`: the seat's row was recorded but its thread never came to exist. */
export type SeatStopResult = "interrupt_requested" | "already_idle" | "archived" | "never_created";

/**
 * Stops one seat the way upstream's Stop does (`thread.stop`). A seat whose thread provably never
 * came to exist (the store answers not-found and no home was registered) is `never_created`; a
 * store that cannot answer, or a home with no thread, fails the stop rather than skipping a seat
 * that may be live.
 */
export const stopSeat = Effect.fn("j5.a2a.crewSeatActs.stopSeat")(function* (
  seat: CrewSeatRef,
  input: {
    readonly commandId: CommandId;
    /** Set when an agent stops it; a person's stop keeps upstream's "Stopped by user". */
    readonly byAgent: boolean;
  },
) {
  const threads = yield* ThreadManagementService;
  const failed = (phase: string) => (cause: unknown) =>
    new CrewSeatActError({ phase, seatName: seat.seatName, cause });
  const projection = yield* getThreadRecordsIfPresent(threads, seat.threadId, ["runs"]).pipe(
    Effect.mapError(failed("reading a seat")),
  );
  if (projection === null) {
    const home = yield* (yield* A2AArchiveFacts)
      .readForThread(seat.threadId)
      .pipe(Effect.mapError(failed("reading a seat's home")));
    if (home.state === "not-an-a2a-participant") return "never_created" as const;
    return yield* failed("reading a seat")(
      new Error(`seat thread ${seat.threadId} has a home but no thread`),
    );
  }
  if (projection.thread.archivedAt !== null) return "archived" as const;
  yield* stopThread(threads, {
    commandId: input.commandId,
    threadId: seat.threadId,
    ...(input.byAgent ? { reason: AGENT_STOP_REASON } : {}),
  }).pipe(Effect.mapError(failed("stopping a seat")));
  return latestActiveRun(projection) === undefined
    ? ("already_idle" as const)
    : ("interrupt_requested" as const);
});

/**
 * Whether a Captain's settle carries this seat: only if upstream's `isAutoSettlementCandidate`
 * would let auto-settle take it. The auto-settle opt-out and an unsettle's "active" override are
 * exceptions: they hold off only automatic settling, not a person's explicit Captain settle
 * (register D14).
 */
const seatFollowsCaptainSettle = (shell: OrchestrationV2ThreadShell, nowMs: number) =>
  isAutoSettlementCandidate(
    {
      ...shell,
      autoSettleDisabledAt: null,
      settledOverride: shell.settledOverride === "active" ? null : shell.settledOverride,
    },
    nowMs,
  );

/**
 * Settles or unsettles one seat with its Captain, unless it is already there, archived, or has no
 * live thread. Settle skips a seat upstream's auto-settle sweep would leave alone; unsettle only reaches
 * a settled seat, so one that never settled keeps upstream's automatic settlement. Whether it moved.
 */
export const moveSeat = Effect.fn("j5.a2a.crewSeatActs.moveSeat")(function* (
  seat: CrewSeatRef,
  to: "settle" | "unsettle",
  commandId: CommandId,
) {
  const threads = yield* ThreadManagementService;
  const shell = yield* threads.getThreadShell(seat.threadId);
  if (shell === null || shell.archivedAt !== null) return false;
  const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
  if (
    to === "settle" ? !seatFollowsCaptainSettle(shell, nowMs) : shell.settledOverride !== "settled"
  )
    return false;
  // Upstream's sweep reads this outside `isAutoSettlementCandidate`: a program still running in
  // the seat's Terminal panel keeps its thread open.
  if (to === "settle") {
    const terminals = yield* TerminalManager.TerminalManager;
    if (yield* terminals.hasActiveSubprocess({ threadId: seat.threadId })) return false;
  }
  yield* threads.dispatch(
    to === "settle"
      ? { type: "thread.settle", commandId, threadId: seat.threadId }
      : { type: "thread.unsettle", commandId, threadId: seat.threadId, reason: "user" },
  );
  return true;
});

/** Brings back one archived seat thread (the lifecycle reactor restores its agent). Whether it did. */
export const restoreSeat = Effect.fn("j5.a2a.crewSeatActs.restoreSeat")(function* (
  seat: CrewSeatRef,
  commandId: CommandId,
) {
  const threads = yield* ThreadManagementService;
  const projection = yield* getThreadRecordsIfPresent(threads, seat.threadId, []);
  if (projection === null || projection.thread.archivedAt === null) return false;
  yield* threads.dispatch({ type: "thread.unarchive", commandId, threadId: seat.threadId });
  return true;
});

/**
 * Archives one seat as its Crew's archive does: its live provider sessions are noted first (the
 * archive removes the binding that names them), then the single-agent archive runs with the
 * confirmation the unit already holds. The sessions are closed, and the seat's worktrees cleaned up,
 * after the archive commits.
 */
export const archiveSeat = Effect.fn("j5.a2a.crewSeatActs.archiveSeat")(function* (
  seat: CrewSeatRef & { readonly participantId: ParticipantId },
  input: {
    readonly projectId: LedgerProjectId;
    /** Who archives: the Captain, or on its behalf; a person's archive runs as the Captain's. */
    readonly callerParticipantId: ParticipantId;
    readonly providerSessionId: string;
    readonly clientRequestKey: string;
    readonly archivedAt: string;
    readonly interruptCommandId: CommandId;
    readonly archiveCommandId: CommandId;
  },
) {
  const sessions = yield* (yield* CrewWorktrees).liveSessions([
    { seatName: seat.seatName, threadId: seat.threadId },
  ]);
  const result = yield* (yield* ArchiveAgentService).archive({
    providerSessionId: input.providerSessionId,
    callerParticipantId: input.callerParticipantId,
    target: {
      projectId: input.projectId,
      participantId: seat.participantId,
      threadId: seat.threadId,
    },
    clientRequestKey: input.clientRequestKey,
    confirmationSatisfied: true,
    archivedAt: input.archivedAt,
    interruptCommandId: input.interruptCommandId,
    archiveCommandId: input.archiveCommandId,
  });
  return { result, sessions };
});
