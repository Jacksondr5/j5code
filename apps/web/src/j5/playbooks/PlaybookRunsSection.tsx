import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { connectionStatusText } from "@t3tools/client-runtime/connection";
import { presentPlaybook, sortPlaybookRuns } from "@t3tools/client-runtime/j5/playbooks";
import { j5LedgerSupported } from "@t3tools/client-runtime/j5/readSources";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { PLAYBOOK_RUNS_PAGE_SIZE, type PlaybookProgress } from "@t3tools/contracts/j5";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { resolveThreadStatusPill } from "../../components/Sidebar.logic";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { useNowMinute } from "../../hooks/useNowMinute";
import { deriveProviderInstanceEntries, type ProviderInstanceEntry } from "../../providerInstances";
import { useThreadShells } from "../../state/entities";
import { useEnvironments, type EnvironmentPresentation } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { environmentShell } from "../../state/shell";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatElapsedDurationLabel } from "../../timestampFormat";
import { j5Environment } from "../state";
import { useVisibleRefresh } from "../useVisibleRefresh";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { fleetCrewAnchorId } from "../fleet/fleet.logic";
import { useNarrowEnvironmentIds } from "../sharing/access";
import { isJustNow } from "../elapsed";

/** The Fleet page's Crews, so a Crew-linked run can name its Crew and jump to its group. */
interface PlaybookRunCrewLinks {
  /** Crew names by `fleetCrewAnchorId`. */
  readonly crewNames?: ReadonlyMap<string, string>;
  readonly onShowCrew?: (anchorId: string) => void;
}

function PlaybookRunCard({
  run,
  thread,
  environment,
  live,
  provider,
  nowMs,
  crewNames,
  onShowCrew,
}: {
  run: PlaybookProgress;
  thread: EnvironmentThreadShell | undefined;
  environment: EnvironmentPresentation;
  live: boolean;
  provider: ProviderInstanceEntry | undefined;
  nowMs: number;
} & PlaybookRunCrewLinks) {
  const crewAnchorId = run.crewInstanceId
    ? fleetCrewAnchorId(environment.environmentId, run.crewInstanceId)
    : null;
  const gt = useGT();
  const messages = useMessages();
  const crewName = crewAnchorId === null ? undefined : crewNames?.get(crewAnchorId);
  const display = presentPlaybook(run, messages);
  const owner = thread?.deletedAt === null ? thread : undefined;
  const activity =
    owner && live
      ? messages(
          resolveThreadStatusPill({ thread: owner })?.label ??
            msg("Idle", { $context: "thread activity, the thread is not working" }),
        )
      : gt("Activity unavailable");
  const age = formatElapsedDurationLabel(run.updatedAt, nowMs, messages);
  return (
    <article className="relative rounded-lg border border-border bg-card p-4 hover:bg-accent/30">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {owner && environment.connection.phase === "connected" ? (
            <Link
              className="outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(
                scopeThreadRef(environment.environmentId, run.ownerThreadId),
              )}
            >
              {run.title}
            </Link>
          ) : (
            run.title
          )}
        </h3>
        <Badge
          variant={
            run.status === "completed"
              ? "success"
              : run.status === "active"
                ? "default"
                : "secondary"
          }
        >
          {display.status}
        </Badge>
      </div>
      {run.position !== null && run.total > 0 && (
        <Tooltip>
          <TooltipTrigger
            render={
              <div
                role="progressbar"
                aria-label={gt("Playbook position")}
                aria-valuemin={0}
                aria-valuemax={run.total}
                aria-valuenow={run.position}
                aria-valuetext={`${display.position} · ${display.currentTitle}`}
                tabIndex={0}
                className="relative z-10 mt-2 h-2 overflow-hidden rounded-sm bg-muted outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              />
            }
          >
            <div
              className={
                run.status === "active" ? "h-full bg-primary" : "h-full bg-muted-foreground/60"
              }
              style={{ width: `${(run.position / run.total) * 100}%` }}
            />
          </TooltipTrigger>
          <TooltipPopup>
            {display.position} · {display.currentTitle}
          </TooltipPopup>
        </Tooltip>
      )}
      <p className="mt-1 text-sm">
        {display.position} · {display.currentTitle}
      </p>
      <p className="mt-3 break-words text-sm">
        {owner
          ? owner.title
          : gt("Owner unavailable · {threadId}", { threadId: run.ownerThreadId })}
      </p>
      {crewAnchorId !== null && crewName !== undefined && (
        <p className="relative z-10 mt-1 text-xs">
          <Button size="xs" variant="link" onClick={() => onShowCrew?.(crewAnchorId)}>
            <T>
              Crew · <Var>{crewName}</Var>
            </T>
          </Button>
        </p>
      )}
      {owner && (
        <p className="mt-1 break-words text-xs text-muted-foreground">
          <T>
            <Var>
              {provider?.displayName ??
                owner.runtime?.providerName ??
                owner.modelSelection.instanceId}
            </Var>
            {" · "}
            <Var>{owner.modelSelection.model}</Var> · Thread: <Var>{activity}</Var>
          </T>
        </p>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        {isJustNow(run.updatedAt, nowMs) ? (
          <T>
            Updated{" "}
            <time dateTime={run.updatedAt}>
              <Var>{age}</Var>
            </time>
          </T>
        ) : (
          <T>
            Updated{" "}
            <time dateTime={run.updatedAt}>
              <Var>{age}</Var> ago
            </time>
          </T>
        )}
      </p>
      {display.revisionHistory && (
        <p className="mt-1 text-xs text-muted-foreground">{display.revisionHistory}</p>
      )}
      {display.cancelReason && (
        <p role="status" className="mt-3 text-sm text-warning">
          {display.cancelReason}
        </p>
      )}
    </article>
  );
}

function EnvironmentRuns({
  environment,
  status,
  threads,
  showEnvironmentLabel,
  crewNames,
  onShowCrew,
}: {
  environment: EnvironmentPresentation;
  status: "active" | "all";
  threads: ReadonlyMap<string, EnvironmentThreadShell>;
  showEnvironmentLabel: boolean;
} & PlaybookRunCrewLinks) {
  const gt = useGT();
  const messages = useMessages();
  const [offset, setOffset] = useState(0);
  // Every run on the server is the server's to list: someone who reaches less is not asked it.
  const narrow = useNarrowEnvironmentIds().has(environment.environmentId);
  const unsupported = narrow || j5LedgerSupported(environment.serverConfig) === false;
  const query = useEnvironmentQuery(
    unsupported
      ? null
      : j5Environment.playbookRuns({
          environmentId: environment.environmentId,
          input: { status, offset },
        }),
  );
  const shell = useEnvironmentQuery(environmentShell.stateAtom(environment.environmentId));
  const connected = environment.connection.phase === "connected";
  const { data } = query;
  const changes = useEnvironmentQuery(
    data
      ? j5Environment.playbookChanges({ environmentId: environment.environmentId, input: {} })
      : null,
  );
  useVisibleRefresh(
    query.refresh,
    connected && !unsupported && !query.isPending,
    JSON.stringify([
      changes.data,
      ...Array.from(threads.values(), (thread) => [
        thread.id,
        thread.latestRun?.runId,
        thread.latestRun?.status,
      ]),
    ]),
  );
  const runs = sortPlaybookRuns(data?.runs ?? []);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environment.environmentId));
  const providerEntries = new Map(
    deriveProviderInstanceEntries(providers).map((entry) => [entry.instanceId as string, entry]),
  );
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  return (
    <section
      aria-label={gt("{environment} playbook runs", { environment: environment.label })}
      className="space-y-3"
    >
      <div className="flex items-center justify-end gap-3">
        {showEnvironmentLabel && (
          <h2 className="mr-auto text-sm font-medium">{environment.label}</h2>
        )}
        <Button
          size="xs"
          variant="outline"
          disabled={!connected || unsupported || query.isPending}
          onClick={query.refresh}
        >
          <T context="verb, reloads the playbook runs list">Refresh</T>
        </Button>
      </div>
      {!connected ? (
        <p role="status" className="text-sm text-muted-foreground">
          {data
            ? gt("{status} · Showing the last received runs.", {
                status: connectionStatusText(environment.connection, messages),
              })
            : gt("{status} · Runs are unavailable.", {
                status: connectionStatusText(environment.connection, messages),
              })}
        </p>
      ) : unsupported ? (
        <p role="status" className="text-sm text-muted-foreground">
          {narrow
            ? gt("This server's Playbook runs are not shared with you.")
            : gt("This environment does not support the playbook overview yet.")}
        </p>
      ) : query.error ? (
        <p role="alert" className="text-sm text-destructive">
          {data
            ? gt("{error} Showing the last received runs.", { error: query.error })
            : query.error}
        </p>
      ) : query.isPending && !data ? (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading playbook runs…</T>
        </p>
      ) : null}
      {connected && !query.error && data?.runs.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {offset > 0
            ? gt("No runs on this page. Return to the previous page.")
            : status === "active"
              ? gt(
                  "No active playbook runs. Start one from a thread with {command}, or choose All to see finished runs.",
                  { command: "/playbook" },
                )
              : gt("No playbook runs yet. Start one from a thread with {command}.", {
                  command: "/playbook",
                })}
        </p>
      )}
      {runs.map((run) => {
        const thread = threads.get(run.ownerThreadId);
        return (
          <PlaybookRunCard
            key={run.runId}
            run={run}
            thread={thread}
            environment={environment}
            live={connected && shell.data?.status === "live"}
            provider={thread ? providerEntries.get(thread.modelSelection.instanceId) : undefined}
            nowMs={nowMs}
            {...(crewNames === undefined ? {} : { crewNames })}
            {...(onShowCrew === undefined ? {} : { onShowCrew })}
          />
        );
      })}
      {(offset > 0 || (data?.total ?? 0) > PLAYBOOK_RUNS_PAGE_SIZE) && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>
            {data
              ? gt(
                  "{total, plural, one {{start}–{end} of {total} runs} other {{start}–{end} of {total} runs}}",
                  {
                    start: data.runs.length === 0 ? 0 : offset + 1,
                    end: offset + data.runs.length,
                    total: data.total,
                  },
                )
              : gt("Run pages")}
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={offset === 0 || query.isPending || !connected}
              onClick={() => setOffset(Math.max(0, offset - PLAYBOOK_RUNS_PAGE_SIZE))}
            >
              <T context="button, goes to the previous page of playbook runs">Previous</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={
                !data ||
                offset + PLAYBOOK_RUNS_PAGE_SIZE >= data.total ||
                query.isPending ||
                !connected
              }
              onClick={() => setOffset(offset + PLAYBOOK_RUNS_PAGE_SIZE)}
            >
              <T context="button, goes to the next page of playbook runs">Next</T>
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

export function PlaybookRunsSection(props: PlaybookRunCrewLinks = {}) {
  const { environments, isReady } = useEnvironments();
  const threads = useThreadShells();
  const gt = useGT();
  const [status, setStatus] = useState<"active" | "all">("active");
  const threadsByEnvironment = new Map<string, Map<string, EnvironmentThreadShell>>();
  for (const thread of threads) {
    let group = threadsByEnvironment.get(thread.environmentId);
    if (!group) threadsByEnvironment.set(thread.environmentId, (group = new Map()));
    group.set(thread.id, thread);
  }
  return (
    <section
      aria-label={gt("Playbook runs")}
      className="mt-8 space-y-4 border-t border-border pt-6"
    >
      <h2 className="text-lg font-semibold">
        <T>Playbook runs</T>
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          <T>Follow playbook runs across your threads.</T>
        </p>
        <div className="flex gap-2" role="group" aria-label={gt("Run status")}>
          {(["active", "all"] as const).map((filter) => (
            <Button
              key={filter}
              size="sm"
              variant={status === filter ? "secondary" : "outline"}
              aria-pressed={status === filter}
              onClick={() => setStatus(filter)}
            >
              {filter === "active"
                ? gt("Active", { $context: "filter, shows only active playbook runs" })
                : gt("All", { $context: "filter, shows every playbook run" })}
            </Button>
          ))}
        </div>
      </div>
      {!isReady ? (
        <p role="status">
          <T>Loading environments…</T>
        </p>
      ) : environments.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>Connect an environment to see playbook runs.</T>
        </p>
      ) : null}
      {environments.map((environment) => (
        <EnvironmentRuns
          key={`${environment.environmentId}:${status}`}
          environment={environment}
          status={status}
          threads={threadsByEnvironment.get(environment.environmentId) ?? new Map()}
          showEnvironmentLabel={environments.length > 1}
          {...props}
        />
      ))}
    </section>
  );
}
