import type { EnvironmentRuntimeState } from "../../state/remote-runtime-types";

/**
 * A lost session reconnects without an error, so a short drop never counts. Upstream sets the
 * error only once a reconnect attempt fails ("Failed to connect. Reconnecting..."), as for a
 * stopped server. A host that has yet to approve this device is reachable, so it is not offline.
 */
export function environmentOffline(
  runtime: Pick<
    EnvironmentRuntimeState,
    "connectionState" | "connectionError" | "connectionAwaitingApproval"
  > | null,
): boolean {
  if (runtime === null) return false;
  switch (runtime.connectionState) {
    case "connected":
    case "connecting":
      return false;
    case "reconnecting":
      return runtime.connectionError !== null && runtime.connectionAwaitingApproval !== true;
    default:
      return true;
  }
}
