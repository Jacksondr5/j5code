import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { useOwnedEnvironmentIds, useWorkflowServers } from "./access";
import { workflowTargetDenied } from "./workflowAccess.logic";

export function useWorkflowRestriction(
  asked: EnvironmentId | null,
  connected: ReadonlyArray<EnvironmentId>,
  turnedOff: boolean,
) {
  const gt = useGT();
  const allowed = useWorkflowServers();
  const owned = useOwnedEnvironmentIds();
  if (workflowTargetDenied(asked, connected, allowed)) {
    return {
      title: gt("Workflows unavailable"),
      description: gt("Workflows require Owner or Collaborator access to the whole server."),
    };
  }
  const canEnable = asked === null ? connected.some((id) => owned.has(id)) : owned.has(asked);
  return turnedOff && !canEnable
    ? {
        title: gt("Workflows are off"),
        description: gt("Ask a server Owner to turn on Workflows in Settings → Labs."),
      }
    : null;
}
