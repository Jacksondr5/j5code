import type { FleetDerivedFacts, FleetProblemSummary } from "@t3tools/client-runtime/j5/fleetFacts";
import type { J5ReadSource } from "@t3tools/client-runtime/j5/readSources";
import type { CrewSeatHostView, FleetProblem, FleetRuntimeFact } from "@t3tools/contracts/j5";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { formatChatTimestampTooltip, formatElapsedDurationLabel } from "../../timestampFormat";
import type { CrewSeatState } from "@t3tools/client-runtime/j5/crew-state";
import { msg } from "gt-react";
import { m, type MessageResolver } from "~/i18n/messages";
import { isJustNow } from "../elapsed";

export { fleetAgentKey } from "@t3tools/client-runtime/j5/fleetFacts";

export const fleetProblemNotices = (
  summary: FleetProblemSummary,
  resolve: MessageResolver = m,
): ReadonlyArray<string> => [
  ...(summary.incompleteSources
    ? [
        resolve(
          msg(
            "Problem coverage is incomplete: some environments are unavailable or do not report Fleet facts.",
          ),
        ),
      ]
    : []),
  ...(summary.unmeasuredAgents > 0
    ? [
        resolve(
          msg(
            "{count, plural, one {{count} agent unmeasured.} other {{count} agents unmeasured.}}",
          ),
          { count: summary.unmeasuredAgents },
        ),
      ]
    : []),
  ...(summary.incompleteSources || summary.unmeasuredAgents > 0
    ? [resolve(msg("Counts include current measured problems only."))]
    : []),
];

export const fleetBadgeLabel = (summary: FleetProblemSummary, resolve: MessageResolver = m) =>
  `${
    summary.hasReadableSource
      ? resolve(
          msg(
            "{count, plural, one {Open fleet, {count} agent has measured problems.} other {Open fleet, {count} agents have measured problems.}}",
          ),
          { count: summary.agentsWithProblems },
        )
      : resolve(msg("Open fleet, problem count unavailable."))
  } ${fleetProblemNotices(summary, resolve).join(" ")}`.trim();

export const fleetSourceIsLive = (
  source: Pick<J5ReadSource<unknown>, "connected" | "status">,
  shellStatus: string,
) => source.connected && source.status === "ready" && shellStatus === "live";

// An omitted clock keeps frozen measurements absolute rather than aging an old read.
export const fleetTime = (
  at: string | null | undefined,
  now?: number,
  timestampFormat: TimestampFormat = "locale",
  resolve: MessageResolver = m,
) =>
  at == null
    ? "?"
    : (now === undefined
        ? formatChatTimestampTooltip(at, timestampFormat, resolve)
        : formatElapsedDurationLabel(at, now, resolve)) || "?";

export const fleetAgo = (
  at: string | null | undefined,
  now?: number,
  timestampFormat?: TimestampFormat,
  resolve: MessageResolver = m,
) => {
  const time = fleetTime(at, now, timestampFormat, resolve);
  return now === undefined || time === "?" || (typeof at === "string" && isJustNow(at, now))
    ? time
    : resolve(msg("{time} ago", { time }));
};

export const fleetMinutes = (since: string, now: number) =>
  Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));

export const fleetStatusLabel = (
  runtime: FleetRuntimeFact,
  now?: number,
  timestampFormat?: TimestampFormat,
  resolve: MessageResolver = m,
) => {
  if (runtime.state === "unknown") return "?";
  if (runtime.settled) return resolve(msg("Settled", { $context: "Fleet agent status" }));
  switch (runtime.status) {
    case "working":
      return resolve(msg("Working", { $context: "Fleet agent status" }));
    case "waiting":
      return resolve(msg("Waiting", { $context: "Fleet agent status" }));
    case "approval":
      return resolve(msg("Approval", { $context: "Fleet agent status, waiting on an approval" }));
    case "input":
      return resolve(msg("Input", { $context: "Fleet agent status, waiting on user input" }));
    case "failed":
      return resolve(msg("Failed", { $context: "Fleet agent status" }));
    case "waiting-to-start":
      return resolve(msg("Waiting to start"));
    case "archived":
      return resolve(msg("Archived", { $context: "agent status" }));
    case "idle": {
      const time = fleetTime(runtime.since, now, timestampFormat, resolve);
      return now === undefined
        ? resolve(msg("Idle since {time}", { time }))
        : resolve(
            msg("Idle {time}", {
              time,
              $context: "Fleet agent status; time is how long, such as 5m",
            }),
          );
    }
  }
};

export const fleetSeatState = (
  facts: FleetDerivedFacts | undefined,
  live: boolean,
): CrewSeatState => {
  if (!live || facts?.runtime.state !== "known") return "unknown";
  const { runtime } = facts;
  if (runtime.status === "archived") return "archived";
  if (runtime.status === "failed") return "failed";
  if (runtime.status === "approval" || runtime.status === "input") return "needs-you";
  if (runtime.settled) return "settled";
  if (runtime.status === "idle") return "idle";
  return "running";
};

export const fleetProblemLabel = (
  problem: FleetProblem,
  now?: number,
  timestampFormat?: TimestampFormat,
  resolve: MessageResolver = m,
) => {
  switch (problem.kind) {
    case "failed-run":
      return problem.at === null
        ? resolve(msg("Latest run failed · time unavailable"))
        : resolve(
            msg("Latest run failed · {time}", {
              time: fleetAgo(problem.at, now, timestampFormat, resolve),
            }),
          );
    case "dispatch-overdue":
      return resolve(
        msg("Run not dispatched · requested {time}", {
          time: fleetAgo(problem.at, now, timestampFormat, resolve),
        }),
      );
    case "delivery-failed": {
      const receiver = problem.receiverName ?? problem.receiverId;
      const time = fleetAgo(problem.at, now, timestampFormat, resolve);
      return problem.reason === null
        ? resolve(
            msg("Delivery failed · to {receiver} · {time} · reason unavailable", {
              receiver,
              time,
            }),
          )
        : resolve(
            msg("Delivery failed · to {receiver} · {time} · {reason}", {
              receiver,
              time,
              reason: problem.reason,
            }),
          );
    }
  }
};

export const fleetCrewSummary = (
  keys: ReadonlyArray<string>,
  facts: ReadonlyMap<string, FleetDerivedFacts>,
  live: ReadonlyMap<string, boolean>,
  resolve: MessageResolver = m,
) => {
  const counts = new Map<string, number>();
  for (const key of keys) {
    const runtime = facts.get(key)?.runtime;
    // As in a Crew's own summary, an archived seat stays unsaid.
    if (runtime?.state === "known" && runtime.status === "archived") continue;
    const label =
      live.get(key) !== true || runtime?.state !== "known"
        ? "unknown"
        : runtime.settled
          ? "settled"
          : runtime.status === "waiting-to-start"
            ? "waiting to start"
            : runtime.status;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => crewCountLabel(label, count, resolve)).join(" · ");
};

const crewCountLabel = (label: string, count: number, resolve: MessageResolver) => {
  switch (label) {
    case "unknown":
      return resolve(
        msg("{count} unknown", {
          count,
          $context: "number of Crew seats in this state, in a Crew summary",
        }),
      );
    case "settled":
      return resolve(
        msg("{count} settled", {
          count,
          $context: "number of Crew seats in this state, in a Crew summary",
        }),
      );
    case "waiting to start":
      return resolve(
        msg("{count} waiting to start", {
          count,
          $context: "number of Crew seats in this state, in a Crew summary",
        }),
      );
    case "working":
      return resolve(
        msg("{count} working", {
          count,
          $context: "number of Crew seats in this state, in a Crew summary",
        }),
      );
    case "waiting":
      return resolve(
        msg("{count} waiting", {
          count,
          $context: "number of Crew seats in this state, in a Crew summary",
        }),
      );
    case "approval":
      return resolve(
        msg("{count} approval", {
          count,
          $context: "number of Crew seats in this state, in a Crew summary",
        }),
      );
    case "input":
      return resolve(
        msg("{count} input", {
          count,
          $context: "number of Crew seats in this state, in a Crew summary",
        }),
      );
    case "failed":
      return resolve(
        msg("{count} failed", {
          count,
          $context: "number of Crew seats in this state, in a Crew summary",
        }),
      );
    case "idle":
      return resolve(
        msg("{count} idle", {
          count,
          $context: "number of Crew seats in this state, in a Crew summary",
        }),
      );
    default:
      return `${count} ${label}`;
  }
};

/** A Captain's server sends a machine's id when it no longer has its name. */
export const hostedSeatMachine = (
  host: Pick<CrewSeatHostView, "environmentId" | "machine">,
  nameHere: string | null,
): string | null =>
  host.machine !== null && host.machine !== host.environmentId ? host.machine : nameHere;
