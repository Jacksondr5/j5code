import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { hostSeatThread, seatQuietLabel } from "@t3tools/client-runtime/j5/crewState";
import { failureText, isOwnerAccess } from "@t3tools/client-runtime/j5/sharing";
import {
  groupSpawnedChildren,
  selectSpawnedChildRows,
  spawnedGroupExpansionKey,
  stoppableCrew,
  type SpawnedChildGroup,
  type SpawnedChildRow,
} from "@t3tools/client-runtime/j5/spawnedChildren";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  type ContextMenuSource,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { ArchiveIcon, ChevronRightIcon } from "lucide-react";
import {
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { ProviderInstanceIcon } from "../../components/chat/ProviderInstanceIcon";
import { resolveThreadStatusPill } from "../../components/Sidebar.logic";
import { Badge } from "../../components/ui/badge";
import { toastManager } from "../../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { deriveProviderInstanceEntries, type ProviderInstanceEntry } from "../../providerInstances";
import { useThreadShells } from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { ArchiveThreadOutcome } from "../a2a/archiveFlow";
import { stopCrew } from "../crew/crewStopClient";
import { RelativeAge } from "../RelativeAge";
import { serverLabel } from "../serverLabel";
import { useConnectionAccess } from "../sharing/access";
import { j5Environment } from "../state";
import { useSpawnedChildren, type SpawnedChild } from "./SpawnedChildrenClient";
import {
  readExpandedSpawnParents,
  resolveSpawnedChildQuickArchive,
  writeExpandedSpawnParents,
} from "./spawnedChildren.logic";

// One process-wide expansion set, mirrored to localStorage, shared by every card.
const expansionListeners = new Set<() => void>();
let expanded: ReadonlySet<string> = readExpandedSpawnParents(
  typeof localStorage === "undefined" ? undefined : localStorage,
);
const subscribeExpansion = (listener: () => void) => {
  expansionListeners.add(listener);
  return () => expansionListeners.delete(listener);
};
const getExpansion = () => expanded;
const toggleExpansion = (expansionKey: string) => {
  const next = new Set(expanded);
  if (next.has(expansionKey)) next.delete(expansionKey);
  else next.add(expansionKey);
  expanded = next;
  writeExpandedSpawnParents(typeof localStorage === "undefined" ? undefined : localStorage, next);
  expansionListeners.forEach((listener) => listener());
};

/** The parent row's thread actions, so a child row gets the same menu, inline rename, and archive flow. */
export interface SpawnedChildActions {
  readonly renamingThreadKey: string | null;
  readonly onContextMenu: (
    threadRef: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  readonly onCommitRename: (threadRef: ScopedThreadRef, title: string) => void;
  readonly onCancelRename: () => void;
  readonly onArchive: (threadRef: ScopedThreadRef, title: string) => Promise<ArchiveThreadOutcome>;
}

/**
 * SB5: agent-spawned Peer Agents stay out of the flat list, but their spawner's row expands into
 * them. Each Crew the row commands is its own collapsible group and its solo peers form one more;
 * collapsed by default, with any child's "needs a human" fact shown on the collapsed header.
 */
export function SpawnedChildren(
  props: SpawnedChildActions & { readonly thread: EnvironmentThreadShell },
) {
  // Every sidebar row mounts this; most rows have no children. Only the cheap children snapshot
  // is read here, so a row without children never subscribes to the shell list and the
  // SidebarThreadRow memo keeps its value on every shell change.
  const children = useSpawnedChildren(scopeThreadRef(props.thread.environmentId, props.thread.id));
  if (children.length === 0) return null;
  return <SpawnedChildrenRows {...props} spawned={children} />;
}

function SpawnedChildrenRows(
  props: SpawnedChildActions & {
    readonly thread: EnvironmentThreadShell;
    readonly spawned: ReadonlyArray<SpawnedChild>;
  },
) {
  const messages = useMessages();
  const children = props.spawned;
  const threads = useThreadShells();
  const expandedSet = useSyncExternalStore(subscribeExpansion, getExpansion, getExpansion);
  const navigate = useNavigate();
  // Seat rows show their provider the way the parent card does; entries are the parent's
  // environment's, since a child is placed where its parent runs.
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  // Children are placed on the parent's environment; the same local id elsewhere is unrelated.
  const threadsById = new Map<string, EnvironmentThreadShell>(
    threads
      .filter((thread) => thread.environmentId === props.thread.environmentId)
      .map((thread) => [thread.id as string, thread]),
  );
  // A seat on another machine has no thread here: its state is what its host last showed.
  for (const child of children) {
    const hosted = child.host === undefined ? undefined : hostSeatThread(child.host);
    if (hosted !== undefined) threadsById.set(child.threadId, hosted);
  }
  const rows = selectSpawnedChildRows(children, threadsById);
  const open = (child: EnvironmentThreadShell) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(child.environmentId, child.id)),
    });
  };
  const groups = groupSpawnedChildren(rows, messages);
  const providerEntries = new Map(
    deriveProviderInstanceEntries(
      serverConfigs.get(props.thread.environmentId)?.providers ?? [],
    ).map((entry) => [entry.instanceId as string, entry] as const),
  );
  if (groups.length === 0) return null;
  return (
    <div
      className="ms-6 me-2 mb-1 flex flex-col gap-0.5"
      data-testid={`spawned-children-${props.thread.id}`}
    >
      {groups.map((group) => (
        <SpawnedChildGroupRows
          key={group.key}
          environmentId={props.thread.environmentId}
          group={group}
          providerEntries={providerEntries}
          isOpen={expandedSet.has(
            spawnedGroupExpansionKey(props.thread.environmentId, props.thread.id, group.key),
          )}
          onToggle={() =>
            toggleExpansion(
              spawnedGroupExpansionKey(props.thread.environmentId, props.thread.id, group.key),
            )
          }
          onOpen={open}
          renamingThreadKey={props.renamingThreadKey}
          onContextMenu={props.onContextMenu}
          onCommitRename={props.onCommitRename}
          onCancelRename={props.onCancelRename}
          onArchive={props.onArchive}
        />
      ))}
    </div>
  );
}

const childRowClassName =
  "flex w-full min-w-0 flex-col gap-0.5 rounded-md px-1.5 py-1 text-left outline-hidden hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function SpawnedChildGroupRows(
  props: SpawnedChildActions & {
    readonly environmentId: EnvironmentId;
    readonly group: SpawnedChildGroup<EnvironmentThreadShell>;
    readonly providerEntries: ReadonlyMap<string, ProviderInstanceEntry>;
    readonly isOpen: boolean;
    readonly onToggle: () => void;
    readonly onOpen: (child: EnvironmentThreadShell) => void;
  },
) {
  const { group, isOpen } = props;
  const gt = useGT();
  const canOperate = useAtomValue(j5Environment.stopCrew.permissionAtom(props.environmentId));
  const stoppable = canOperate ? stoppableCrew(group) : null;
  const [stopping, setStopping] = useState(false);
  return (
    <div data-spawned-group data-testid={`spawned-group-${group.key}`}>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={isOpen}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-xs text-muted-foreground outline-hidden hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={(event) => {
            event.stopPropagation();
            props.onToggle();
          }}
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 transition-transform duration-150", isOpen && "rotate-90")}
          />
          {group.crew !== null ? (
            <span className="truncate text-foreground">{group.crew.crewName}</span>
          ) : null}
          <span className="truncate">{group.summary}</span>
          {group.needsAttention && !isOpen ? (
            <span
              aria-label={gt("An agent needs a human")}
              className="ms-auto size-1.5 shrink-0 rounded-full bg-warning"
            />
          ) : null}
        </button>
        {stoppable !== null ? (
          // The person's Stop for this Crew alone: interrupts its running seats, retires nothing.
          <button
            type="button"
            aria-label={gt("Stop crew {crewName}", { crewName: stoppable.crewName })}
            disabled={stopping}
            className="shrink-0 rounded border border-border/60 px-1.5 py-px text-3xs leading-4 text-muted-foreground outline-hidden hover:bg-sidebar-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50"
            onClick={(event) => {
              event.stopPropagation();
              setStopping(true);
              void stopCrew(props.environmentId, stoppable.crewInstanceId)
                .catch((error: unknown) => {
                  // The server names the Crew by its id, which agents need; the person knows it by name.
                  toastManager.add({
                    type: "error",
                    title: gt("Could not stop crew {crewName}", { crewName: stoppable.crewName }),
                    description: failureText(
                      error,
                      serverLabel(props.environmentId),
                      String(error),
                      m,
                    ).replaceAll(stoppable.crewInstanceId, stoppable.crewName),
                  });
                })
                .finally(() => setStopping(false));
            }}
          >
            <T context="verb, button that stops a Crew's running seats in the sidebar">Stop</T>
          </button>
        ) : null}
      </div>
      {isOpen ? (
        group.crew === null ? (
          <SoloSpawnedChildList
            environmentId={props.environmentId}
            rows={group.rows}
            providerEntries={props.providerEntries}
            onOpen={props.onOpen}
            renamingThreadKey={props.renamingThreadKey}
            onContextMenu={props.onContextMenu}
            onCommitRename={props.onCommitRename}
            onCancelRename={props.onCancelRename}
            onArchive={props.onArchive}
          />
        ) : (
          <SpawnedChildList
            rows={group.rows}
            providerEntries={props.providerEntries}
            onOpen={props.onOpen}
            renamingThreadKey={props.renamingThreadKey}
            onContextMenu={props.onContextMenu}
            onCommitRename={props.onCommitRename}
            onCancelRename={props.onCancelRename}
            onArchive={props.onArchive}
            canArchive={false}
          />
        )
      ) : null}
    </div>
  );
}

/** Reads Owner + operate access only when a solo Peer Agent group is expanded. */
function SoloSpawnedChildList(
  props: SpawnedChildActions & {
    readonly environmentId: EnvironmentId;
    readonly rows: ReadonlyArray<SpawnedChildRow<EnvironmentThreadShell>>;
    readonly providerEntries: ReadonlyMap<string, ProviderInstanceEntry>;
    readonly onOpen: (child: EnvironmentThreadShell) => void;
  },
) {
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const access = useConnectionAccess(props.environmentId);
  return <SpawnedChildList {...props} canArchive={canOperate && isOwnerAccess(access)} />;
}

function SpawnedChildList(
  props: SpawnedChildActions & {
    readonly rows: ReadonlyArray<SpawnedChildRow<EnvironmentThreadShell>>;
    readonly providerEntries: ReadonlyMap<string, ProviderInstanceEntry>;
    readonly onOpen: (child: EnvironmentThreadShell) => void;
    readonly canArchive: boolean;
  },
) {
  const gt = useGT();
  return (
    <ul className="mt-0.5 flex flex-col gap-0.5 border-s border-border/60 ps-2">
      {props.rows.map(({ child, thread }) => {
        // A seat the client holds no facts for is listed, not opened: there may be no thread.
        if (thread === undefined)
          return (
            <li key={child.threadId} className="flex min-w-0 flex-col gap-0.5 px-1.5 py-1 text-xs">
              <span className="truncate text-foreground">
                {child.seat?.seat ??
                  gt("Seat", { $context: "noun, a Crew seat with no name, in the sidebar" })}
              </span>
              <span className="text-2xs text-muted-foreground">
                <T context="status of a Crew seat the client has no facts for">Unknown</T>
              </span>
            </li>
          );
        return (
          <SpawnedChildRowItem
            key={child.threadId}
            child={child}
            thread={thread}
            providerEntries={props.providerEntries}
            renamingThreadKey={props.renamingThreadKey}
            onOpen={props.onOpen}
            onContextMenu={props.onContextMenu}
            onCommitRename={props.onCommitRename}
            onCancelRename={props.onCancelRename}
            onArchive={props.onArchive}
            canArchive={props.canArchive}
          />
        );
      })}
    </ul>
  );
}

function SpawnedChildRowItem(
  props: SpawnedChildActions & {
    readonly child: SpawnedChild;
    readonly thread: EnvironmentThreadShell;
    readonly providerEntries: ReadonlyMap<string, ProviderInstanceEntry>;
    readonly onOpen: (child: EnvironmentThreadShell) => void;
    readonly canArchive: boolean;
  },
) {
  const { child, thread, canArchive } = props;
  const gt = useGT();
  const messages = useMessages();
  const liRef = useRef<HTMLLIElement>(null);
  const [archiving, setArchiving] = useState(false);
  const status = resolveThreadStatusPill({ thread });
  const providerEntry =
    props.providerEntries.get(
      thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId,
    ) ?? null;
  // A seat thread is titled by its seat, so the badge repeats it only once renamed.
  const showSeat = child.seat !== null && child.seat.seat !== thread.title;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const isRenaming = props.renamingThreadKey === scopedThreadKey(threadRef);
  const quickArchive =
    canArchive && !isRenaming
      ? resolveSpawnedChildQuickArchive(child, thread)
      : { kind: "unavailable" as const };
  const staleArchiveReady = useDeadlinePassed(
    quickArchive.kind === "after" ? quickArchive.deadlineMs : null,
  );
  const showQuickArchive =
    quickArchive.kind === "available" || (quickArchive.kind === "after" && staleArchiveReady);

  const handleArchiveClick = () => {
    if (archiving) return;
    const item = liRef.current;
    const hadFocus = item !== null && item.contains(document.activeElement);
    const nextTarget = hadFocus
      ? (item.nextElementSibling?.querySelector<HTMLElement>("button") ??
        item.previousElementSibling?.querySelector<HTMLElement>("button") ??
        item.closest("li[data-thread-item]")?.querySelector<HTMLElement>("[data-sidebar-row]") ??
        item.closest("[data-spawned-group]")?.querySelector<HTMLElement>("button[aria-expanded]") ??
        null)
      : null;
    setArchiving(true);
    void props
      .onArchive(threadRef, thread.title)
      .then(({ archived, ownDialogClosing }) => {
        const active = document.activeElement;
        const focusStillOwned =
          active === null ||
          active === document.body ||
          (item !== null && item.contains(active)) ||
          (ownDialogClosing &&
            active instanceof Element &&
            active.closest('[role="alertdialog"]') !== null);
        if (
          archived &&
          hadFocus &&
          focusStillOwned &&
          nextTarget !== null &&
          nextTarget.isConnected
        ) {
          nextTarget.focus();
        }
      })
      .finally(() => setArchiving(false));
  };

  const archiveLabel = showQuickArchive
    ? messages(msg("Archive", { $context: "verb, confirms archiving a thread" }))
    : null;
  const archiveThreadLabel = showQuickArchive ? messages(msg("Archive thread")) : undefined;
  const rowBody = (
    <>
      {/* Same anatomy as the parent card: time on the top line, provider on the bottom. */}
      <span className="flex min-w-0 items-center gap-1.5 text-xs">
        {showSeat && child.seat !== null ? (
          <Badge variant="outline" size="sm" className="shrink-0">
            {child.seat.seat}
          </Badge>
        ) : null}
        {isRenaming ? (
          <SpawnedChildRenameInput
            title={thread.title}
            onCommit={(title) => props.onCommitRename(threadRef, title)}
            onCancel={props.onCancelRename}
          />
        ) : (
          <span className="min-w-0 truncate text-foreground">{thread.title}</span>
        )}
        {showQuickArchive ? (
          <span className="relative ms-auto flex h-4 shrink-0 items-center justify-end">
            <span
              className={cn(
                "text-2xs text-muted-foreground tabular-nums",
                "group-any-hover/child-row:absolute group-any-hover/child-row:end-0 group-any-hover/child-row:opacity-0",
                "group-has-[[data-quick-archive]:focus-visible]/child-row:absolute group-has-[[data-quick-archive]:focus-visible]/child-row:end-0 group-has-[[data-quick-archive]:focus-visible]/child-row:opacity-0",
                archiving && "absolute end-0 opacity-0",
              )}
            >
              <RelativeAge timestamp={thread.updatedAt} fallback="" />
            </span>
            {/* Reserves the sibling Archive button's localized width so long titles truncate cleanly. */}
            <span
              aria-hidden
              className={cn(
                "invisible hidden items-center gap-1 px-1 -me-1 text-2xs",
                "group-any-hover/child-row:inline-flex",
                "group-has-[[data-quick-archive]:focus-visible]/child-row:inline-flex",
                archiving && "inline-flex",
              )}
            >
              <ArchiveIcon className="size-3 shrink-0" />
              {archiveLabel}
            </span>
          </span>
        ) : (
          <span className="ms-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
            <RelativeAge timestamp={thread.updatedAt} fallback="" />
          </span>
        )}
      </span>
      <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
        {/* A replaced member's last run says nothing about it now; being replaced does. */}
        {child.replaced !== undefined ? (
          <span>
            <T>
              Replaced by <Var>{child.replaced.replacedBy}</Var>
            </T>
          </span>
        ) : status === null ? (
          <span>
            {child.seat === null
              ? gt("Idle", { $context: "status of a Peer Agent that is not running" })
              : seatQuietLabel(
                  {
                    notStarted: child.seat.notStarted ?? child.host?.notStarted,
                    runtime: thread.runtime,
                  },
                  messages,
                )}
          </span>
        ) : (
          <>
            <span aria-hidden className={cn("size-1.5 rounded-full", status.dotClass)} />
            <span className={status.colorClass}>{status.label}</span>
          </>
        )}
        {/* Read from its host, so its state is as fresh as the host's last answer. */}
        {child.host === undefined || child.host.readAt === null ? null : (
          <span>
            <T>
              as of{" "}
              <Var>
                <RelativeAge timestamp={child.host.readAt} fallback="?" />
              </Var>
            </T>
          </span>
        )}
        {providerEntry === null ? null : (
          <span aria-hidden className="ms-auto inline-flex shrink-0 items-center">
            <ProviderInstanceIcon
              driverKind={providerEntry.driverKind}
              displayName={providerEntry.displayName}
              accentColor={providerEntry.accentColor}
              showBadge={false}
              iconClassName="size-3.5 opacity-60"
            />
          </span>
        )}
      </span>
    </>
  );

  return (
    <li ref={liRef} className={cn(showQuickArchive && "group/child-row relative")}>
      {isRenaming ? (
        // An input cannot live inside a button, so the row is inert while renaming.
        <div className={childRowClassName}>{rowBody}</div>
      ) : (
        <>
          <button
            type="button"
            className={cn(
              childRowClassName,
              "cursor-pointer select-none",
              showQuickArchive && "group-any-hover/child-row:bg-sidebar-row-hover",
            )}
            onClick={(event) => {
              event.stopPropagation();
              props.onOpen(thread);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              props.onContextMenu(
                threadRef,
                { x: event.clientX, y: event.clientY },
                contextMenuSourceOf(event),
              );
            }}
          >
            {rowBody}
          </button>
          {showQuickArchive ? (
            <span
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
              className={cn(
                // Sibling of the row button (no nested interactive controls); focus-visible keeps
                // keyboard access without pinning the button over the age after a mouse click.
                "pointer-events-none absolute top-1 end-1.5 flex h-4 items-stretch opacity-0",
                "has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100",
                "group-any-hover/child-row:pointer-events-auto group-any-hover/child-row:opacity-100",
                archiving && "pointer-events-auto opacity-100",
              )}
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      data-quick-archive
                      aria-disabled={archiving || undefined}
                      aria-label={archiveThreadLabel}
                      onClick={handleArchiveClick}
                      className="-me-1 inline-flex cursor-pointer items-center gap-1 rounded-md bg-transparent px-1 text-2xs text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:cursor-default aria-disabled:opacity-50"
                    />
                  }
                >
                  <ArchiveIcon aria-hidden className="size-3 shrink-0" />
                  {archiveLabel}
                </TooltipTrigger>
                <TooltipPopup side="top">{archiveThreadLabel}</TooltipPopup>
              </Tooltip>
            </span>
          ) : null}
        </>
      )}
    </li>
  );
}

/** Inline rename for a child row; the draft is local so typing re-renders only this input. */
function SpawnedChildRenameInput(props: {
  readonly title: string;
  readonly onCommit: (title: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(props.title);
  // Enter and Escape unmount the input; its blur must not commit a second time.
  const settledRef = useRef(false);
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      settledRef.current = true;
      props.onCommit(draft);
    } else if (event.key === "Escape") {
      event.preventDefault();
      settledRef.current = true;
      props.onCancel();
    }
  };
  return (
    <input
      autoFocus
      value={draft}
      aria-label={gt("Thread title")}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        if (!settledRef.current) props.onCommit(draft);
      }}
      onClick={(event) => event.stopPropagation()}
      className="min-w-0 flex-1 rounded-sm border border-input bg-card px-1 text-xs text-card-foreground outline-none focus:border-foreground"
    />
  );
}
