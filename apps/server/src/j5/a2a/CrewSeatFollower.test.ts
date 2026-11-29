import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  OrchestratorMcpFailure,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import { AgentCrewInstanceService, layer as crewLayer } from "./AgentCrewInstanceService.ts";
import { CrewSeatFinishNotifier, type SeatRunFacts } from "./CrewSeatFinishNotifier.ts";
import { CrewSeatFollower, layer as followerLayer } from "./CrewSeatFollower.ts";
import { A2ALedger, layer as ledgerLayer } from "./LedgerService.ts";
import { runJ5A2AMigrations } from "./Migrations.ts";
import { ReadChanges } from "./ReadChanges.ts";
import { LedgerProjectId, ParticipantId } from "./contracts.ts";

const NOW = DateTime.makeUnsafe("2026-11-29T12:00:00.000Z");
const seatThread = ThreadId.make("thread:sitter");
const mac = EnvironmentId.make("environment:mac");
const projectId = LedgerProjectId.make("ledger:follow");

/** The seat's thread as the Mac shows it. */
const shell = (status: OrchestrationV2ThreadShell["status"]): OrchestrationV2ThreadShell => ({
  id: seatThread,
  projectId: ProjectId.make("project:mac-app"),
  title: "sitter",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-luna" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { rootThreadId: seatThread, parentThreadId: null, relationshipToParent: null },
  forkedFrom: null,
  createdBy: "agent",
  creationSource: "mcp",
  activeRunId: null,
  latestRunId: RunId.make("run:1"),
  status,
  pendingRuntimeRequest: null,
  latestVisibleMessage: null,
  latestUserMessageAt: null,
  hasActionableProposedPlan: false,
  itemCount: 0,
  visibleItemCount: 0,
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
});

it.effect(
  "keeps what the host shows of a seat, tells a failed run once, and marks a gone seat",
  () =>
    Effect.gen(function* () {
      const calls: Array<{ readonly action: string; readonly request: unknown }> = [];
      const told: Array<SeatRunFacts> = [];
      const answer = { next: Effect.void as Effect.Effect<unknown, OrchestratorMcpFailure> };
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
                return (
                  action === "watch" ? answer.next : Effect.succeed({ updated: true })
                ) as never;
              },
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
        const crew = yield* crews.record({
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
        });
        const member = () =>
          crews.read(crew.id).pipe(
            Effect.map((instance) => {
              const found = instance!.members[0]!;
              return { instance: instance!, member: { ...found, host: found.host! } };
            }),
          );
        // Before any read, as after a launch the host never answered, nothing is known of it.
        assert.isUndefined((yield* member()).member.hostFollow);

        // A failed run there: kept, told once, and the roster sent on the first look.
        answer.next = Effect.succeed({
          sequence: 7,
          shell: shell("failed"),
          not_started: false,
          failed_run: {
            run_id: RunId.make("run:1"),
            failure: null,
            reply: "The iOS build failed: no signing identity.",
          },
        });
        const first = yield* member();
        assert.deepStrictEqual(yield* follower.followOnce(first.instance, first.member, null), {
          sequence: 7,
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
        const again = yield* member();
        yield* follower.followOnce(again.instance, again.member, 7);
        assert.lengthOf(told, 1, "a run already told is not told again");

        // The seat is gone there: its row stays, marked gone, and following stops.
        answer.next = Effect.fail(
          new OrchestratorMcpFailure({ code: "thread_not_found", message: "Seat thread gone." }),
        );
        const last = yield* member();
        assert.equal(yield* follower.followOnce(last.instance, last.member, 7), "gone");
        const gone = (yield* member()).member.hostFollow!;
        assert.isNotNull(gone.goneAt);
        assert.include(gone.goneReason!, "Seat thread gone.");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
);
