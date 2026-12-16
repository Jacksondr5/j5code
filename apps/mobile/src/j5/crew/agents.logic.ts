import { crewSeatThreadRef, hostSeatThread } from "@t3tools/client-runtime/j5/crewState";
import {
  selectSpawnedChildRows,
  type SpawnedChildRow,
} from "@t3tools/client-runtime/j5/spawnedChildren";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { SpawnedChild } from "@t3tools/contracts/j5";

export function agentRows(
  children: ReadonlyArray<SpawnedChild>,
  readLocal: (id: ThreadId) => EnvironmentThreadShell | null,
) {
  const threads = new Map<string, EnvironmentThreadShell>();
  for (const child of children) {
    const thread =
      child.host === undefined ? readLocal(child.threadId) : hostSeatThread(child.host);
    if (thread != null) threads.set(child.threadId, thread);
  }
  return selectSpawnedChildRows(children, threads);
}

export function agentTarget(
  environmentId: EnvironmentId,
  { child, thread }: SpawnedChildRow<EnvironmentThreadShell>,
  connections: ReadonlyMap<EnvironmentId, unknown>,
) {
  if (thread === undefined) return null;
  if (child.host !== undefined && connections.get(thread.environmentId) == null) return null;
  return crewSeatThreadRef(environmentId, child);
}
