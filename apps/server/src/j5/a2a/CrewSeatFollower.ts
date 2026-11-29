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
  callCrewSeat,
  CREW_SEAT_WATCH_MAX_MS,
  CrewSeatWatchResult,
  type CrewSeatPeerError,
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
      after: number | null,
    ) => Effect.Effect<
      { readonly sequence: number } | "gone",
      CrewSeatPeerError,
      PeerMcpClient.PeerMcpClient | ServerEnvironment.ServerEnvironment
    >;
  }
>()("t3/j5/a2a/CrewSeatFollower") {}

const make = Effect.gen(function* () {
  const crews = yield* AgentCrewInstanceService;
  const threads = yield* ThreadManagementService;
  const notifier = yield* CrewSeatFinishNotifier;
  const changes = yield* ReadChanges;
  const retry = yield* CrewSeatFollowRetrySchedule;

  /** Who the call is made for: the Captain's thread, at its own modes. */
  const captainOf = Effect.fn("j5.a2a.crewSeatFollower.captainOf")(function* (
    instance: AgentCrewInstance,
  ) {
    const shell = yield* threads.getThreadShell(instance.captainThreadId);
    return {
      threadId: instance.captainThreadId,
      title: shell?.title ?? instance.displayName,
      limits: {
        runtimeMode: shell?.runtimeMode ?? "approval-required",
        interactionMode: shell?.interactionMode ?? "default",
      },
    } as const;
  });

  const followOnce: CrewSeatFollower["Service"]["followOnce"] = Effect.fn(
    "j5.a2a.crewSeatFollower.followOnce",
  )(function* (instance, member, after) {
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const here = yield* environment.getEnvironmentId;
    const captain = yield* captainOf(instance).pipe(Effect.orDie);
    const watched = yield* callCrewSeat({
      environmentId: member.host.environmentId,
      action: "watch",
      request: {
        thread_id: member.threadId,
        crew_instance_id: instance.id,
        after,
        timeout_ms: CREW_SEAT_WATCH_MAX_MS,
      },
      sender: { environmentId: here, threadId: captain.threadId, title: captain.title },
      limits: captain.limits,
      success: Schema.toCodecJson(CrewSeatWatchResult),
    }).pipe(
      Effect.catchIf(isFinal, (error) =>
        DateTime.now.pipe(
          Effect.flatMap((now) =>
            crews.markHostGone(instance.id, member.seatName, {
              goneAt: DateTime.formatIso(now),
              reason: error.detail,
            }),
          ),
          Effect.orDie,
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
      .pipe(Effect.orDie);
    // The host's copy of the roster may be behind after a sleep or a restart here.
    if (after === null)
      yield* sendSeatRoster({ instance, member, here, captain }).pipe(Effect.ignore);
    const failed = watched.failed_run;
    if (failed !== null && failed.run_id !== member.hostFollow?.toldRunId) {
      yield* notifier
        .reportFailedRun(instance, member.seatName, {
          threadId: member.threadId,
          runId: failed.run_id,
          runStatus: "failed",
          failure: failed.failure,
          reply: failed.reply,
        })
        .pipe(Effect.orDie);
      yield* crews.markHostRunTold(instance.id, member.seatName, failed.run_id).pipe(Effect.orDie);
    }
    return { sequence: watched.sequence };
  });

  const following = new Set<string>();

  /** Follows one seat until it is gone, leaves the roster, or its Crew retires. */
  const follow = (instanceId: string, seatName: string, threadId: string) =>
    Effect.suspend(() => {
      let after: number | null = null;
      const step = Effect.gen(function* () {
        const instance = yield* crews.read(instanceId).pipe(Effect.orDie);
        const member = instance?.members.find(
          (candidate) => candidate.seatName === seatName && candidate.threadId === threadId,
        );
        if (
          instance === null ||
          instance.archivedAt !== null ||
          member?.host === undefined ||
          member.hostFollow?.goneAt != null
        )
          return true;
        const result = yield* followOnce(instance, { ...member, host: member.host }, after);
        if (result === "gone") return true;
        after = result.sequence;
        return false;
      });
      return step.pipe(
        // A failed look starts again from a fresh read, re-sending the roster.
        Effect.tapError(() =>
          Effect.sync(() => {
            after = null;
          }),
        ),
        Effect.retry(retry),
        Effect.repeat({ while: (done) => !done }),
        Effect.ensuring(Effect.sync(() => following.delete(threadId))),
        Effect.ignoreCause({ log: true }),
      );
    });

  return { followOnce, follow, following, changes };
});

export const layer = Layer.effect(
  CrewSeatFollower,
  Effect.gen(function* () {
    const { followOnce, follow, following, changes } = yield* make;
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
      // Every live seat elsewhere not yet followed; a new one appears with a `crew` change.
      const scan = Effect.gen(function* () {
        for (const instance of yield* crews.listLive())
          for (const member of instance.members)
            if (
              member.host !== undefined &&
              member.hostFollow?.goneAt == null &&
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
    return CrewSeatFollower.of({ followOnce });
  }),
);
