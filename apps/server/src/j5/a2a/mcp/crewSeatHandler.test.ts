import { assert, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import {
  McpInvocationContext,
  type McpInvocationScope,
} from "../../../mcp/McpInvocationContext.ts";
import { AgentCrewInstanceService, layer as crewLayer } from "../AgentCrewInstanceService.ts";
import { participantIdForThread } from "../HomeRegistrar.ts";
import { LinkSessionService } from "../LinkSessionService.ts";
import { runJ5A2AMigrations } from "../Migrations.ts";
import { LedgerProjectId } from "../contracts.ts";
import { findPeerRoute } from "../peerCounterparty.ts";
import { CrewLaunchSeatUnavailableError } from "../CrewLaunchService.ts";
import { crewSeatActions, launchRefusal } from "./crewSeatHandler.ts";

const database = NodeSqliteClient.layer({ filename: ":memory:" });
const seatThread = ThreadId.make("thread:hosted");
const work = EnvironmentId.make("environment:work");
const builder = participantIdForThread(ThreadId.make("thread:builder"));
const outsider = participantIdForThread(ThreadId.make("thread:outsider"));
const farProject = LedgerProjectId.make("ledger:far");
// Each link's session, by the server it claimed to be held by; one never said.
const holders = new Map<string, string>([
  ["work-session", work],
  ["laptop-session", "environment:laptop"],
]);
const layer = Layer.mergeAll(
  database,
  crewLayer.pipe(Layer.provide(database)),
  Layer.mock(LinkSessionService)({
    holderOf: (sessionId) => Effect.succeed(holders.get(sessionId) ?? null),
  }),
);
const scope = (client: McpInvocationScope["client"]): McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:mac"),
  capabilities: new Set(["orchestration"] as const),
  issuedAt: 1,
  requestNamespace: "client:any",
  thread: undefined,
  client,
});
const linked = (sessionId: string) =>
  scope({ sessionId, label: "Linked", access: "full-access", linked: true });
const roster = (by: McpInvocationScope, crewInstanceId = "crew:far") =>
  crewSeatActions
    .roster({
      thread_id: seatThread,
      crew_instance_id: crewInstanceId,
      roster: [{ seat: "sitter", participantId: "p", agentDisplayName: "custom", reason: null }],
      routes: [],
    })
    .pipe(Effect.provideService(McpInvocationContext, by), Effect.flip);

it.effect("a seat here answers only to the server its Captain's link session names", () =>
  Effect.gen(function* () {
    yield* runJ5A2AMigrations();
    yield* (yield* AgentCrewInstanceService).recordHostSeat({
      threadId: seatThread,
      participantId: participantIdForThread(seatThread),
      crewInstanceId: "crew:far",
      crewDisplayName: "Release",
      seatName: "sitter",
      captainEnvironmentId: work,
      captainParticipantId: participantIdForThread(ThreadId.make("thread:far-captain")),
      captainThreadId: ThreadId.make("thread:far-captain"),
      roster: [],
      createdAt: "2026-11-28T12:00:00.000Z",
    });
    // Not a link, a link that never said who holds it, another server, another Crew: refused.
    const notLinked = yield* roster(
      scope({ sessionId: "s", label: "Agent", access: "full-access" }),
    );
    assert.equal(notLinked.code, "capability_denied");
    assert.include((yield* roster(linked("unclaimed-session"))).message, "never said which server");
    // A header naming the Captain's server changes nothing: the session's own claim decides.
    const otherServer = yield* roster(
      scope({
        sessionId: "laptop-session",
        label: "Laptop",
        access: "full-access",
        linked: true,
        senderThread: { environmentId: work, threadId: ThreadId.make("thread:x"), title: "x" },
      }),
    );
    assert.equal(otherServer.code, "thread_not_found");
    assert.equal((yield* roster(linked("work-session"), "crew:other")).code, "thread_not_found");
    assert.deepStrictEqual(
      (yield* (yield* AgentCrewInstanceService).readHostSeat(seatThread))?.roster,
      [],
    );

    const updated = yield* crewSeatActions
      .roster({
        thread_id: seatThread,
        crew_instance_id: "crew:far",
        roster: [
          { seat: "sitter", participantId: "p", agentDisplayName: "custom", reason: null },
          { seat: "builder", participantId: builder, agentDisplayName: "Builder", reason: null },
        ],
        routes: [
          { participant_id: builder, environment_id: work, project_id: farProject },
          // Not on the roster: its route here is not this seat's to move.
          { participant_id: outsider, environment_id: work, project_id: farProject },
        ],
      })
      .pipe(Effect.provideService(McpInvocationContext, linked("work-session")));
    assert.deepStrictEqual(updated, { updated: true });
    assert.lengthOf((yield* (yield* AgentCrewInstanceService).readHostSeat(seatThread))!.roster, 2);
    // Its crewmate on the Captain's server is reachable from here at once; nobody else moves.
    const sql = yield* SqlClient.SqlClient;
    assert.equal((yield* findPeerRoute(sql, builder))?.environmentId, work);
    assert.isNull(yield* findPeerRoute(sql, outsider));
  }).pipe(Effect.provide(layer)),
);

it("tells the Captain's server only why a seat here was refused, once", () => {
  const detail =
    "It would run with full-access, broader than the link from the Captain's machine allows here (approval-required).";
  const refused = new CrewLaunchSeatUnavailableError({
    seatName: "sitter",
    agentId: "builder",
    detail,
  });
  assert.deepStrictEqual(
    { code: launchRefusal(refused).code, message: launchRefusal(refused).message },
    { code: "CrewLaunchSeatUnavailableError", message: detail },
  );
  // A persona blocked here is unblocked here.
  const blocked = new CrewLaunchSeatUnavailableError({
    seatName: "sitter",
    agentId: "builder",
    detail: "Persona builder is turned off.",
    blockCode: "persona_disabled",
  });
  assert.equal(
    launchRefusal(blocked).message,
    "Persona builder is turned off. It is blocked on that machine: have it unblocked there, or run the work on your own machine.",
  );
});
