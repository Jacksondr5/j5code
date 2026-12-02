import type { CommandId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { AgentCrewInstanceService, type CrewHostSeat } from "./AgentCrewInstanceService.ts";
import { ArchiveAgentService } from "./ArchiveAgentService.ts";
import { A2AArchiveFacts } from "./ArchiveFactsService.ts";
import { archiveSeat, stopSeat } from "./crewSeatActs.ts";
import { CrewWorktrees } from "./CrewWorktrees.ts";

/** `thread_not_found`: the seat's thread isn't here, so nothing was archived. */
export class CrewHostSeatArchiveError extends Schema.TaggedError<CrewHostSeatArchiveError>()(
  "CrewHostSeatArchiveError",
  { code: Schema.Literals(["thread_not_found", "orchestration_error"]), message: Schema.String },
) {}

const failedHere = (error: { readonly message: string }) =>
  new CrewHostSeatArchiveError({ code: "orchestration_error", message: error.message });

/**
 * Archives a seat here whose Captain is on another machine, under its Crew's lock, so no launch or
 * restore overlaps. `stopFirst` fails while the seat's delegated tasks still run. `forget` is for a
 * link that ended: the seat's record goes too.
 */
export const archiveHostSeat = Effect.fn("j5.a2a.archiveHostSeat")(function* (
  asked: CrewHostSeat,
  input: {
    readonly requestKey: string;
    readonly archivedAt: string;
    readonly interruptCommandId: CommandId;
    readonly archiveCommandId: CommandId;
    readonly stopFirst: boolean;
    readonly forget?: boolean;
  },
) {
  const crews = yield* AgentCrewInstanceService;
  const worktrees = yield* CrewWorktrees;
  const threads = yield* ThreadManagementService;
  const missing = new CrewHostSeatArchiveError({
    code: "thread_not_found",
    message: `Seat thread ${asked.threadId} is not here.`,
  });
  const forget = crews.forgetHostSeat(asked.threadId).pipe(Effect.mapError(failedHere));
  return yield* crews.serialize(
    asked.crewInstanceId,
    Effect.gen(function* () {
      const seat = yield* crews.readHostSeat(asked.threadId).pipe(Effect.mapError(failedHere));
      if (seat === null) return yield* missing;
      const home = yield* (yield* A2AArchiveFacts)
        .readForThread(seat.threadId)
        .pipe(Effect.mapError(failedHere));
      if (input.forget === true) {
        const shell = yield* threads
          .getThreadShell(seat.threadId)
          .pipe(Effect.mapError(failedHere));
        // Archived already, never made, or deleted here: only its record is left.
        if (seat.retiredAt !== null || shell === null || shell.deletedAt !== null) {
          yield* forget;
          return "already_archived" as const;
        }
      }
      if (home.state !== "registered") return yield* missing;
      if (input.stopFirst) {
        yield* stopSeat(seat, { commandId: input.interruptCommandId, byAgent: true }).pipe(
          Effect.mapError(failedHere),
        );
        if (yield* (yield* ArchiveAgentService).runsDelegatedTasks(seat.threadId))
          return yield* new CrewHostSeatArchiveError({
            code: "orchestration_error",
            message: "The seat's delegated tasks are still stopping; its archive is tried again.",
          });
      }
      const { result, sessions } = yield* archiveSeat(seat, {
        projectId: home.projectId,
        callerParticipantId: seat.captainParticipantId,
        providerSessionId: `crew-seat:${seat.captainEnvironmentId}`,
        clientRequestKey: input.requestKey,
        archivedAt: input.archivedAt,
        interruptCommandId: input.interruptCommandId,
        archiveCommandId: input.archiveCommandId,
      }).pipe(Effect.mapError(failedHere));
      yield* crews
        .setHostSeatRetired(seat.threadId, input.archivedAt)
        .pipe(Effect.mapError(failedHere));
      yield* worktrees.closeSessions(sessions);
      // Archived on its own, the seat has its own approval, kept under its thread, which also stands
      // in for its Captain's on the other machine.
      yield* worktrees.cleanup({
        seats: [{ seatName: seat.seatName, threadId: seat.threadId }],
        crew: {
          crewInstanceId: seat.threadId,
          archivedAt: input.archivedAt,
          crewName: seat.crewDisplayName,
          projectId: home.projectId,
          captainThreadId: seat.threadId,
        },
      });
      if (input.forget === true) yield* forget;
      return result;
    }),
  );
});
