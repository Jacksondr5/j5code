import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AuthSessionId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrateDevDb } from "../../../scripts/migrate-dev-db.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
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

const hostSeat = (threadId: ThreadId, server: string) => ({
  threadId,
  participantId: participantIdForThread(threadId),
  crewInstanceId: `crew:${server}`,
  crewDisplayName: "Release",
  seatName: "sitter",
  captainEnvironmentId: EnvironmentId.make(server),
  captainParticipantId: participantIdForThread(ThreadId.make(`thread:captain-${server}`)),
  captainThreadId: ThreadId.make(`thread:captain-${server}`),
  roster: [],
  createdAt: "2026-11-28T12:00:00.000Z",
});

/** A link's session, kept here after it ends as a revoked one is, and the server that holds it. */
const claimLink = Effect.fn("test.j5.claimLink")(function* (sessionId: string, server: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
    VALUES (${sessionId}, 'one-time-token', '[]', 'bearer-access-token', '2026-11-28', '2026-12-20')
  `;
  yield* sql`
    INSERT INTO j5_link_session (session_id, environment_id, claimed_at)
    VALUES (${sessionId}, ${server}, '2026-11-28T12:00:00.000Z')
  `;
});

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
      yield* runMigrations();
      yield* runJ5A2AMigrations();
      const crews = yield* AgentCrewInstanceService;
      const sql = yield* SqlClient.SqlClient;
      const { sweep } = yield* CrewHostSeatLinkEnd;
      assert.isNull(yield* sweep, "no seat here, nothing to watch");

      const seatOf = (server: string) => ThreadId.make(`thread:${server}`);
      for (const server of ["work", "laptop", "gone"]) {
        yield* crews.recordHostSeat(hostSeat(seatOf(server), server));
        yield* claimLink(`session:${server}`, server);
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
      yield* claimLink("session:work-again", "work");
      yield* sweep;
      assert.deepStrictEqual(archived, []);

      // Replaced while the sweep reads, just before it reads the sessions or just after.
      const replace = (from: string, to: string) =>
        Effect.gen(function* () {
          live.delete(from);
          live.add(to);
          yield* claimLink(to, "work");
          yield* sql`DELETE FROM j5_link_session WHERE session_id = ${from}`;
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
      reading.before = replace("session:work-again", "session:work-newer");
      yield* sweep;
      assert.deepStrictEqual(archived, [], "replaced before the sessions were read");
      delete reading.before;
      reading.after = replace("session:work-newer", "session:work-newest");
      yield* sweep;
      assert.deepStrictEqual(archived, [], "replaced after the sessions were read");
      delete reading.after;

      // A claim whose session has no row here, as in a copy whose sessions were cleared, is no ending.
      yield* sql`DELETE FROM auth_sessions WHERE session_id = 'session:gone'`;
      live.delete("session:gone");
      yield* sweep;
      assert.deepStrictEqual(archived, [], "its sessions were cleared, not ended");
      yield* claimLink("session:gone-again", "gone");
      yield* sql`DELETE FROM j5_link_session WHERE session_id = 'session:gone'`;
      live.add("session:gone-again");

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
      live.delete("session:gone-again");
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
      yield* runMigrations();
      yield* runJ5A2AMigrations();
      const crews = yield* AgentCrewInstanceService;
      yield* TestClock.setTime(DateTime.toEpochMillis(runsOut) - 60_000);
      yield* Layer.build(daemonLayer.pipe(Layer.provide(watched)));
      assert.isNull(yield* Queue.take(swept), "nothing to watch yet");

      yield* claimLink("session:work", "work");
      yield* crews.recordHostSeat(hostSeat(seat, "work"));
      yield* Queue.offer(revisions, 1);
      assert.deepStrictEqual(yield* Queue.take(swept), runsOut);

      yield* TestClock.adjust("2 minutes");
      assert.equal(yield* Deferred.await(archived), seat);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped),
);

it.layer(NodeServices.layer)("a development copy", (it) => {
  it.effect("a server started on one leaves the seats it hosts, and their worktrees, alone", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const source = path.join(
        yield* fs.makeTempDirectoryScoped({ prefix: "j5-seat-source-" }),
        "statev2.sqlite",
      );
      const seat = ThreadId.make("thread:hosted");
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations();
        yield* runJ5A2AMigrations();
        yield* sql`INSERT INTO projection_projects
          (project_id, title, workspace_root, scripts_json, created_at, updated_at)
          VALUES ('project', 'Project', '/tmp/project', '[]', '2026-11-28', '2026-11-28')`;
        yield* sql`INSERT INTO orchestration_v2_projection_threads
          (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
          VALUES (${seat}, 'project', 'Seat', 'codex', 'full-access', 'default', '2026-11-28', '2026-11-28', '{}')`;
        yield* claimLink("session:work", "work");
        yield* (yield* AgentCrewInstanceService).recordHostSeat(hostSeat(seat, "work"));
      }).pipe(
        Effect.provide(
          crewLayer.pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename: source }))),
        ),
      );

      const copy = yield* runMigrateDevDb({
        baseDir: yield* fs.makeTempDirectoryScoped({ prefix: "j5-seat-copy-" }),
        source,
        projects: 5,
        threadsPerProject: 10,
      });

      const touched: Array<string> = [];
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        assert.deepStrictEqual(
          yield* sql`SELECT thread_id FROM orchestration_v2_projection_threads`,
          [{ thread_id: seat }],
          "the copy keeps the seat's thread, so a sweep could reach it",
        );
        yield* (yield* CrewHostSeatLinkEnd).sweep;
      }).pipe(
        Effect.provide(
          linkEndLayer.pipe(
            Layer.provideMerge(
              Layer.mergeAll(
                Layer.mock(SessionStore.SessionStore)({
                  cookieName: "test",
                  legacyCookieName: undefined,
                  // What the copy's own sessions say: migrate-dev-db clears them all.
                  listActive: () => Effect.succeed([]),
                }),
                Layer.mock(ThreadManagementService)({
                  getThreadRecords: () =>
                    Effect.succeed({ thread: { archivedAt: null }, runs: [] } as never),
                  dispatch: () =>
                    Effect.sync(() => {
                      touched.push("dispatched");
                      return { sequence: 1 } as never;
                    }),
                  stopDelegatedTasks: () => Effect.void,
                  getThreadShell: (threadId) => Effect.succeed(agentThreadShell(threadId, "idle")),
                }),
                Layer.mock(A2AArchiveFacts)({
                  readForThread: (threadId) =>
                    Effect.succeed({
                      state: "registered",
                      threadId,
                      projectId: LedgerProjectId.make("project"),
                      participantId: participantIdForThread(threadId),
                      retired: false,
                      archived: false,
                      openExchanges: [],
                      placementSubtree: { state: "none" },
                    }),
                }),
                Layer.mock(ArchiveAgentService)({
                  runsDelegatedTasks: () => Effect.succeed(false),
                  archive: () =>
                    Effect.sync(() => {
                      touched.push("archived");
                      return "archived" as const;
                    }),
                }),
                Layer.mock(CrewWorktrees)({
                  liveSessions: () => Effect.succeed([]),
                  closeSessions: () => Effect.void,
                  cleanup: () =>
                    Effect.sync(() => {
                      touched.push("worktree cleanup");
                      return [];
                    }),
                }),
              ),
            ),
            Layer.provideMerge(crewLayer),
            Layer.provideMerge(NodeSqliteClient.layer({ filename: copy.databasePath })),
          ),
        ),
      );
      assert.deepStrictEqual(touched, []);
    }),
  );
});
