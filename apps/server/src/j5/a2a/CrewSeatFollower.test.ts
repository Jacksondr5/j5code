import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  OrchestratorMcpFailure,
  type OrchestrationV2ThreadShell,
  type PeerLink,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import { AgentCrewInstanceService, layer as crewLayer } from "./AgentCrewInstanceService.ts";
import { CrewSeatFinishNotifier, type SeatRunFacts } from "./CrewSeatFinishNotifier.ts";
import { CrewSeatFollower, layer as followerLayer } from "./CrewSeatFollower.ts";
import { CREW_SEAT_WATCH_MAX_MS } from "./CrewSeatPeer.ts";
import { A2ALedger, layer as ledgerLayer } from "./LedgerService.ts";
import { runJ5A2AMigrations } from "./Migrations.ts";
import { ReadChanges } from "./ReadChanges.ts";
import { agentThreadShell } from "../test-support/threadShell.ts";
import { LedgerProjectId, ParticipantId } from "./contracts.ts";

const NOW = DateTime.makeUnsafe("2026-11-29T12:00:00.000Z");
const seatThread = ThreadId.make("thread:sitter");
const mac = EnvironmentId.make("environment:mac");
const projectId = LedgerProjectId.make("ledger:follow");

const macLink: PeerLink = {
  environmentId: mac,
  label: "Mac",
  urls: [],
  access: "full-access",
  linkedAt: NOW,
  expiresAt: DateTime.add(NOW, { days: 30 }),
  lastReachedAt: null,
  lastError: null,
};

const shell = (status: OrchestrationV2ThreadShell["status"]) =>
  agentThreadShell(seatThread, status);

it.effect(
  "keeps what the host shows of a seat, tells a failed run once, and marks a gone seat",
  () =>
    Effect.gen(function* () {
      const calls: Array<{ readonly action: string; readonly request: unknown }> = [];
      const told: Array<SeatRunFacts> = [];
      const answer = {
        next: Effect.void as Effect.Effect<unknown, OrchestratorMcpFailure>,
        roster: Effect.succeed({ updated: true }) as Effect.Effect<unknown, OrchestratorMcpFailure>,
        linked: true,
      };
      const database = NodeSqliteClient.layer({ filename: ":memory:" });
      const layer = followerLayer.pipe(
        Layer.provideMerge(crewLayer.pipe(Layer.provide(database))),
        Layer.provideMerge(ledgerLayer.pipe(Layer.provide(database))),
        Layer.provideMerge(database),
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.mock(PeerMcpClient.PeerMcpClient)({
              call: (input) => {
                const { action, request } = input.arguments as {
                  readonly action: string;
                  readonly request: unknown;
                };
                calls.push({ action, request });
                return (action === "watch" ? answer.next : answer.roster) as never;
              },
            }),
            Layer.mock(PeerLinks.PeerLinks)({
              get: () => Effect.sync(() => (answer.linked ? Option.some(macLink) : Option.none())),
            }),
            Layer.mock(ServerEnvironment.ServerEnvironment)({
              getEnvironmentId: Effect.succeed(EnvironmentId.make("environment:work")),
            }),
            Layer.mock(CrewSeatFinishNotifier)({
              reportFailedRun: (_instance, _seat, facts) =>
                Effect.sync(() => void told.push(facts)),
            }),
            Layer.mock(ThreadManagementService)({ getThreadShell: () => Effect.succeed(null) }),
            Layer.succeed(
              ReadChanges,
              ReadChanges.of({ notify: () => Effect.void, changes: Stream.empty }),
            ),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        yield* runJ5A2AMigrations();
        yield* (yield* A2ALedger).ensureProject({ projectId, createdAt: DateTime.formatIso(NOW) });
        const crews = yield* AgentCrewInstanceService;
        const follower = yield* CrewSeatFollower;
        const recorded = {
          id: "crew:follow",
          projectId,
          captainParticipantId: ParticipantId.make("agent:j5:a2a:thread:captain"),
          captainThreadId: ThreadId.make("thread:captain"),
          displayName: "Release",
          brief: "Ship the build.",
          createdAt: DateTime.formatIso(NOW),
          members: [
            {
              seatName: "sitter",
              agentId: null,
              participantId: ParticipantId.make("agent:j5:a2a:thread:sitter"),
              threadId: seatThread,
              reason: "Runs the build",
              host: { environmentId: mac, projectId: ProjectId.make("project:mac-app") },
            },
          ],
        };
        const crew = yield* crews.record(recorded);
        const member = () =>
          crews.read(crew.id).pipe(
            Effect.map((instance) => {
              const found = instance!.members[0]!;
              return { instance: instance!, member: { ...found, host: found.host! } };
            }),
          );
        // Before any read, as after a launch the host never answered, nothing is known of it.
        assert.isUndefined((yield* member()).member.hostFollow);
        const fresh = { seen: null, rosterOwed: true };
        const notFound = Effect.fail(
          new OrchestratorMcpFailure({ code: "thread_not_found", message: "Seat thread gone." }),
        );

        // Never shown yet, the seat may still be on its way there: absent is retried, not gone.
        answer.next = notFound;
        const unseen = yield* member();
        const early = yield* Effect.flip(
          follower.followOnce(unseen.instance, unseen.member, fresh),
        );
        assert.equal(early.code, "thread_not_found");
        assert.isUndefined((yield* member()).member.hostFollow);

        // A failed run there: kept, told once, and the roster sent on the first look.
        answer.next = Effect.succeed({
          state_key: "failed:run:1",
          shell: shell("failed"),
          not_started: false,
          runs_seen_through: 1,
          failed_runs: [
            {
              run_id: RunId.make("run:1"),
              ordinal: 1,
              failure: null,
              reply: "The iOS build failed: no signing identity.",
            },
          ],
        });
        calls.length = 0;
        const first = yield* member();
        assert.deepStrictEqual(yield* follower.followOnce(first.instance, first.member, fresh), {
          seen: "failed:run:1",
          rosterOwed: false,
        });
        const kept = (yield* member()).member.hostFollow!;
        assert.include(kept.shellJson!, '"status":"failed"');
        assert.isFalse(kept.notStarted);
        assert.isNotNull(kept.readAt);
        assert.deepStrictEqual(
          calls.map(({ action }) => action),
          ["watch", "roster"],
        );
        assert.lengthOf(told, 1);
        assert.equal(told[0]?.reply, "The iOS build failed: no signing identity.");

        // The next look asks past what it saw, and a run already told is not told again.
        calls.length = 0;
        const again = yield* member();
        const cursor = { seen: "failed:run:1", rosterOwed: false };
        yield* follower.followOnce(again.instance, again.member, cursor);
        assert.deepStrictEqual(calls, [
          {
            action: "watch",
            request: {
              thread_id: seatThread,
              crew_instance_id: crew.id,
              seen: "failed:run:1",
              runs_after: 1,
              timeout_ms: CREW_SEAT_WATCH_MAX_MS,
            },
          },
        ]);
        assert.lengthOf(told, 1);

        // A roster that didn't land stays owed for the next look.
        answer.roster = Effect.fail(
          new OrchestratorMcpFailure({ code: "orchestration_error", message: "Asleep." }),
        );
        const owed = yield* member();
        assert.deepStrictEqual(
          yield* follower.followOnce(owed.instance, owed.member, { ...cursor, rosterOwed: true }),
          { seen: "failed:run:1", rosterOwed: true },
        );

        // A call its link refused: retried while the link stands, gone once it was removed.
        const removed = yield* crews.record({
          ...recorded,
          id: "crew:removed",
          members: recorded.members.map((seat) => ({
            ...seat,
            participantId: ParticipantId.make("agent:j5:a2a:thread:removed"),
            threadId: ThreadId.make("thread:removed"),
          })),
        });
        const unlinked = removed.members[0]!;
        const look = follower.followOnce(removed, { ...unlinked, host: unlinked.host! }, fresh);
        answer.next = Effect.fail(
          new OrchestratorMcpFailure({ code: "invalid_request", message: "Not linked." }),
        );
        assert.equal((yield* Effect.flip(look)).code, "invalid_request");
        answer.linked = false;
        assert.equal(yield* look, "gone");
        const dropped = (yield* crews.read(removed.id))!.members[0]!.hostFollow!;
        assert.include(dropped.goneReason!, "Not linked.");
        answer.linked = true;

        // The seat is gone there once it was shown: its row stays, marked gone, following stops.
        answer.next = notFound;
        const last = yield* member();
        assert.equal(yield* follower.followOnce(last.instance, last.member, cursor), "gone");
        const gone = (yield* member()).member.hostFollow!;
        assert.isNotNull(gone.goneAt);
        assert.include(gone.goneReason!, "Seat thread gone.");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
);
