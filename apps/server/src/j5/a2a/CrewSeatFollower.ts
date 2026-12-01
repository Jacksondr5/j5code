import { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import { forkParked } from "../../serverActivation.ts";
import {
  AgentCrewInstanceService,
  type AgentCrewInstance,
  type AgentCrewMember,
  type CrewSeatHost,
} from "./AgentCrewInstanceService.ts";
import { CrewSeatFinishNotifier } from "./CrewSeatFinishNotifier.ts";
import {
  actOnSeatHost,
  callCrewSeat,
  captainOf,
  CrewSeatArchiveResult,
  CrewSeatStopResult,
  CREW_SEAT_WATCH_MAX_MS,
  CrewSeatWatchResult,
  CrewSeatPeerError,
  sendSeatRoster,
} from "./CrewSeatPeer.ts";
import { ReadChanges } from "./ReadChanges.ts";

/** A host that stops answering is retried, backing off to this, as upstream's follower does. */
const FOLLOW_MAX_BACKOFF = Duration.minutes(5);
/** How the follower retries. */
const CrewSeatFollowRetrySchedule = Context.Reference<Schedule.Schedule<unknown>>(
  "t3/j5/a2a/CrewSeatFollower/RetrySchedule",
  {
    defaultValue: () =>
      Schedule.exponential(Duration.seconds(2)).pipe(
        Schedule.modifyDelay(({ duration }) =>
          Effect.succeed(Duration.min(duration, FOLLOW_MAX_BACKOFF)),
        ),
      ),
  },
);

/**
 * Answers following can never change, as upstream's `isFinal`: the link was revoked, expired or
 * forgotten, or the seat is gone there. Anything else (the machine asleep) is retried.
 */
const isFinal = (error: CrewSeatPeerError) =>
  error.code === "capability_denied" ||
  error.code === "thread_not_found" ||
  (error.code === "invalid_request" && error.detail.startsWith("No linked machine"));

const encodeShell = Schema.encodeSync(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ThreadShell)),
);

type HostedMember = AgentCrewMember & { readonly host: CrewSeatHost };

/** Where a follow stands: the seat state last shown, and whether its roster is owed. */
interface FollowCursor {
  readonly seen: string | null;
  readonly rosterOwed: boolean;
}

/**
 * Follows every Crew seat on another machine for its Captain here, as upstream's remote-delegate
 * follower does for a task, but never finishing with a run, since a seat lasts. It keeps what the
 * host shows of the seat, tells the Captain when a run there fails, tells the seat its roster
 * again each time following (re)starts, and marks the seat gone when its link or thread ends.
 */
export class CrewSeatFollower extends Context.Service<
  CrewSeatFollower,
  {
    /** One look at a seat: what the host shows of it now, then the follow's own steps. For tests. */
    readonly followOnce: (
      instance: AgentCrewInstance,
      member: HostedMember,
      cursor: FollowCursor,
    ) => Effect.Effect<
      { readonly seen: string; readonly rosterOwed: boolean } | "gone",
      CrewSeatPeerError
    >;
    /** Sends what the seat is owed, settling each act that lands. For tests. */
    readonly payOwed: (
      instance: AgentCrewInstance,
      member: HostedMember,
    ) => Effect.Effect<void, CrewSeatPeerError>;
  }
>()("t3/j5/a2a/CrewSeatFollower") {}

const make = Effect.gen(function* () {
  const crews = yield* AgentCrewInstanceService;
  const threads = yield* ThreadManagementService;
  const notifier = yield* CrewSeatFinishNotifier;
  const changes = yield* ReadChanges;
  const retry = yield* CrewSeatFollowRetrySchedule;

  /** A step here that failed: retried like an unanswered host, never a stop to following. */
  const local = (what: string) => (cause: unknown) =>
    new CrewSeatPeerError({
      code: "orchestration_error",
      detail: `${what} failed here: ${cause instanceof Error ? cause.message : String(cause)}`,
      refused: false,
    });

  /**
   * Sends each stop or archive the seat is owed (Crews AC19, AC21). One that landed, or whose seat
   * is no longer there to land on, is settled; any other answer fails the step, so following backs
   * off and sends it again. An owed archive stops the seat's delegated tasks first.
   */
  const payOwed = Effect.fn("j5.a2a.crewSeatFollower.payOwed")(function* (
    instance: AgentCrewInstance,
    member: HostedMember,
  ) {
    const owed = member.hostOwed;
    if (owed === undefined) return;
    const settle = (kind: "stop" | "archive") =>
      crews
        .clearHostOwed(instance.id, member.seatName, kind)
        .pipe(Effect.mapError(local("Settling an owed act")));
    const gone = member.hostFollow?.goneAt != null;
    const send = <S extends Schema.Decoder<unknown>>(
      kind: "stop" | "archive",
      request: object,
      success: S,
    ) =>
      gone
        ? settle(kind)
        : actOnSeatHost({ instance, member, action: kind, request, success }).pipe(
            Effect.provideService(ThreadManagementService, threads),
            Effect.asVoid,
            Effect.catchIf(
              (error) => error.refused && error.code === "thread_not_found",
              () => Effect.void,
            ),
            Effect.andThen(settle(kind)),
          );
    if (owed.stop !== undefined)
      yield* send(
        "stop",
        { command_id: owed.stop.commandId, by_agent: owed.stop.byAgent },
        CrewSeatStopResult,
      );
    if (owed.archive !== undefined)
      yield* send(
        "archive",
        {
          request_key: owed.archive.requestKey,
          archived_at: owed.archive.archivedAt,
          interrupt_command_id: owed.archive.interruptCommandId,
          archive_command_id: owed.archive.archiveCommandId,
          stop_first: true,
        },
        CrewSeatArchiveResult,
      );
  });

  const followOnce = Effect.fn("j5.a2a.crewSeatFollower.followOnce")(function* (
    instance: AgentCrewInstance,
    member: HostedMember,
    cursor: FollowCursor,
  ) {
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const here = yield* environment.getEnvironmentId;
    const captain = yield* captainOf(instance).pipe(
      Effect.provideService(ThreadManagementService, threads),
    );
    // Never read yet, the seat may still be on its way there (its launch not yet landed, or its
    // answer lost), so its absence is not final until the host has shown it once.
    const shown = member.hostFollow?.readAt != null;
    const watched = yield* callCrewSeat({
      environmentId: member.host.environmentId,
      action: "watch",
      request: {
        thread_id: member.threadId,
        crew_instance_id: instance.id,
        seen: cursor.seen,
        runs_after: member.hostFollow?.runOrdinal ?? null,
        timeout_ms: CREW_SEAT_WATCH_MAX_MS,
      },
      sender: { environmentId: here, threadId: captain.threadId, title: captain.title },
      limits: captain.limits,
      success: Schema.toCodecJson(CrewSeatWatchResult),
    }).pipe(
      Effect.catchIf(
        (error) => isFinal(error) && (shown || error.code !== "thread_not_found"),
        (error) =>
          DateTime.now.pipe(
            Effect.flatMap((now) =>
              crews.markHostGone(instance.id, member.seatName, {
                goneAt: DateTime.formatIso(now),
                reason: error.detail,
              }),
            ),
            Effect.mapError(local("Marking the seat gone")),
            Effect.as("gone" as const),
          ),
      ),
    );
    if (watched === "gone") return "gone";
    yield* crews
      .recordHostRead(instance.id, member.seatName, {
        shellJson: encodeShell(watched.shell),
        notStarted: watched.not_started,
        readAt: DateTime.formatIso(yield* DateTime.now),
      })
      .pipe(Effect.mapError(local("Keeping what the host showed")));
    // Owed from each (re)start until a send lands: the host's copy may be behind.
    const rosterOwed = cursor.rosterOwed
      ? yield* sendSeatRoster({ instance, member, here, captain }).pipe(
          Effect.as(false),
          Effect.orElseSucceed(() => true),
        )
      : false;
    // Each failed run in order, and the cursor moved only after its notice, so none is skipped.
    let toldRunId: string | null = null;
    for (const failed of watched.failed_runs) {
      if (failed.run_id !== member.hostFollow?.toldRunId)
        yield* notifier
          .reportFailedRun(instance, member.seatName, {
            threadId: member.threadId,
            runId: failed.run_id,
            runStatus: "failed",
            failure: failed.failure,
            reply: failed.reply,
          })
          .pipe(Effect.mapError(local("Telling the Captain")));
      toldRunId = failed.run_id;
      yield* crews
        .markHostRunsSeen(instance.id, member.seatName, { ordinal: failed.ordinal, toldRunId })
        .pipe(Effect.mapError(local("Recording the run told")));
    }
    if (watched.runs_seen_through !== null)
      yield* crews
        .markHostRunsSeen(instance.id, member.seatName, {
          ordinal: watched.runs_seen_through,
          toldRunId,
        })
        .pipe(Effect.mapError(local("Recording the runs seen")));
    return { seen: watched.state_key, rosterOwed };
  });

  const following = new Set<string>();

  /** Follows one seat until it is gone, leaves the roster, or its Crew retires. */
  const follow = (instanceId: string, seatName: string, threadId: string) =>
    Effect.suspend(() => {
      let cursor: FollowCursor = { seen: null, rosterOwed: true };
      const step = Effect.gen(function* () {
        const instance = yield* crews
          .read(instanceId)
          .pipe(Effect.mapError(local("Reading the Crew")));
        const member = instance?.members.find(
          (candidate) => candidate.seatName === seatName && candidate.threadId === threadId,
        );
        if (instance === null || member?.host === undefined) return true;
        const hosted = { ...member, host: member.host };
        // What the seat is owed goes first, so a retired Crew's seat is archived there too.
        yield* payOwed(instance, hosted);
        if (instance.archivedAt !== null || member.hostFollow?.goneAt != null) return true;
        const result = yield* followOnce(instance, hosted, cursor);
        if (result === "gone") return true;
        cursor = { seen: result.seen, rosterOwed: result.rosterOwed };
        return false;
      });
      return step.pipe(
        // A failed look starts again from a fresh read, re-sending the roster.
        Effect.tapError(() =>
          Effect.sync(() => {
            cursor = { seen: null, rosterOwed: true };
          }),
        ),
        Effect.retry(retry),
        Effect.repeat({ while: (done) => !done }),
        Effect.ensuring(Effect.sync(() => following.delete(threadId))),
        Effect.ignoreCause({ log: true }),
      );
    });

  return { followOnce, payOwed, follow, following, changes };
});

export const layer = Layer.effect(
  CrewSeatFollower,
  Effect.gen(function* () {
    const { followOnce, payOwed, follow, following, changes } = yield* make;
    const crews = yield* AgentCrewInstanceService;
    // Followers live as long as this service, so shutting down stops them.
    const followers = yield* Scope.Scope;
    const peerClient = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);
    const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
    // A server that can't reach linked machines has no seats elsewhere to follow.
    if (Option.isSome(peerClient) && Option.isSome(environment)) {
      const linked = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
          Effect.provideService(PeerMcpClient.PeerMcpClient, peerClient.value),
          Effect.provideService(ServerEnvironment.ServerEnvironment, environment.value),
        );
      // Every seat elsewhere not yet followed that is live or owed an act; a new one, or a new
      // debt, appears with a `crew` change.
      const scan = Effect.gen(function* () {
        for (const instance of yield* crews.listFollowed())
          for (const member of instance.members)
            if (
              member.host !== undefined &&
              ((instance.archivedAt === null && member.hostFollow?.goneAt == null) ||
                member.hostOwed !== undefined) &&
              !following.has(member.threadId)
            ) {
              following.add(member.threadId);
              yield* linked(follow(instance.id, member.seatName, member.threadId)).pipe(
                Effect.forkIn(followers),
              );
            }
      }).pipe(Effect.ignoreCause({ log: true }));
      yield* forkParked(
        changes.changes.pipe(
          Stream.map((revisions) => revisions.crew),
          Stream.changes,
          Stream.runForEach(() => scan),
        ),
      );
    }
    // The test doors reach linked machines as following does; without them, unanswered.
    const reach = <A>(
      effect: Effect.Effect<
        A,
        CrewSeatPeerError,
        PeerMcpClient.PeerMcpClient | ServerEnvironment.ServerEnvironment
      >,
    ) =>
      Option.isSome(peerClient) && Option.isSome(environment)
        ? effect.pipe(
            Effect.provideService(PeerMcpClient.PeerMcpClient, peerClient.value),
            Effect.provideService(ServerEnvironment.ServerEnvironment, environment.value),
          )
        : Effect.fail(
            new CrewSeatPeerError({
              code: "peer_unreachable",
              detail: "This server can't reach linked machines.",
              refused: false,
            }),
          );
    return CrewSeatFollower.of({
      followOnce: Effect.fn("CrewSeatFollower.followOnce")(function* (instance, member, cursor) {
        return yield* reach(followOnce(instance, member, cursor));
      }),
      payOwed: Effect.fn("CrewSeatFollower.payOwed")(function* (instance, member) {
        return yield* reach(payOwed(instance, member));
      }),
    });
  }),
);
