import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";

/**
 * A lost session reconnects without an error, so a short drop never counts. Upstream sets the
 * error only once a reconnect attempt fails ("Failed to connect. Reconnecting..."), as for a
 * stopped server.
 */
export function environmentOffline(
  environment: Pick<ConnectedEnvironmentSummary, "connectionState" | "connectionError"> | undefined,
): boolean {
  if (environment === undefined) return false;
  switch (environment.connectionState) {
    case "connected":
    case "connecting":
      return false;
    case "reconnecting":
      return environment.connectionError !== null;
    default:
      return true;
  }
}
