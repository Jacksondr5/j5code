import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { SpawnedChild } from "@t3tools/contracts/j5";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import { isLatestRunSettled } from "../../session-logic";

const STORAGE_KEY = "j5:sidebar:spawned-children:expanded";

/** Direct unanswered questions become quick-archivable from the sidebar after a day. */
export const STALE_CHILD_ARCHIVE_MS = 24 * 60 * 60 * 1000;

export type SpawnedChildQuickArchive =
  | { readonly kind: "available" }
  | { readonly kind: "after"; readonly deadlineMs: number }
  | { readonly kind: "unavailable" };

export type SpawnedChildQuickArchiveThread = Pick<
  EnvironmentThreadShell,
  | "hasActionableProposedPlan"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "interactionMode"
  | "latestRun"
  | "pendingBackgroundTasks"
  | "pendingGuestMessageCount"
  | "pendingSubagentRequest"
  | "pendingUserInputAt"
  | "runtime"
  | "updatedAt"
>;

export function resolveSpawnedChildQuickArchive(
  child: Pick<SpawnedChild, "seat">,
  thread: SpawnedChildQuickArchiveThread,
): SpawnedChildQuickArchive {
  // Crew seats retire with their Crew, never one by one (Crews AC16).
  if (child.seat !== null) return { kind: "unavailable" };
  // Active runs (preparing, queued, starting, running, waiting) are working or awaiting
  // checkpoint/delegated completion, never idle.
  if (threadRuntimeIsActive(thread.runtime)) return { kind: "unavailable" };
  if (backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])) {
    return { kind: "unavailable" };
  }
  // Mirrors resolveThreadStatusPill in Sidebar.logic.ts so fresh proposed plans stay out of quick-archive.
  const hasPlanReadyPrompt =
    !thread.hasPendingUserInput &&
    thread.interactionMode === "plan" &&
    isLatestRunSettled(thread.latestRun, thread.runtime) &&
    thread.hasActionableProposedPlan;
  // Approvals, pending guest messages (archive clears guestShare without warning), subagent
  // requests, and actionable plans stay on the context menu rather than one-click hover archive.
  if (
    thread.hasPendingApprovals ||
    thread.pendingSubagentRequest != null ||
    (thread.pendingGuestMessageCount ?? 0) > 0 ||
    hasPlanReadyPrompt
  ) {
    return { kind: "unavailable" };
  }
  if (thread.hasPendingUserInput) {
    const sinceMs = Date.parse(thread.pendingUserInputAt ?? thread.updatedAt);
    return Number.isFinite(sinceMs)
      ? { kind: "after", deadlineMs: sinceMs + STALE_CHILD_ARCHIVE_MS }
      : { kind: "unavailable" };
  }
  return { kind: "available" };
}

export const readExpandedSpawnParents = (
  storage: Pick<Storage, "getItem"> | undefined,
): ReadonlySet<string> => {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    const parsed: unknown = raw === null || raw === undefined ? [] : JSON.parse(raw);
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === "string")
        : [],
    );
  } catch {
    return new Set();
  }
};

export const writeExpandedSpawnParents = (
  storage: Pick<Storage, "setItem"> | undefined,
  expanded: ReadonlySet<string>,
) => {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify([...expanded]));
  } catch {
    // Storage may be unavailable (private mode, quota); expansion then lasts for the session.
  }
};
