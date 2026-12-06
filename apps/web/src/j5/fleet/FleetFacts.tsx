import { useAtomValue } from "@effect/atom-react";
import type { FleetDerivedFacts } from "@t3tools/client-runtime/j5/fleetFacts";
import type { EnvironmentId } from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import type { FleetAgent, FleetAgentFacts, FleetRuntimeFact } from "@t3tools/contracts/j5";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { useId, useState, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { fleetSourcesAtom } from "../state";
import {
  fleetFactsAtom,
  fleetLiveRowsAtom,
  fleetAgentFactsAtom,
  fleetLiveAgentAtom,
  fleetEnvironmentLivenessAtom,
  fleetReadTimeAtom,
} from "./fleetState";
import {
  fleetCrewSummary,
  fleetAgentKey,
  fleetStatusLabel,
  fleetMinutes,
  fleetTime,
  fleetAgo,
  fleetProblemLabel,
} from "./fleetPresentation";

const incompleteDeliveryReason = msg(
  "Delivery problems may be missing because an environment is unavailable or does not provide complete delivery facts.",
);

function FleetFactHint({
  reason,
  children,
  className,
}: {
  readonly reason: string | undefined;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  if (reason === undefined) return <span className={className}>{children}</span>;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className={className} />}>{children}</TooltipTrigger>
      <TooltipPopup>{reason}</TooltipPopup>
    </Tooltip>
  );
}

type TimedLabelProps = {
  readonly at: string | null | undefined;
  readonly label?: (now: number | undefined, timestampFormat: TimestampFormat) => string;
  readonly showAbsolute?: boolean | undefined;
};

function FleetTimeLabel({
  at,
  label,
  showAbsolute,
  now,
}: TimedLabelProps & { readonly now?: number }) {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const messages = useMessages();
  const absolute = fleetTime(at, undefined, timestampFormat, messages);
  return (
    <FleetFactHint reason={at == null ? undefined : absolute}>
      <time dateTime={at ?? undefined}>
        {label?.(now, timestampFormat) ?? fleetAgo(at, now, timestampFormat, messages)}
      </time>
      {showAbsolute && now !== undefined && at != null ? ` (${absolute})` : null}
    </FleetFactHint>
  );
}

function FleetLiveTimeLabel(props: TimedLabelProps) {
  const minute = useNowMinute();
  return <FleetTimeLabel {...props} now={Date.parse(`${minute}:00Z`)} />;
}

function FleetTimestamp({ live, ...props }: TimedLabelProps & { readonly live: boolean }) {
  return live ? <FleetLiveTimeLabel {...props} /> : <FleetTimeLabel {...props} />;
}

function FleetRuntimeLabel({
  runtime,
  live,
  showAbsolute,
}: {
  readonly runtime: FleetRuntimeFact;
  readonly live: boolean;
  readonly showAbsolute?: boolean | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  if (
    runtime.state !== "known" ||
    runtime.settled ||
    (runtime.status !== "idle" && runtime.status !== "waiting-to-start")
  ) {
    return <>{fleetStatusLabel(runtime, undefined, undefined, messages)}</>;
  }
  return (
    <FleetTimestamp
      at={runtime.since}
      live={live}
      showAbsolute={showAbsolute}
      label={(now, timestampFormat) =>
        runtime.status === "waiting-to-start" && runtime.since !== null
          ? now === undefined
            ? gt("Waiting to start · since {time}", {
                time: fleetTime(runtime.since, undefined, timestampFormat, messages),
              })
            : gt("Waiting to start · {minutes}m", {
                minutes: fleetMinutes(runtime.since, now),
                $context: "minutes abbreviated as m",
              })
          : fleetStatusLabel(runtime, now, timestampFormat, messages)
      }
    />
  );
}

export function FleetSourceReadout() {
  const sources = useAtomValue(fleetSourcesAtom);
  const live = useAtomValue(fleetEnvironmentLivenessAtom);
  const gt = useGT();
  return (
    <div className="my-3 space-y-1 text-xs text-muted-foreground">
      {sources.sources.map((source) => {
        const readTime =
          source.data?.asOf === undefined ? (
            <FleetFactHint reason={gt("This environment does not report its Fleet read time.")}>
              ?
            </FleetFactHint>
          ) : (
            <FleetTimestamp
              at={source.data.asOf}
              live={live.get(source.environmentId) === true}
              showAbsolute
            />
          );
        return (
          <p key={source.environmentId}>
            {live.get(source.environmentId) === true ? (
              <T>
                <Var>{source.environmentLabel}</Var> · ledger read <Var>{readTime}</Var> · runtime
                live
              </T>
            ) : (
              <T>
                <Var>{source.environmentLabel}</Var> · ledger read <Var>{readTime}</Var> · stale,
                current facts unavailable
              </T>
            )}
          </p>
        );
      })}
    </div>
  );
}

function AskDetails({
  asks,
  live,
  asOf,
  showAbsolute,
  plain = false,
  now,
}: {
  readonly asks: FleetAgentFacts["asks"];
  readonly live: boolean;
  readonly asOf: string | undefined;
  readonly showAbsolute?: boolean | undefined;
  readonly plain?: boolean;
  readonly now?: number | undefined;
}) {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const messages = useMessages();
  return (
    <div className="space-y-2">
      {(
        [
          ["Owes", asks.owed],
          ["Awaiting", asks.awaited],
        ] as const
      ).map(([label, entries]) => (
        <div key={label}>
          <p>
            {label === "Owes" ? (
              <T>
                Owes <Var>{entries.length}</Var>
              </T>
            ) : (
              <T>
                Awaiting <Var>{entries.length}</Var>
              </T>
            )}
          </p>
          {entries.map((ask) => {
            const opened = plain ? (
              fleetAgo(ask.openedAt, now, timestampFormat, messages)
            ) : (
              <FleetTimestamp at={ask.openedAt} live={live} showAbsolute={showAbsolute} />
            );
            return (
              <p key={ask.exchangeId}>
                <span>
                  {ask.counterpartyName === null ? (
                    <T>
                      <Var>{ask.counterpartyId}</Var> (name unavailable)
                    </T>
                  ) : (
                    ask.counterpartyName
                  )}
                </span>
                {live ? (
                  <T>
                    {" "}
                    · <Var>{ask.intent}</Var> · opened <Var>{opened}</Var>
                  </T>
                ) : asOf === undefined ? (
                  <T>
                    {" "}
                    · <Var>{ask.intent}</Var> · age ? · opened <Var>{opened}</Var> (stale)
                  </T>
                ) : (
                  <T>
                    {" "}
                    · <Var>{ask.intent}</Var> ·{" "}
                    <Var>{fleetMinutes(ask.openedAt, Date.parse(asOf))}</Var>
                    m at last read · opened <Var>{opened}</Var> (stale)
                  </T>
                )}
              </p>
            );
          })}
        </div>
      ))}
    </div>
  );
}

type AskTooltipProps = {
  readonly asks: FleetAgentFacts["asks"];
  readonly live: boolean;
  readonly asOf: string | undefined;
};

function FleetAskTooltipContent({ now, ...props }: AskTooltipProps & { readonly now?: number }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="text-right text-xs tabular-nums" />}>
        <T>
          Owes <Var>{props.asks.owed.length}</Var> · Awaiting <Var>{props.asks.awaited.length}</Var>
        </T>
      </TooltipTrigger>
      <TooltipPopup>
        <AskDetails {...props} plain now={now} />
      </TooltipPopup>
    </Tooltip>
  );
}

function FleetLiveAskTooltip(props: AskTooltipProps) {
  const minute = useNowMinute();
  return <FleetAskTooltipContent {...props} now={Date.parse(`${minute}:00Z`)} />;
}

function FleetAskTooltip(props: AskTooltipProps) {
  return props.live ? <FleetLiveAskTooltip {...props} /> : <FleetAskTooltipContent {...props} />;
}

export function FleetFactDetails({
  environmentId,
  agent,
  title,
}: {
  readonly environmentId: EnvironmentId;
  readonly agent: FleetAgent;
  readonly title: string;
}) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const gt = useGT();
  return (
    <div className="px-3 pb-2 text-xs">
      <Button
        aria-label={gt("Facts for {title}", { title })}
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((expanded) => !expanded)}
        variant="ghost"
        size="xs"
      >
        <T context="button that shows an agent's measured details in the Fleet roster">Facts</T>
      </Button>
      <div id={contentId} hidden={!open}>
        {open ? <FleetFactDetailContent environmentId={environmentId} agent={agent} /> : null}
      </div>
    </div>
  );
}

function FleetFactDetailContent({
  environmentId,
  agent,
}: {
  readonly environmentId: EnvironmentId;
  readonly agent: FleetAgent;
}) {
  const key = fleetAgentKey(environmentId, agent.participantId);
  const facts = useAtomValue(fleetAgentFactsAtom(key));
  const live = useAtomValue(fleetLiveAgentAtom(key));
  const asOf = useAtomValue(fleetReadTimeAtom(environmentId));
  const runtime = facts?.runtime;
  const activity = facts?.lastActivity;
  const gt = useGT();
  const messages = useMessages();
  const status =
    runtime === undefined ? (
      gt("The live Fleet read has not provided this fact.")
    ) : runtime.state === "unknown" ? (
      messages(runtime.reason)
    ) : (
      <FleetRuntimeLabel runtime={runtime} live={live} showAbsolute />
    );
  const environmentRead =
    asOf === undefined ? (
      gt("This environment does not report its Fleet read time.")
    ) : (
      <FleetTimestamp at={asOf} live={live} showAbsolute />
    );
  const provenance =
    agent.outsideSpawner !== undefined
      ? gt("Spawned by {name}", {
          name: agent.outsideSpawner.name ?? agent.outsideSpawner.participantId,
        })
      : agent.origin === "unknown"
        ? gt("This environment has no recorded provenance for this agent.")
        : agent.origin === "agent"
          ? gt("Spawned by an agent.")
          : gt("Unrecorded.", { $context: "Fleet agent provenance that was never recorded" });
  const lastActivity =
    activity === undefined ? (
      gt("The live Fleet read has not provided this fact.")
    ) : activity.state === "unknown" ? (
      messages(activity.reason)
    ) : (
      <FleetTimestamp
        at={activity.at}
        live={live}
        showAbsolute
        label={(now, timestampFormat) =>
          `${messages(activity.label)} ${fleetAgo(activity.at, now, timestampFormat, messages)}`
        }
      />
    );
  return (
    <div className="mt-2 space-y-2">
      {!live ? (
        <p>
          <T>Showing the last measured facts; this environment is unavailable.</T>
        </p>
      ) : null}
      <p>
        <T>
          Status: <Var>{status}</Var>
        </T>
      </p>
      <p>
        <T>
          Environment read: <Var>{environmentRead}</Var>
        </T>
      </p>
      <p>
        <T>
          Provenance: <Var>{provenance}</Var>
        </T>
      </p>
      {facts?.asks === undefined ? (
        <p>
          <T>This environment does not provide owed and awaited Exchange details.</T>
        </p>
      ) : (
        <AskDetails asks={facts.asks} live={live} asOf={asOf} showAbsolute />
      )}
      <p>
        <T>
          Last activity: <Var>{lastActivity}</Var>
        </T>
      </p>
      <div>
        <p>
          <T context="heading for an agent's measured problems in the Fleet roster">Problems</T>
        </p>
        {facts?.problems.map((problem) => (
          <p
            key={
              problem.kind === "delivery-failed"
                ? problem.messageId
                : `${problem.kind}:${problem.runId}`
            }
          >
            <FleetTimestamp
              at={problem.at}
              live={live}
              showAbsolute
              label={(now, timestampFormat) =>
                fleetProblemLabel(problem, now, timestampFormat, messages)
              }
            />
          </p>
        ))}
        {facts?.asks === undefined ? (
          <p>
            <T>This environment does not provide delivery problems.</T>
          </p>
        ) : facts.problemsIncomplete ? (
          <p>{messages(incompleteDeliveryReason)}</p>
        ) : null}
        {runtime?.state !== "known" ? (
          <p>
            {runtime?.reason === undefined
              ? gt("Runtime facts are unavailable.")
              : messages(runtime.reason)}
          </p>
        ) : null}
        {runtime?.state === "known" &&
        facts?.asks !== undefined &&
        !facts.problemsIncomplete &&
        facts.problems.length === 0 ? (
          <p>
            <T>No measured problems.</T>
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function FleetFactCells({
  environmentId,
  agent,
  notStarted = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly agent: FleetAgent;
  /** A Crew seat that was created and has not accepted its first assignment has no runtime to report. */
  readonly notStarted?: boolean;
}) {
  const key = fleetAgentKey(environmentId, agent.participantId);
  const facts = useAtomValue(fleetAgentFactsAtom(key));
  const live = useAtomValue(fleetLiveAgentAtom(key));
  const asOf = useAtomValue(fleetReadTimeAtom(environmentId));
  const runtime = facts?.runtime;
  const archived = runtime?.state === "known" && runtime.status === "archived";
  const activity = facts?.lastActivity;
  const gt = useGT();
  const messages = useMessages();
  const unknownReason = gt("The live Fleet read has not provided this fact.");
  return (
    <>
      <FleetFactHint
        className="text-xs"
        reason={
          runtime === undefined
            ? unknownReason
            : runtime.state === "unknown"
              ? messages(runtime.reason)
              : undefined
        }
      >
        {notStarted && !archived ? (
          <T context="Crew seat status before its first assignment">Not started</T>
        ) : runtime === undefined ? (
          "?"
        ) : (
          <FleetRuntimeLabel runtime={runtime} live={live} />
        )}
        {!live ? (
          <span className="ms-1 text-muted-foreground">
            <T>(stale)</T>
          </span>
        ) : null}
      </FleetFactHint>
      {facts?.asks === undefined ? (
        <FleetFactHint
          className="text-right text-xs text-muted-foreground"
          reason={gt("This environment does not provide owed and awaited Exchange details.")}
        >
          ?
        </FleetFactHint>
      ) : (
        <FleetAskTooltip asks={facts.asks} live={live} asOf={asOf} />
      )}
      <FleetFactHint
        className="text-right text-xs text-muted-foreground"
        reason={
          activity?.state === "unknown"
            ? messages(activity.reason)
            : activity?.state === "known"
              ? undefined
              : unknownReason
        }
      >
        {activity?.state === "known" ? (
          <FleetTimestamp
            at={activity.at}
            live={live}
            label={(now, timestampFormat) =>
              `${messages(activity.label)} ${fleetAgo(activity.at, now, timestampFormat, messages)}`
            }
          />
        ) : (
          "?"
        )}
      </FleetFactHint>
      <FleetProblems facts={facts} ledgerKnown={facts?.asks !== undefined} live={live} />
    </>
  );
}

function FleetProblems({
  facts,
  ledgerKnown,
  live,
}: {
  readonly facts: FleetDerivedFacts | undefined;
  readonly ledgerKnown: boolean;
  readonly live: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const runtimeKnown = facts?.runtime.state === "known";
  if (facts?.problems.length === 0 && !facts.problemsIncomplete && runtimeKnown && ledgerKnown)
    return null;
  return (
    <span className="col-span-full flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {facts?.problems.map((problem) => (
        <span
          className="text-destructive"
          key={
            problem.kind === "delivery-failed"
              ? problem.messageId
              : `${problem.kind}:${problem.runId}`
          }
        >
          <FleetTimestamp
            at={problem.at}
            live={live}
            label={(now, timestampFormat) =>
              fleetProblemLabel(problem, now, timestampFormat, messages)
            }
          />
        </span>
      ))}
      {ledgerKnown && facts?.problemsIncomplete ? (
        <FleetFactHint
          className="text-muted-foreground"
          reason={messages(incompleteDeliveryReason)}
        >
          <T>Delivery problems ?</T>
        </FleetFactHint>
      ) : null}
      {!ledgerKnown || !runtimeKnown ? (
        <FleetFactHint
          className="text-muted-foreground"
          reason={
            !ledgerKnown
              ? gt("This environment does not provide delivery problems.")
              : facts?.runtime.state === "unknown"
                ? messages(facts.runtime.reason)
                : gt("Runtime facts are unavailable.")
          }
        >
          <T>Problems ?</T>
        </FleetFactHint>
      ) : null}
    </span>
  );
}

export function FleetCrewSummary({
  environmentId,
  agents,
}: {
  readonly environmentId: EnvironmentId;
  readonly agents: ReadonlyArray<FleetAgent>;
}) {
  const facts = useAtomValue(fleetFactsAtom);
  const live = useAtomValue(fleetLiveRowsAtom);
  const messages = useMessages();
  const summary = fleetCrewSummary(
    agents.map((agent) => fleetAgentKey(environmentId, agent.participantId)),
    facts,
    live,
    messages,
  );
  return summary === "" ? null : <> · {summary}</>;
}
