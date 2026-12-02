import { assert, it } from "@effect/vitest";
import { AuthSessionId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import * as SessionStore from "../../auth/SessionStore.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { AgentCrewInstanceService, layer as crewLayer } from "./AgentCrewInstanceService.ts";
import { ArchiveAgentService } from "./ArchiveAgentService.ts";
import { A2AArchiveFacts } from "./ArchiveFactsService.ts";
import { CrewHostSeatLinkEnd, daemonLayer, layer as linkEndLayer } from "./CrewHostSeatLinkEnd.ts";
import { CrewWorktrees } from "./CrewWorktrees.ts";
import { participantIdForThread } from "./HomeRegistrar.ts";
import { runJ5A2AMigrations } from "./Migrations.ts";
import { ReadChanges } from "./ReadChanges.ts";
import { LedgerProjectId } from "./contracts.ts";
import { agentThreadShell } from "../test-support/threadShell.ts";

const runsOut = DateTime.makeUnsafe("2026-12-20T12:00:00.000Z");

it.effect("archives a seat here once its Captain's server holds no live link, and only then", () =>
  Effect.gen(function* () {
    const live = new Set<string>();
    const expired = new Set<string>();
    const deleted = new Set<ThreadId>();
    const reading: { before?: Effect.Effect<void>; after?: Effect.Effect<void> } = {};
    const archived: Array<ThreadId> = [];
    const stopped: Array<ThreadId> = [];
    const delegating = new Set<ThreadId>();
    const database = NodeSqliteClient.layer({ filename: ":memory:" });
    const layer = linkEndLayer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          crewLayer.pipe(Layer.provide(database)),
          Layer.mock(SessionStore.SessionStore)({
            cookieName: "test",
            legacyCookieName: undefined,
            listActive: () =>
              Effect.gen(function* () {
                yield* reading.before ?? Effect.void;
                const active = [...live].map(
                  (sessionId) =>
                    ({
                      sessionId: AuthSessionId.make(sessionId),
                      expiresAt: expired.has(sessionId) ? DateTime.makeUnsafe(0) : runsOut,
                    }) as never,
                );
                yield* reading.after ?? Effect.void;
                return active;
              }),
          }),
          Layer.mock(ThreadManagementService)({
            getThreadRecords: () =>
              Effect.succeed({ thread: { archivedAt: null }, runs: [] } as never),
            dispatch: (command) =>
              Effect.sync(() => {
                if (command.type === "thread.stop") stopped.push(command.threadId);
                return { sequence: 1 } as never;
              }),
            stopDelegatedTasks: () => Effect.void,
            getThreadShell: (threadId) =>
              Effect.succeed(deleted.has(threadId) ? null : agentThreadShell(threadId, "idle")),
          }),
          Layer.mock(A2AArchiveFacts)({
            readForThread: (threadId) =>
              Effect.succeed({
                state: "registered",
                threadId,
                projectId: LedgerProjectId.make("ledger:mac"),
                participantId: participantIdForThread(threadId),
                retired: false,
                archived: false,
                openExchanges: [],
                placementSubtree: { state: "none" },
              }),
          }),
          Layer.mock(ArchiveAgentService)({
            runsDelegatedTasks: (threadId) => Effect.sync(() => delegating.has(threadId)),
            archive: (input) =>
              Effect.sync(() => {
                archived.push(input.target.threadId);
                return "archived" as const;
              }),
          }),
          Layer.mock(CrewWorktrees)({
            liveSessions: () => Effect.succeed([]),
            closeSessions: () => Effect.void,
            cleanup: () => Effect.succeed([]),
          }),
        ),
      ),
      Layer.provideMerge(database),
    );
    yield* Effect.gen(function* () {
      yield* runJ5A2AMigrations();
      const crews = yield* AgentCrewInstanceService;
      const sql = yield* SqlClient.SqlClient;
      const { sweep } = yield* CrewHostSeatLinkEnd;
      assert.isNull(yield* sweep, "no seat here, nothing to watch");

      const seatOf = (server: string) => ThreadId.make(`thread:${server}`);
      for (const server of ["work", "laptop", "gone"]) {
        yield* crews.recordHostSeat({
          threadId: seatOf(server),
          participantId: participantIdForThread(seatOf(server)),
          crewInstanceId: `crew:${server}`,
          crewDisplayName: "Release",
          seatName: "sitter",
          captainEnvironmentId: EnvironmentId.make(server),
          captainParticipantId: participantIdForThread(ThreadId.make(`thread:captain-${server}`)),
          captainThreadId: ThreadId.make(`thread:captain-${server}`),
          roster: [],
          createdAt: "2026-11-28T12:00:00.000Z",
        });
        yield* sql`
          INSERT INTO j5_link_session (session_id, environment_id, claimed_at)
          VALUES (${`session:${server}`}, ${server}, '2026-11-28T12:00:00.000Z')
        `;
        live.add(`session:${server}`);
      }
      assert.deepStrictEqual(
        yield* sweep,
        runsOut,
        "both links live: it looks again when one ends",
      );
      assert.deepStrictEqual(archived, []);

      // A link that replaced another: the old session is gone, the new one holds.
      live.delete("session:work");
      live.add("session:work-again");
      yield* sql`
        INSERT INTO j5_link_session (session_id, environment_id, claimed_at)
        VALUES ('session:work-again', 'work', '2026-11-29T12:00:00.000Z')
      `;
      yield* sweep;
      assert.deepStrictEqual(archived, []);

      // Replaced while the sweep reads, just before it reads the sessions or just after.
      const replace = (from: string, to: string) =>
        Effect.gen(function* () {
          live.delete(from);
          live.add(to);
          yield* sql`
            INSERT INTO j5_link_session (session_id, environment_id, claimed_at)
            VALUES (${to}, 'work', '2026-11-30T12:00:00.000Z')
          `;
          yield* sql`DELETE FROM j5_link_session WHERE session_id = ${from}`;
        }).pipe(Effect.orDie);
      reading.before = replace("session:work-again", "session:work-newer");
      yield* sweep;
      assert.deepStrictEqual(archived, [], "replaced before the sessions were read");
      delete reading.before;
      reading.after = replace("session:work-newer", "session:work-newest");
      yield* sweep;
      assert.deepStrictEqual(archived, [], "replaced after the sessions were read");
      delete reading.after;

      // Removed or run out: stopped first, and tried again while its delegated tasks still stop.
      // A socket still open on an expired session does not keep it.
      expired.add("session:work-newest");
      delegating.add(seatOf("work"));
      assert.equal((yield* Effect.flip(sweep)).message.includes("still stopping"), true);
      assert.deepStrictEqual([stopped, archived], [[seatOf("work")], []]);
      delegating.clear();
      assert.deepStrictEqual(yield* sweep, runsOut, "the other links are still live");
      assert.deepStrictEqual(archived, [seatOf("work")]);
      assert.isNull(yield* crews.readHostSeat(seatOf("work")), "nobody has a hold on it any more");
      assert.isNull((yield* crews.readHostSeat(seatOf("laptop")))!.retiredAt);

      // One its Crew archived before, and one whose thread was deleted here: only forgotten.
      yield* crews.setHostSeatRetired(seatOf("laptop"), "2026-12-01T12:00:00.000Z");
      deleted.add(seatOf("gone"));
      live.delete("session:laptop");
      live.delete("session:gone");
      assert.isNull(yield* sweep);
      assert.deepStrictEqual(archived, [seatOf("work")]);
      assert.isNull(yield* crews.readHostSeat(seatOf("laptop")));
      assert.isNull(yield* crews.readHostSeat(seatOf("gone")));

      // Linked again: nothing here comes back or is archived twice.
      live.add("session:work-again");
      yield* sweep;
      assert.deepStrictEqual(archived, [seatOf("work")]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("a seat added after the watch began is archived when its link runs out", () =>
  Effect.gen(function* () {
    const revisions = yield* Queue.unbounded<number>();
    const swept = yield* Queue.unbounded<DateTime.Utc | null>();
    const archived = yield* Deferred.make<ThreadId>();
    const database = NodeSqliteClient.layer({ filename: ":memory:" });
    const seat = ThreadId.make("thread:late");
    const services = Layer.mergeAll(
      Layer.mock(SessionStore.SessionStore)({
        cookieName: "test",
        legacyCookieName: undefined,
        // A link that runs out ends silently: no session change is sent.
        streamChanges: Stream.never,
        listActive: () =>
          DateTime.now.pipe(
            Effect.map((now) =>
              DateTime.isLessThan(now, runsOut)
                ? [{ sessionId: AuthSessionId.make("session:work"), expiresAt: runsOut } as never]
                : [],
            ),
          ),
      }),
      Layer.mock(ThreadManagementService)({
        getThreadRecords: () => Effect.succeed({ thread: { archivedAt: null }, runs: [] } as never),
        dispatch: () => Effect.succeed({ sequence: 1 } as never),
        stopDelegatedTasks: () => Effect.void,
        getThreadShell: (threadId) => Effect.succeed(agentThreadShell(threadId, "idle")),
      }),
      Layer.mock(A2AArchiveFacts)({
        readForThread: (threadId) =>
          Effect.succeed({
            state: "registered",
            threadId,
            projectId: LedgerProjectId.make("ledger:mac"),
            participantId: participantIdForThread(threadId),
            retired: false,
            archived: false,
            openExchanges: [],
            placementSubtree: { state: "none" },
          }),
      }),
      Layer.mock(ArchiveAgentService)({
        runsDelegatedTasks: () => Effect.succeed(false),
        archive: (input) =>
          Deferred.succeed(archived, input.target.threadId).pipe(Effect.as("archived" as const)),
      }),
      Layer.mock(CrewWorktrees)({
        liveSessions: () => Effect.succeed([]),
        closeSessions: () => Effect.void,
        cleanup: () => Effect.succeed([]),
      }),
      Layer.succeed(
        ReadChanges,
        ReadChanges.of({
          notify: () => Effect.void,
          changes: Stream.fromQueue(revisions).pipe(Stream.map((crew) => ({ crew }) as never)),
        }),
      ),
    );
    const watched = Layer.effect(
      CrewHostSeatLinkEnd,
      CrewHostSeatLinkEnd.pipe(
        Effect.map(({ sweep }) =>
          CrewHostSeatLinkEnd.of({
            sweep: sweep.pipe(Effect.tap((next) => Queue.offer(swept, next))),
          }),
        ),
      ),
    ).pipe(Layer.provide(linkEndLayer));
    const layer = Layer.mergeAll(crewLayer, services).pipe(Layer.provideMerge(database));
    yield* Effect.gen(function* () {
      yield* runJ5A2AMigrations();
      const sql = yield* SqlClient.SqlClient;
      const crews = yield* AgentCrewInstanceService;
      yield* TestClock.setTime(DateTime.toEpochMillis(runsOut) - 60_000);
      yield* Layer.build(daemonLayer.pipe(Layer.provide(watched)));
      assert.isNull(yield* Queue.take(swept), "nothing to watch yet");

      yield* sql`
        INSERT INTO j5_link_session (session_id, environment_id, claimed_at)
        VALUES ('session:work', 'work', '2026-11-28T12:00:00.000Z')
      `;
      yield* crews.recordHostSeat({
        threadId: seat,
        participantId: participantIdForThread(seat),
        crewInstanceId: "crew:work",
        crewDisplayName: "Release",
        seatName: "sitter",
        captainEnvironmentId: EnvironmentId.make("work"),
        captainParticipantId: participantIdForThread(ThreadId.make("thread:captain")),
        captainThreadId: ThreadId.make("thread:captain"),
        roster: [],
        createdAt: "2026-11-28T12:00:00.000Z",
      });
      yield* Queue.offer(revisions, 1);
      assert.deepStrictEqual(yield* Queue.take(swept), runsOut);

      yield* TestClock.adjust("2 minutes");
      assert.equal(yield* Deferred.await(archived), seat);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped),
);
