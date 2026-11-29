import { EnvironmentId, type ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { runtimeModeRank } from "../../../mcp/delegatedTaskModes.ts";
import { clientModeCeiling, McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import { ProjectService } from "../../../project/ProjectService.ts";
import {
  personaBlockedThereNextStep,
  receivedPersonaDefinition,
} from "../../agents/agentPersonaPick.ts";
import { AgentCrewInstanceService, type CrewRosterEntry } from "../AgentCrewInstanceService.ts";
import { CrewLaunchService } from "../CrewLaunchService.ts";
import {
  CrewSeatLaunchRequest,
  type CrewSeatLaunchResult,
  CrewSeatRosterRequest,
  type CrewSeatAction,
  type CrewSeatRoute,
  CREW_SEAT_WATCH_MAX_MS,
  CrewSeatWatchRequest,
  CrewSeatWatchResult,
} from "../CrewSeatPeer.ts";
import { seatRunFacts } from "../CrewSeatFinishNotifier.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { LinkSessionService } from "../LinkSessionService.ts";
import { PeerDirectory } from "../PeerDirectory.ts";
import { recordPeerRoute } from "../peerCounterparty.ts";
import { j5Writes } from "./outsideAgent.ts";

const decodeLaunch = Schema.decodeUnknownEffect(CrewSeatLaunchRequest);
const decodeRoster = Schema.decodeUnknownEffect(CrewSeatRosterRequest);
const decodeWatch = Schema.decodeUnknownEffect(CrewSeatWatchRequest);
const encodeWatchResult = Schema.encodeEffect(Schema.toCodecJson(CrewSeatWatchResult));

class CrewSeatRefusal extends Schema.TaggedError<CrewSeatRefusal>()("CrewSeatRefusal", {
  code: Schema.String,
  message: Schema.String,
}) {}

const refuse = (code: string, message: string) =>
  Effect.fail(new CrewSeatRefusal({ code, message }));

/**
 * The server a link's session speaks for, by the claim it made when the link was set up, never by
 * a header a request carries. Only that server's Captains have seats here to act on.
 */
const captainServer = Effect.fn("j5.a2a.crewSeat.captainServer")(function* () {
  const scope = yield* McpInvocationContext;
  const client = scope.client;
  if (client?.linked !== true)
    return yield* refuse(
      "capability_denied",
      "Only a linked J5 server can act on its Crew seats here.",
    );
  const holder = yield* (yield* LinkSessionService)
    .holderOf(client.sessionId)
    .pipe(
      Effect.mapError(
        (error) => new CrewSeatRefusal({ code: "orchestration_error", message: error.message }),
      ),
    );
  if (holder === null)
    return yield* refuse(
      "capability_denied",
      "This link never said which server holds it, so its Crew seats can't be told apart. Link the two machines again from web or desktop.",
    );
  const environmentId = EnvironmentId.make(holder);
  const directory = yield* Effect.serviceOption(PeerDirectory);
  const name = Option.isNone(directory)
    ? environmentId
    : yield* directory.value.serverStatus(environmentId).pipe(
        Effect.map((status) => status.name),
        Effect.orElseSucceed(() => environmentId),
      );
  return { environmentId, name, client };
});

const launch = Effect.fn("j5.a2a.crewSeat.launch")(function* (raw: unknown) {
  const server = yield* captainServer();
  const request = yield* decodeLaunch(raw).pipe(
    Effect.mapError(
      () =>
        new CrewSeatRefusal({
          code: "invalid_request",
          message: "The seat request didn't match this version of J5. Update both machines.",
        }),
    ),
  );
  const definition =
    request.seat.persona === undefined
      ? undefined
      : receivedPersonaDefinition(request.seat.persona_definition, request.seat.persona);
  if (definition !== undefined && Result.isFailure(definition))
    return yield* refuse(
      "invalid_request",
      `${definition.failure.state} ${definition.failure.next}`,
    );
  const project = yield* (yield* ProjectService)
    .getById(request.project_id)
    .pipe(
      Effect.mapError(
        (error) => new CrewSeatRefusal({ code: "orchestration_error", message: error.message }),
      ),
    );
  if (Option.isNone(project))
    return yield* refuse(
      "invalid_request",
      `This machine has no project ${request.project_id}. Call t3_project_list with this machine's environmentId and retry with one of its project ids.`,
    );
  // An agent's pick runs within the narrower of the Captain's access and the modes its server sent;
  // any seat, a person's pick included, within the link's own level towards this machine.
  const narrowed = clientModeCeiling(server.client).runtimeMode;
  const sent = request.caller_access.runtime_mode;
  // Before the seat exists: a route alone is harmless, and a failure to write one then makes
  // nothing, so the Captain's server is right to read it as a refusal.
  yield* recordRoutes(request.routes, {
    roster: request.roster,
    captain: request.captain.participant_id,
  });
  const { outcome, agentDisplayName } = yield* (yield* CrewLaunchService)
    .launchHostSeat({
      captainServer: {
        environmentId: server.environmentId,
        name: server.name,
        access: {
          runtimeMode: runtimeModeRank(sent) < runtimeModeRank(narrowed) ? sent : narrowed,
          sandbox: request.caller_access.sandbox,
        },
        linkLevel: clientModeCeiling({ ...server.client, narrowedTo: undefined }).runtimeMode,
      },
      pick: request.pick_source,
      crew: {
        instanceId: request.crew.instance_id,
        displayName: request.crew.display_name,
        brief: request.crew.brief,
      },
      captain: {
        participantId: request.captain.participant_id,
        threadId: request.captain.thread_id,
        ledgerProjectId: request.captain.project_id,
        interactionMode: request.captain.interaction_mode,
        modelSelection: request.captain.model_selection,
      },
      roster: request.roster,
      seat: {
        name: request.seat.name,
        agentId: request.seat.persona ?? null,
        reason: request.seat.reason,
        instructions: request.seat.instructions,
        modelSelection: request.seat.model_selection,
        runtimeMode: request.seat.runtime_mode,
        reviews: request.seat.reviews,
        workspace: request.seat.workspace,
      },
      definition: definition === undefined ? undefined : definition.success,
      reviewAuthorModels: request.review_author_models,
      threadId: request.thread_id,
      project: { id: project.value.id, title: project.value.title },
    })
    .pipe(
      Effect.mapError(
        (error) =>
          new CrewSeatRefusal({
            code: error._tag,
            // A persona blocked here is lifted here; the Captain there has no ask to make of it.
            message:
              "blockCode" in error && error.blockCode !== undefined
                ? `${error.message} ${personaBlockedThereNextStep}`
                : error.message,
          }),
      ),
    );
  return {
    kind: outcome.kind,
    ...(outcome.kind === "created" ? {} : { detail: outcome.detail }),
    agent_display_name: agentDisplayName,
  } satisfies CrewSeatLaunchResult;
});

/** So a seat here messages its crewmates, on its Captain's server or a third machine, at once. */
const recordRoutes = Effect.fn("j5.a2a.crewSeat.recordRoutes")(function* (
  routes: ReadonlyArray<CrewSeatRoute>,
  crew: { readonly roster: ReadonlyArray<CrewRosterEntry>; readonly captain: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const recordedAt = DateTime.formatIso(yield* DateTime.now);
  // Only the seat's own crewmates and Captain: a route read here decides whose messages an
  // inbound peer may carry, so a seat's request never moves an agent outside its Crew.
  const crewmates = new Set([crew.captain, ...crew.roster.map((entry) => entry.participantId)]);
  yield* Effect.forEach(
    routes.filter((route) => crewmates.has(route.participant_id)),
    (route) =>
      recordPeerRoute(sql, {
        participantId: route.participant_id,
        environmentId: route.environment_id,
        projectId: route.project_id,
        recordedAt,
      }),
    { discard: true },
  ).pipe(
    Effect.mapError(
      (error) => new CrewSeatRefusal({ code: "orchestration_error", message: error.message }),
    ),
  );
});

/** The seat here a request names. A seat answers only to the server of its own Captain. */
const ownSeat = Effect.fn("j5.a2a.crewSeat.ownSeat")(function* (
  captainEnvironmentId: EnvironmentId,
  threadId: ThreadId,
  crewInstanceId: string,
) {
  const seat = yield* (yield* AgentCrewInstanceService)
    .readHostSeat(threadId)
    .pipe(
      Effect.mapError(
        (error) => new CrewSeatRefusal({ code: "orchestration_error", message: error.message }),
      ),
    );
  if (
    seat === null ||
    seat.crewInstanceId !== crewInstanceId ||
    seat.captainEnvironmentId !== captainEnvironmentId
  )
    return yield* refuse("thread_not_found", `No seat of crew ${crewInstanceId} is here.`);
  return seat;
});

/**
 * What the seat's Captain shows of it: answered at once without `after`, else once its thread
 * moves past `after` or the wait runs out. A gone thread is final for the Captain's follower.
 */
const watch = Effect.fn("j5.a2a.crewSeat.watch")(function* (raw: unknown) {
  const server = yield* captainServer();
  const request = yield* decodeWatch(raw).pipe(
    Effect.mapError(
      () =>
        new CrewSeatRefusal({
          code: "invalid_request",
          message: "The watch didn't match this version of J5. Update both machines.",
        }),
    ),
  );
  yield* ownSeat(server.environmentId, request.thread_id, request.crew_instance_id);
  const threads = yield* ThreadManagementService;
  const sql = yield* SqlClient.SqlClient;
  return yield* Effect.gen(function* () {
    const threadId = request.thread_id;
    const before = yield* threads.getThreadEventSequence(threadId);
    if (request.after !== null && before <= request.after)
      yield* threads
        .streamStoredEventsFrom({ threadId, afterSequence: request.after })
        .pipe(
          Stream.runHead,
          Effect.timeoutOption(
            Duration.millis(Math.min(request.timeout_ms, CREW_SEAT_WATCH_MAX_MS)),
          ),
        );
    const sequence = yield* threads.getThreadEventSequence(threadId);
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null || shell.deletedAt !== null)
      return yield* refuse("thread_not_found", `Seat thread ${threadId} is gone from here.`);
    const [context] = yield* sql<{ readonly delivered_roster: string | null }>`
      SELECT delivered_roster FROM j5_crew_seat_context WHERE thread_id = ${threadId}
    `;
    const runId = shell.latestRunId;
    const failed =
      shell.status === "failed" && runId !== null
        ? seatRunFacts(
            yield* threads.getThreadRecords(threadId, ["runs", "turnItems", "messages"], {
              turnItemRunId: runId,
              turnItemTypes: ["error", "assistant_message"],
              messageRoles: ["assistant"],
              messageRunIds: [runId],
            }),
            { id: runId, status: "failed" },
          )
        : null;
    return yield* encodeWatchResult({
      sequence,
      shell,
      not_started: context !== undefined && context.delivered_roster === null,
      failed_run:
        failed === null
          ? null
          : { run_id: failed.runId, failure: failed.failure, reply: failed.reply },
    });
  }).pipe(
    Effect.mapError((error) =>
      error._tag === "CrewSeatRefusal"
        ? error
        : new CrewSeatRefusal({ code: "orchestration_error", message: String(error) }),
    ),
  );
});

const roster = Effect.fn("j5.a2a.crewSeat.roster")(function* (raw: unknown) {
  const server = yield* captainServer();
  const request = yield* decodeRoster(raw).pipe(
    Effect.mapError(
      () =>
        new CrewSeatRefusal({
          code: "invalid_request",
          message: "The roster didn't match this version of J5. Update both machines.",
        }),
    ),
  );
  const crews = yield* AgentCrewInstanceService;
  const seat = yield* ownSeat(server.environmentId, request.thread_id, request.crew_instance_id);
  yield* crews
    .updateHostSeatRoster(request.thread_id, request.roster)
    .pipe(
      Effect.mapError(
        (error) => new CrewSeatRefusal({ code: "orchestration_error", message: error.message }),
      ),
    );
  yield* recordRoutes(request.routes, {
    roster: request.roster,
    captain: seat.captainParticipantId,
  });
  return { updated: true };
});

/** Each action, for its tests. */
export const crewSeatActions = { launch, roster, watch };

/** `j5_crew_seat` on the machine a seat lives on: each action runs the Crew code a seat here gets. */
export const crewSeatHandler = j5Writes(
  (input: { readonly action: CrewSeatAction; readonly request: unknown }) =>
    Effect.gen(function* () {
      return input.action === "launch"
        ? yield* launch(input.request)
        : input.action === "roster"
          ? yield* roster(input.request)
          : yield* watch(input.request);
    }).pipe(Effect.mapError((error) => ({ code: error.code, message: error.message }))),
);
