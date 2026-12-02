import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import * as SessionStore from "../../auth/SessionStore.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../../serverActivation.ts";
import { AgentCrewInstanceService } from "./AgentCrewInstanceService.ts";
import { ArchiveAgentService } from "./ArchiveAgentService.ts";
import { A2AArchiveFacts } from "./ArchiveFactsService.ts";
import { archiveHostSeat, type CrewHostSeatArchiveError } from "./crewHostSeatArchive.ts";
import { CrewWorktrees } from "./CrewWorktrees.ts";
import { ReadChanges } from "./ReadChanges.ts";
import { lifecycleCommandId } from "./spawnIds.ts";

const LINK_END_SESSION = "j5-crew-seat-link-end";
/** A seat whose delegated tasks are still stopping, or a store that failed, is tried again. */
const RETRY = Schedule.exponential(Duration.seconds(2)).pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.minutes(5))),
  ),
);

/**
 * Archives the Crew seats here whose Captain's server no longer holds a live link to this one, by
 * its removal or its actions running out (Crews AC36). Each stays restorable here.
 */
export class CrewHostSeatLinkEnd extends Context.Service<
  CrewHostSeatLinkEnd,
  {
    /** Archives every seat whose link has ended; when the next held link runs out, if one does. */
    readonly sweep: Effect.Effect<
      DateTime.Utc | null,
      SqlError | SessionStore.SessionCredentialInternalError | CrewHostSeatArchiveError
    >;
  }
>()("t3/j5/a2a/CrewHostSeatLinkEnd") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const crews = yield* AgentCrewInstanceService;
  const sessions = yield* SessionStore.SessionStore;
  const services = yield* Effect.context<
    | AgentCrewInstanceService
    | ArchiveAgentService
    | A2AArchiveFacts
    | CrewWorktrees
    | ThreadManagementService
  >();

  const sweep = Effect.fn("j5.a2a.crewHostSeatLinkEnd.sweep")(function* () {
    const seats = yield* crews.listHostSeats();
    if (seats.length === 0) return null;
    // Claims on both sides of the sessions: a link that replaces another is claimed before the old
    // one is revoked, so the session that held it when they were read is in one of the two.
    const readClaims = sql<{ readonly session_id: string; readonly environment_id: string }>`
      SELECT session_id, environment_id FROM j5_link_session
    `;
    const before = yield* readClaims;
    const now = yield* DateTime.now;
    // An expired session can still have a socket open, and is not a live link.
    const live = new Map(
      (yield* sessions.listActive())
        .map((session) => [session.sessionId as string, DateTime.toUtc(session.expiresAt)] as const)
        .filter(([, expiresAt]) => DateTime.isGreaterThan(expiresAt, now)),
    );
    const expiries = new Map<string, DateTime.Utc>();
    for (const claim of [...before, ...(yield* readClaims)]) {
      const expiresAt = live.get(claim.session_id);
      const held = expiries.get(claim.environment_id);
      if (
        expiresAt !== undefined &&
        (held === undefined || DateTime.isGreaterThan(expiresAt, held))
      )
        expiries.set(claim.environment_id, expiresAt);
    }
    // An ended session keeps its row, so a claim without one says nothing about its link: it is a
    // copied database whose sessions were cleared, where an archive would remove a real worktree.
    const unknown = new Set(
      (yield* sql<{ readonly environment_id: string }>`
        SELECT environment_id FROM j5_link_session
        WHERE session_id NOT IN (SELECT session_id FROM auth_sessions)
      `).map((claim) => claim.environment_id),
    );
    let next: DateTime.Utc | null = null;
    let failed: CrewHostSeatArchiveError | null = null;
    for (const seat of seats) {
      const expiresAt = expiries.get(seat.captainEnvironmentId);
      if (expiresAt !== undefined) {
        if (next === null || DateTime.isLessThan(expiresAt, next)) next = expiresAt;
        continue;
      }
      if (unknown.has(seat.captainEnvironmentId)) continue;
      const requestKey = `link-end:${seat.threadId}:${seat.createdAt}`;
      const commandId = (operation: string) =>
        lifecycleCommandId({ providerSessionId: LINK_END_SESSION, requestKey, operation });
      const outcome = yield* archiveHostSeat(seat, {
        requestKey,
        archivedAt: DateTime.formatIso(yield* DateTime.now),
        interruptCommandId: commandId("link-end-stop"),
        archiveCommandId: commandId("link-end-archive"),
        stopFirst: true,
        forget: true,
      }).pipe(Effect.provideContext(services), Effect.result);
      // One seat's failure leaves the others to be archived; the sweep then runs again.
      if (outcome._tag === "Failure" && outcome.failure.code === "orchestration_error")
        failed = outcome.failure;
    }
    if (failed !== null) return yield* failed;
    return next;
  });

  return CrewHostSeatLinkEnd.of({ sweep: sweep() });
});

export const layer = Layer.effect(CrewHostSeatLinkEnd, make);

/** Sweeps at boot, when a Crew or a seat here changes, when a session ends, and when a link runs out. */
export const daemonLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { sweep } = yield* CrewHostSeatLinkEnd;
    const sessions = yield* SessionStore.SessionStore;
    const changes = yield* ReadChanges;
    const again = yield* Queue.sliding<void>(1);
    yield* forkParked(
      sessions.streamChanges.pipe(
        Stream.filter((change) => change.type === "clientRemoved"),
        Stream.runForEach(() => Queue.offer(again, undefined)),
      ),
    );
    yield* forkParked(
      changes.changes.pipe(
        Stream.map((revisions) => revisions.crew),
        Stream.changes,
        Stream.runForEach(() => Queue.offer(again, undefined)),
      ),
    );
    const untilRunsOut = Effect.fnUntraced(function* (next: DateTime.Utc | null) {
      if (next === null) return yield* Effect.never;
      const left = DateTime.toEpochMillis(next) - DateTime.toEpochMillis(yield* DateTime.now);
      // At least a second, so a session read at its own deadline never spins.
      yield* Effect.sleep(Duration.millis(Math.max(1_000, left)));
    });
    yield* forkParked(
      sweep.pipe(
        Effect.tapError((error) =>
          Effect.logWarning("J5 could not archive a Crew seat whose link ended; trying again", {
            detail: error.message,
          }),
        ),
        Effect.retry(RETRY),
        Effect.flatMap((next) => Effect.race(Queue.take(again), untilRunsOut(next))),
        Effect.forever,
      ),
    );
  }),
);
