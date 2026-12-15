import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { j5SourceNotice } from "@t3tools/client-runtime/j5/inbox";
import { spansMultipleEnvironments } from "@t3tools/client-runtime/j5/readSources";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChevronRightIcon, RefreshCwIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { ScrollArea } from "../../components/ui/scroll-area";
import { SidebarInset } from "../../components/ui/sidebar";
import { toastManager } from "../../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { isElectron } from "../../env";
import { cn } from "../../lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useAllEnvironmentShellsBootstrapped, useThreadShells } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { RelativeAge } from "../RelativeAge";
import { CaptainMark } from "../crew/CaptainMark";
import { PlaybookRunsSection } from "../playbooks/PlaybookRunsSection";
import { fleetDetailSourcesAtom, j5Environment } from "../state";
import { useLogicalProjects } from "../logicalProjects";
import { requestConfirmDialog } from "../../confirmDialog";
import type { ArchiveWarningCrew } from "@t3tools/client-runtime/j5/archiveFlow";
import {
  ArchiveWarningCrewSeats,
  ArchiveWarningWorktreeSection,
} from "../a2a/ArchiveWarningContent";
import { readCrewArchiveWorktrees } from "../a2a/archiveFlowClient";
import { archiveCrew } from "../crew/crewArchiveClient";
import {
  classifyCrewSeat,
  crewHasRunningSeat,
  crewSeatThreadRef,
  hostSeatThread,
  seatQuietLabel,
  summarizeCrewState,
} from "@t3tools/client-runtime/j5/crewState";
import { stopCrew } from "../crew/crewStopClient";
import {
  countFleetProjects,
  fleetCrewAnchorId,
  orderFleetRowsByProject,
  partitionFleet,
  playbookRunHeader,
  retiredCrews,
  type FleetNode,
  type FleetRow,
  type FleetSectionRow,
  type FleetProjectCrew,
} from "./fleet.logic";
import {
  mergeFleetSources,
  refreshFleet,
  useFleetDetailRefresh,
  type FleetAgent,
  type FleetCrew,
  type ScopedFleetLedgerProject,
} from "./fleetClient";

import { fleetSeatStatesAtom, fleetProblemSummaryAtom } from "./fleetState";
import { fleetAgentKey, fleetProblemNotices, hostedSeatMachine } from "./fleetPresentation";
import {
  FleetFactCells,
  FleetFactDetails,
  FleetSourceReadout,
  FleetCrewSummary,
} from "./FleetFacts";
import { failureText } from "@t3tools/client-runtime/j5/sharing";
import { serverLabel } from "../serverLabel";
import { m } from "../../i18n/messages";

/** Header and rows share one template so the Project, Status, asks, and activity columns line up. */
const FLEET_GRID_CLASS =
  "grid grid-cols-[minmax(12rem,1fr)_10rem_11rem_9rem_12rem] items-center gap-3";

type ThreadLookup = ReadonlyMap<string, EnvironmentThreadShell>;

/** The client's thread shell for an agent row, looked up on the row's own environment. */
const threadFor = (
  threadsByKey: ThreadLookup,
  environmentId: EnvironmentId,
  agent: FleetAgent,
): (EnvironmentThreadShell & { readonly notStarted?: boolean }) | undefined => {
  // A seat on another machine has no thread here: its state is what its host last showed.
  if (agent.host !== undefined) return hostSeatThread(agent.host);
  const thread =
    agent.threadId === null
      ? undefined
      : threadsByKey.get(
          scopedThreadKey(scopeThreadRef(environmentId, ThreadId.make(agent.threadId))),
        );
  return thread === undefined || agent.crew?.notStarted === undefined
    ? thread
    : { ...thread, notStarted: agent.crew.notStarted };
};

const projectKey = (ledgerProject: ScopedFleetLedgerProject) =>
  `${ledgerProject.environmentId}:${ledgerProject.id}`;

/** A seat's badge, with the playbook step ids it owns when its Crew follows one. */
const seatBadgeWithSteps = (
  seat: string | null,
  stepsBySeat: ReadonlyMap<string, ReadonlyArray<string>>,
): string | null => {
  const steps = seat === null ? undefined : stepsBySeat.get(seat);
  return seat === null || steps === undefined ? seat : `${seat} · ${steps.join(", ")}`;
};

/**
 * The Roster (SB6). Status and last activity come from the client's thread state; placement,
 * provenance, seats, and owed asks come from each environment's ledger read. Unknowns render as
 * "?" because a visibly missing fact beats a plausible fake.
 */
export function FleetPage() {
  const navigate = useNavigate();
  const threads = useThreadShells();
  const sources = useAtomValue(fleetDetailSourcesAtom);
  const seatStates = useAtomValue(fleetSeatStatesAtom);
  const problemSummary = useAtomValue(fleetProblemSummaryAtom);
  const gt = useGT();
  const messages = useMessages();
  useFleetDetailRefresh();
  const [refreshing, setRefreshing] = useState(false);
  // Each machine's ledger answers per project, so every row under it shares that project.
  const logicalProjectOf = useLogicalProjects();
  const projects = mergeFleetSources(sources);
  const showEnvironment = spansMultipleEnvironments(projects);
  const loading = !sources.isReady || sources.sources.some((source) => source.status === "loading");
  const notices = [
    ...new Set([
      ...fleetProblemNotices(problemSummary, messages),
      ...sources.sources.flatMap((source) => {
        const notice = j5SourceNotice(source, messages);
        return notice === null ? [] : [notice];
      }),
    ]),
  ];

  const refresh = async () => {
    setRefreshing(true);
    await refreshFleet().finally(() => setRefreshing(false));
  };

  const threadsByKey = new Map(
    threads.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      thread,
    ]),
  );
  const projectOf = (ledgerProject: ScopedFleetLedgerProject) =>
    logicalProjectOf(ledgerProject.environmentId, ledgerProject.id);
  const partitioned = partitionFleet(
    projects,
    (environmentId, agent) =>
      seatStates.get(fleetAgentKey(environmentId, agent.participantId)) ?? "unknown",
  );
  const sections = {
    ...partitioned,
    active: orderFleetRowsByProject(partitioned.active, projectOf),
    settled: orderFleetRowsByProject(partitioned.settled, projectOf),
  };
  const projectCount = countFleetProjects([...sections.active, ...sections.settled], projectOf);
  const retired = retiredCrews(projects);
  // Playbook runs name the Crew they follow from this read, and jump to its group.
  const crewNames = new Map(
    projects.flatMap((ledgerProject) =>
      ledgerProject.crews.map(
        (crew) =>
          [
            fleetCrewAnchorId(ledgerProject.environmentId, crew.crewInstanceId),
            crew.crewName,
          ] as const,
      ),
    ),
  );
  // A Crew can sit inside the collapsed Settled or Retired sections, so every enclosing
  // expander opens before the group scrolls into view.
  const showCrew = (anchorId: string) => {
    const group = document.getElementById(anchorId);
    if (!(group instanceof HTMLDetailsElement)) return;
    for (let node: Element | null = group; node !== null; node = node.parentElement)
      if (node instanceof HTMLDetailsElement) node.open = true;
    group.scrollIntoView({ block: "center" });
    group.querySelector("summary")?.focus();
  };
  const openThread = (environmentId: EnvironmentId, threadId: string) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, ThreadId.make(threadId))),
    });
  };

  const { agentCount } = sections;
  const tableProps = { showEnvironment, threadsByKey, onOpenThread: openThread, projectOf };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <WorkspacePageHeader electron={isElectron}>
          <WorkspaceBreadcrumb ariaLabel={gt("Fleet breadcrumb")}>
            <WorkspaceBreadcrumbItem current>
              <T>Fleet</T>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <ScrollArea className="min-h-0 flex-1">
          <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-8 sm:py-10">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
              <div>
                <h1 className="text-balance text-2xl font-semibold tracking-tight">
                  <T>Fleet</T>
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  {loading && projects.length === 0
                    ? gt("Reading the roster…")
                    : gt(
                        "{agentCount, plural, one {{agentCount} agent} other {{agentCount} agents}} across {projectCount, plural, one {{projectCount} project} other {{projectCount} projects}}",
                        { agentCount, projectCount },
                      )}
                </p>
              </div>
              <Button
                aria-label={gt("Refresh fleet")}
                disabled={refreshing}
                onClick={() => void refresh()}
                size="sm"
                variant="outline"
              >
                <RefreshCwIcon aria-hidden className={cn("size-4", refreshing && "animate-spin")} />
                <T context="button label, reloads the Fleet roster">Refresh</T>
              </Button>
            </div>
            <FleetSourceReadout />
            {notices.length > 0 ? (
              <ul className="mt-4 space-y-1 text-sm text-muted-foreground" aria-live="polite">
                {notices.map((notice) => (
                  <li key={notice}>{notice}</li>
                ))}
              </ul>
            ) : null}
            {!loading && projects.length === 0 ? (
              <p className="mt-6 text-sm text-muted-foreground">
                <T>No agents yet. They appear here once a thread starts in a project.</T>
              </p>
            ) : null}
            {projects.length > 0 ? (
              <div className="mt-8">
                <section aria-label={gt("Active", { $context: "Fleet section of running agents" })}>
                  <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                    <T context="Fleet section of running agents">Active</T>
                  </h2>
                  {sections.active.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      <T>No active agents.</T>
                    </p>
                  ) : (
                    <FleetTable rows={sections.active} {...tableProps} />
                  )}
                </section>
                {sections.settled.length === 0 ? null : (
                  <FleetSectionExpander
                    label={gt("Settled ({count})", {
                      count: sections.settledAgentCount,
                      $context: "Fleet section of settled agents, with how many",
                    })}
                  >
                    <FleetTable rows={sections.settled} {...tableProps} />
                  </FleetSectionExpander>
                )}
                <RetiredCrews retired={retired} {...tableProps} />
              </div>
            ) : null}
            <PlaybookRunsSection crewNames={crewNames} onShowCrew={showCrew} />
          </main>
        </ScrollArea>
      </div>
    </SidebarInset>
  );
}

/** A collapsed section beneath the Active table: Settled and Retired share this one shape. */
function FleetSectionExpander(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <details className="group/section mt-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-medium text-muted-foreground outline-hidden marker:hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 transition-transform duration-150 group-open/section:rotate-90"
        />
        {props.label}
      </summary>
      <div className="mt-2">{props.children}</div>
    </details>
  );
}

interface FleetRowsProps {
  readonly showEnvironment: boolean;
  readonly threadsByKey: ThreadLookup;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
  /** Upstream's logical project for one machine's project ledger. */
  readonly projectOf: (
    ledgerProject: ScopedFleetLedgerProject,
  ) => SidebarProjectSnapshot | undefined;
}

function FleetTable(
  props: FleetRowsProps & {
    readonly rows: ReadonlyArray<FleetSectionRow<ScopedFleetLedgerProject>>;
  },
) {
  const { rows, ...shared } = props;
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <div className="min-w-[60rem]">
        <div
          className={cn(
            FLEET_GRID_CLASS,
            "border-b border-border bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground",
          )}
        >
          <span>
            <T context="Fleet table column header">Agent</T>
          </span>
          <span>
            <T context="Fleet table column header">Project</T>
          </span>
          <span>
            <T context="Fleet table column header">Status</T>
          </span>
          <span className="text-right">
            <T context="Fleet table column header, asks still unanswered">Open asks</T>
          </span>
          <span className="text-right">
            <T context="Fleet table column header">Last activity</T>
          </span>
        </div>
        <ul className="divide-y divide-border/60">
          {rows.map(({ project: ledgerProject, node }) => (
            <FleetNodeRows
              key={`${projectKey(ledgerProject)}:${node.row.agent.participantId}`}
              project={ledgerProject}
              node={node}
              {...shared}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

function FleetNodeRows(
  props: FleetRowsProps & {
    readonly project: ScopedFleetLedgerProject;
    readonly node: FleetNode;
    readonly seatBadge?: string | null;
  },
) {
  const { node, seatBadge, ...rows } = props;
  const { project: ledgerProject } = rows;
  const { environmentId } = ledgerProject;
  const canOperate = useAtomValue(j5Environment.stopCrew.permissionAtom(environmentId));
  const canArchive = useAtomValue(j5Environment.archiveCrew.permissionAtom(environmentId));
  const gt = useGT();
  const messages = useMessages();
  // "What is the state of this Crew?" from the seats' measured facts, no Playbook required.
  const crewState = (members: ReadonlyArray<FleetRow>) =>
    summarizeCrewState(
      members.map(({ agent }) => threadFor(props.threadsByKey, environmentId, agent)),
    );
  // The person's Stop crew: interrupts every running seat, retires nothing. The seats' status
  // facts reflect the result; a refused or failed call says so, since a button that does
  // nothing visible is a lying spinner.
  const [busy, setBusy] = useState<string | null>(null);
  const stop = async (crew: { crewInstanceId: string; crewName: string }) => {
    setBusy(crew.crewInstanceId);
    try {
      await stopCrew(environmentId, crew.crewInstanceId);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not stop crew {crewName}", { crewName: crew.crewName }),
        description: failureText(error, serverLabel(environmentId), String(error), m),
      });
    }
    setBusy(null);
  };
  // The person's Archive crew: the same unit archive the Captain has, behind one dialog that
  // lists every seat with what ends for it. The Crew moves to the Retired list.
  const archive = async (
    crew: { crewInstanceId: string; crewName: string },
    seats: ReadonlyArray<FleetRow>,
  ) => {
    const warning: ArchiveWarningCrew = {
      crewInstanceId: crew.crewInstanceId,
      crewName: crew.crewName,
      seats: seats.map(({ agent }) => {
        const thread = threadFor(props.threadsByKey, environmentId, agent);
        const displayName = thread?.title ?? agent.displayName;
        return {
          seat:
            agent.crew?.seat ??
            (agent.replaced === undefined
              ? agent.participantId
              : gt("{seat} (replaced)", { seat: agent.replaced.seat })),
          participant:
            displayName === null
              ? {
                  displayName: gt("Unnamed participant"),
                  tooltipParticipantId: agent.participantId,
                }
              : { displayName, tooltipParticipantId: null },
          runningTurn: threadRuntimeIsActive(thread?.runtime),
          openAsks: agent.openAsks,
          elsewhere: agent.host !== undefined,
        };
      }),
    };
    const consequential = warning.seats.some((seat) => seat.runningTurn || seat.openAsks > 0);
    // Read before the dialog opens, so it can say what happens to each seat's worktree. A read
    // that fails says so rather than promising nothing is removed.
    const worktrees = await readCrewArchiveWorktrees(environmentId, [crew.crewInstanceId]).catch(
      () => null,
    );
    const confirmed = await (requestConfirmDialog(
      gt("Archive crew {crewName}?", { crewName: crew.crewName }),
      { variant: "destructive" },
      {
        content: (
          <div className="space-y-3 text-left">
            <p>
              {gt(
                "{count, plural, =1 {Its seat retires together:} other {Its seats retire together:}}",
                { count: warning.seats.length },
              )}
            </p>
            <ArchiveWarningCrewSeats crew={warning} />
            <ArchiveWarningWorktreeSection worktrees={worktrees} crews={[warning]} />
            <p className="text-muted-foreground">
              <T>The roster stays readable under Retired crews.</T>
            </p>
          </div>
        ),
        confirmLabel: consequential
          ? gt("Archive anyway", { $context: "confirm button, archives the Crew despite warnings" })
          : gt("Archive", { $context: "verb, confirm button that archives the Crew" }),
      },
    ) ?? Promise.resolve(false));
    if (!confirmed) return;
    setBusy(crew.crewInstanceId);
    try {
      const result = await archiveCrew(environmentId, crew.crewInstanceId);
      if (result.worktrees.some((worktree) => worktree.reason === "task_folder")) {
        toastManager.add({
          type: "info",
          title: gt("Some of {crewName}''s worktrees were kept", { crewName: crew.crewName }),
          description: gt(
            "A worktree that holds several repositories stays. Storage cleanup removes it later.",
          ),
        });
      }
      refreshFleet();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not archive crew {crewName}", { crewName: crew.crewName }),
        description: failureText(error, serverLabel(environmentId), String(error), m),
      });
    }
    setBusy(null);
  };
  return (
    <>
      <FleetRowItem
        row={node.row}
        badge={seatBadge ?? null}
        captainOf={node.crews.map((crew) => crew.crewName)}
        {...rows}
      />
      {node.crews.map((crew) => (
        <li key={crew.crewInstanceId} className="bg-muted/20">
          <details
            className="group/crew"
            id={fleetCrewAnchorId(environmentId, crew.crewInstanceId)}
          >
            <summary
              className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-xs font-medium text-muted-foreground outline-hidden marker:hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
              style={{ paddingInlineStart: `${0.75 + (node.row.depth + 1) * 1.25}rem` }}
            >
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 transition-transform duration-150 group-open/crew:rotate-90"
              />
              <span>
                <T>
                  Crew · <Var>{crew.crewName}</Var>
                </T>
              </span>
              {crew.playbookName === null ? null : (
                <span className="text-muted-foreground/70">
                  <T>
                    Playbook: <Var>{crew.playbookName}</Var>
                  </T>
                </span>
              )}
              {(() => {
                const seats = crew.members.map((member) => member.row);
                const state = crewState(seats);
                return (
                  <>
                    <span className="text-muted-foreground/70">
                      {gt("{count, plural, one {{count} seat} other {{count} seats}}", {
                        count: crew.members.length,
                      })}
                      <FleetCrewSummary
                        environmentId={environmentId}
                        agents={seats.map((seat) => seat.agent)}
                      />
                    </span>
                    {crew.playbookRun === null ? null : (
                      <span className="truncate text-foreground/80">
                        {playbookRunHeader(crew.playbookRun, messages)}
                      </span>
                    )}
                    <span className="ms-auto flex items-center gap-1.5">
                      {canOperate && crewHasRunningSeat(state) ? (
                        <Button
                          aria-label={gt("Stop crew {crewName}", { crewName: crew.crewName })}
                          disabled={busy === crew.crewInstanceId}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            void stop(crew);
                          }}
                          size="xs"
                          variant="outline"
                        >
                          <T context="verb, button that interrupts every running seat of the Crew">
                            Stop crew
                          </T>
                        </Button>
                      ) : null}
                      <Button
                        aria-label={gt("Archive crew {crewName}", { crewName: crew.crewName })}
                        disabled={!canArchive || busy === crew.crewInstanceId}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          // Members the Captain replaced retire with the Crew they left.
                          void archive(crew, [
                            ...seats,
                            ...node.children
                              .map((child) => child.row)
                              .filter(
                                (row) => row.agent.replaced?.crewInstanceId === crew.crewInstanceId,
                              ),
                          ]);
                        }}
                        size="xs"
                        variant="ghost"
                      >
                        <T context="verb, button that archives the Crew">Archive crew</T>
                      </Button>
                    </span>
                  </>
                );
              })()}
            </summary>
            <ul className="divide-y divide-border/40 border-t border-border/40">
              {crew.members.map((member) => (
                <FleetNodeRows
                  key={member.row.agent.participantId}
                  node={member}
                  seatBadge={seatBadgeWithSteps(
                    member.row.agent.crew?.seat ?? null,
                    crew.stepsBySeat,
                  )}
                  {...rows}
                />
              ))}
            </ul>
          </details>
        </li>
      ))}
      {node.children.map((child) => (
        <FleetNodeRows key={child.row.agent.participantId} node={child} {...rows} />
      ))}
    </>
  );
}

/**
 * Each row opens to the brief and approved roster with each seat's approval version and reason, so
 * a successor is proposed from what was decided (Crews AC20). A retired Crew comes back only with
 * its Captain (AC17), so the row offers no action beyond naming the Captain.
 */
function RetiredCrews(
  props: FleetRowsProps & {
    readonly retired: ReadonlyArray<FleetProjectCrew<ScopedFleetLedgerProject>>;
  },
) {
  const { retired, ...shared } = props;
  const gt = useGT();
  if (retired.length === 0) return null;
  return (
    <FleetSectionExpander
      label={gt("Retired crews ({count})", {
        count: retired.length,
        $context: "Fleet section of archived Crews, with how many",
      })}
    >
      <ul className="divide-y divide-border/60 overflow-hidden rounded-md border border-border/60">
        {retired.map(({ project: ledgerProject, crew }) => (
          <RetiredCrewItem
            key={`${projectKey(ledgerProject)}:${crew.crewInstanceId}`}
            project={ledgerProject}
            crew={crew}
            {...shared}
          />
        ))}
      </ul>
    </FleetSectionExpander>
  );
}

function RetiredCrewItem(props: FleetRowsProps & FleetProjectCrew<ScopedFleetLedgerProject>) {
  const { crew, project: ledgerProject } = props;
  const seatCount = crew.roster.length;
  const gt = useGT();
  const retiredAt =
    crew.archivedAt === null ? (
      "?"
    ) : (
      <time dateTime={crew.archivedAt}>
        <RelativeAge timestamp={crew.archivedAt} fallback="?" />
      </time>
    );
  return (
    <li>
      <details
        className="group/retired-crew"
        id={fleetCrewAnchorId(ledgerProject.environmentId, crew.crewInstanceId)}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-sm outline-hidden marker:hidden hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-open/retired-crew:rotate-90"
          />
          <span className="min-w-0 truncate font-medium text-foreground/80">{crew.crewName}</span>
          <ProjectLabel {...props} agent={null} />
          <span className="ms-auto shrink-0 text-xs text-muted-foreground tabular-nums">
            <T>
              v<Var>{crew.version}</Var> ·{" "}
              <Var>
                {gt("{count, plural, one {{count} seat} other {{count} seats}}", {
                  count: seatCount,
                })}
              </Var>{" "}
              · retired <Var>{retiredAt}</Var>
            </T>
          </span>
        </summary>
        <div className="border-t border-border/40 px-3 py-2 ps-8.5 text-xs">
          <RetiredCrewCaptain {...props} environmentId={ledgerProject.environmentId} />
          <p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">{crew.brief}</p>
          {crew.playbook == null ? null : (
            <p className="mt-1 text-muted-foreground">
              <T>
                Playbook: <Var>{crew.playbook.name}</Var>
              </T>
            </p>
          )}
          {crew.roster.length === 0 ? (
            <p className="mt-2 text-muted-foreground">
              <T>No seats were approved.</T>
            </p>
          ) : (
            <ul className="mt-2 space-y-0.5">
              {crew.roster.map((member) => (
                <li key={member.seat} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="uppercase tracking-wide text-muted-foreground">
                    {member.seat}
                  </span>
                  <span className="text-foreground/80">{member.agentId ?? gt("Custom seat")}</span>
                  <span className="text-muted-foreground">
                    {member.reason === null ? (
                      <T>
                        approved at v<Var>{member.addedVersion}</Var>
                      </T>
                    ) : (
                      <T>
                        approved at v<Var>{member.addedVersion}</Var> · <Var>{member.reason}</Var>
                      </T>
                    )}
                  </span>
                  {member.steps === undefined ? null : (
                    <span className="text-muted-foreground">
                      <T>
                        steps <Var>{member.steps.join(", ")}</Var>
                      </T>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </li>
  );
}

/**
 * The Captain's thread keeps the retired Crew's ledger. Archived threads are not in the active
 * thread shells (nor are deleted ones), and the thread route redirects home for them, so only a
 * live Captain is linked. Until the shells load, a missing thread says nothing about archive.
 */
function RetiredCrewCaptain(
  props: FleetRowsProps & { readonly environmentId: EnvironmentId; readonly crew: FleetCrew },
) {
  const shellsBootstrapped = useAllEnvironmentShellsBootstrapped();
  const { captainThreadId } = props.crew;
  if (captainThreadId === null) return null;
  const thread = props.threadsByKey.get(
    scopedThreadKey(scopeThreadRef(props.environmentId, ThreadId.make(captainThreadId))),
  );
  return (
    <p className="text-muted-foreground">
      {thread === undefined ? (
        shellsBootstrapped ? (
          <T>
            Captain: no longer active. If it was archived, unarchive it from Settings → Archived to
            read its ledger.
          </T>
        ) : (
          <T>Captain: unavailable.</T>
        )
      ) : (
        <T>
          Captain:{" "}
          <Var>
            <button
              type="button"
              className="text-foreground/80 underline underline-offset-2 outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => props.onOpenThread(props.environmentId, captainThreadId)}
            >
              {thread.title}
            </button>
          </Var>
        </T>
      )}
    </p>
  );
}

/**
 * Where a seat on another machine lives, and how fresh its state is: read from its host as of
 * when that host last answered, never shown as idle or gone while it is only unreachable.
 */
function HostedSeatNote(props: { readonly host: NonNullable<FleetAgent["host"]> }) {
  const { host } = props;
  const known = useEnvironment(EnvironmentId.make(host.environmentId));
  const name = hostedSeatMachine(host, known?.label ?? null);
  const machine = name ?? host.environmentId;
  return (
    <span className="text-xs text-muted-foreground">
      {host.goneAt !== null ? (
        name === null ? (
          <T>No longer followed on another machine</T>
        ) : (
          <T>
            No longer followed on <Var>{machine}</Var>
          </T>
        )
      ) : host.readAt === null ? (
        <T>
          On <Var>{machine}</Var> · not read yet
        </T>
      ) : (
        <T>
          On <Var>{machine}</Var> · as of{" "}
          <Var>
            <time dateTime={host.readAt}>
              <RelativeAge timestamp={host.readAt} fallback="?" />
            </time>
          </Var>
        </T>
      )}
    </span>
  );
}

/**
 * The project a row belongs to, with upstream's icon and display name. The row's own machine
 * follows once several are connected, since each machine keeps its own ledger. While the project
 * is unresolved the title the read carries stands in.
 */
function ProjectLabel(
  props: Pick<FleetRowsProps, "projectOf" | "showEnvironment"> & {
    readonly project: ScopedFleetLedgerProject;
    readonly agent: FleetAgent | null;
  },
) {
  const project = props.projectOf(props.project);
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {project === undefined ? null : <ProjectFavicon project={project} className="size-3.5" />}
      <span className="min-w-0 truncate">
        {project?.displayName ?? props.project.title}
        {props.showEnvironment ? (
          <span className="text-muted-foreground/70"> · {props.project.environmentLabel}</span>
        ) : null}
      </span>
    </span>
  );
}

export function FleetRowItem(
  props: FleetRowsProps & {
    readonly project: ScopedFleetLedgerProject;
    readonly row: FleetRow;
    readonly badge: string | null;
    /** Names of the live Crews this row commands; non-empty rows carry the Captain mark. */
    readonly captainOf?: ReadonlyArray<string>;
  },
) {
  const { agent } = props.row;
  const { environmentId } = props.project;
  const thread = threadFor(props.threadsByKey, environmentId, agent);
  const opens = crewSeatThreadRef(environmentId, agent);
  const title = thread?.title ?? agent.displayName ?? agent.participantId;
  const gt = useGT();
  return (
    <li>
      <button
        type="button"
        className={cn(
          FLEET_GRID_CLASS,
          "w-full px-3 py-2 text-left text-sm outline-hidden hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default",
        )}
        style={{ paddingInlineStart: `${0.75 + props.row.depth * 1.25}rem` }}
        disabled={opens === null}
        onClick={() => {
          if (opens !== null) props.onOpenThread(opens.environmentId, opens.threadId);
        }}
      >
        <span className="flex min-w-0 items-center gap-2">
          {agent.outsideSpawner !== undefined ? (
            <Tooltip>
              <TooltipTrigger render={<span className="truncate" />}>{title}</TooltipTrigger>
              <TooltipPopup>
                <T>
                  Started by{" "}
                  <Var>{agent.outsideSpawner.name ?? agent.outsideSpawner.participantId}</Var>{" "}
                  (outside agent)
                </T>
              </TooltipPopup>
            </Tooltip>
          ) : (
            <span className="truncate">{title}</span>
          )}
          {props.badge ? (
            <Badge variant="outline" size="sm" className="shrink-0">
              {props.badge}
            </Badge>
          ) : null}
          {props.captainOf !== undefined && props.captainOf.length > 0 ? (
            <CaptainMark
              title={gt("Commands {crews}", {
                crews: props.captainOf.join(", "),
                $context: "verb; tooltip naming the Crews this Captain commands",
              })}
            />
          ) : null}
          {agent.replaced === undefined ? null : (
            <Tooltip>
              <TooltipTrigger
                render={<span className="min-w-0 truncate text-xs text-muted-foreground" />}
              >
                <T>
                  Replaced by <Var>{agent.replaced.replacedBy}</Var>
                </T>
              </TooltipTrigger>
              <TooltipPopup>
                <T>
                  Was seat <Var>{agent.replaced.seat}</Var> of crew{" "}
                  <Var>{agent.replaced.crewName}</Var>
                </T>
              </TooltipPopup>
            </Tooltip>
          )}
        </span>
        {/* A placement tree lives in one project, so only its root names it. */}
        {agent.host === undefined && agent.hostedFor === undefined ? (
          props.row.depth === 0 ? (
            <ProjectLabel {...props} agent={agent} />
          ) : (
            <span />
          )
        ) : (
          // Where a seat across machines lives goes under its project, wrapping, never cut off.
          <span className="flex min-w-0 flex-col gap-0.5">
            {props.row.depth === 0 ? <ProjectLabel {...props} agent={agent} /> : null}
            {agent.host === undefined ? null : <HostedSeatNote host={agent.host} />}
            {agent.hostedFor === undefined ? null : (
              <span className="text-xs text-muted-foreground">
                <T>
                  Seat of <Var>{agent.hostedFor.crewName}</Var> · Captain on{" "}
                  <Var>{agent.hostedFor.captainMachine}</Var>
                </T>
              </span>
            )}
          </span>
        )}
        <FleetFactCells
          environmentId={environmentId}
          agent={agent}
          notStarted={
            thread !== undefined &&
            classifyCrewSeat(thread) !== "settled" &&
            seatQuietLabel(thread) === "Not started"
          }
        />
      </button>
      <FleetFactDetails environmentId={environmentId} agent={agent} title={title} />
    </li>
  );
}
