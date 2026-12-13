import type { EnvironmentId } from "@t3tools/contracts";

export function workflowTargetDenied(
  asked: EnvironmentId | null,
  connected: ReadonlyArray<EnvironmentId>,
  allowed: ReadonlySet<EnvironmentId>,
) {
  return asked === null
    ? connected.length > 0 && !connected.some((id) => allowed.has(id))
    : !allowed.has(asked);
}
