import type { EnvironmentId } from "@t3tools/contracts";

import { useServerConfigs } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useWorkflowServers } from "../../j5/sharing/access";

/** The connected environments whose server has workflows turned on in Labs. */
export function useWorkflowEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  const connectedIds = useConnectedEnvironmentIds();
  const configs = useServerConfigs();
  const allowed = useWorkflowServers();
  return connectedIds.filter(
    (id) => allowed.has(id) && configs.get(id)?.settings.workflowsEnabled === true,
  );
}
