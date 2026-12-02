import type { CommandId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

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
 * Archives a seat here whose Captain is on another machine, as its Crew's archive does, then closes
 * its sessions and cleans up the worktrees this machine recorded for it. `stopFirst` stops it and
 * its delegated tasks, and fails while those still run. Under the Crew's lock here, so a restore
 * runs after it, cleanup included.
 */
export const archiveHostSeat = Effect.fn("j5.a2a.archiveHostSeat")(function* (
  seat: CrewHostSeat,
  input: {
    readonly requestKey: string;
    readonly archivedAt: string;
    readonly interruptCommandId: CommandId;
    readonly archiveCommandId: CommandId;
    readonly stopFirst: boolean;
  },
) {
  const crews = yield* AgentCrewInstanceService;
  const worktrees = yield* CrewWorktrees;
  return yield* crews.serialize(
    seat.crewInstanceId,
    Effect.gen(function* () {
      const home = yield* (yield* A2AArchiveFacts)
        .readForThread(seat.threadId)
        .pipe(Effect.mapError(failedHere));
      if (home.state !== "registered")
        return yield* new CrewHostSeatArchiveError({
          code: "thread_not_found",
          message: `Seat thread ${seat.threadId} is not here.`,
        });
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
      return result;
    }),
  );
});
