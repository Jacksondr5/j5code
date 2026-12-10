import { isSidebarMember } from "@t3tools/client-runtime/j5/spawned-children";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";

import { resolveSidebarThreadSection } from "../../components/Sidebar.logic";

export { isSidebarMember };

/** The thread as a top-level sidebar row, or undefined when it lists under its spawner. */
export const sidebarRowThread = <T extends { readonly pinnedAt?: string | null | undefined }>(
  thread: T | undefined,
  spawnedByAgent: boolean,
): T | undefined =>
  thread !== undefined && isSidebarMember(thread, spawnedByAgent) ? thread : undefined;

/**
 * A spawned child has no sidebar section, so its context menu classifies it off its shell as a
 * row would (register D22).
 */
export function spawnedChildMenuState(thread: EnvironmentThreadShell, configLoaded: boolean) {
  const section = resolveSidebarThreadSection({
    snoozed: configLoaded && effectiveSnoozed(thread, { now: new Date().toISOString() }),
    settled: configLoaded && thread.settledOverride === "settled",
    pinned: thread.pinnedAt != null,
  });
  return { settled: section === "settled", snoozed: section === "snoozed" };
}
