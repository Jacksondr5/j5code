import type { EnvironmentId } from "@t3tools/contracts";

import { useServerConfigs } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useWorkflowsWithheldEnvironmentIds } from "../../j5/sharing/access";

/** The connected environments whose server has workflows turned on in Labs. */
export function useWorkflowEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  const connectedIds = useConnectedEnvironmentIds();
  const configs = useServerConfigs();
  // J5 (case 73): a server keeps its workflows to those who write to all of it.
  const narrow = useWorkflowsWithheldEnvironmentIds();
  return connectedIds.filter(
    (id) => !narrow.has(id) && configs.get(id)?.settings.workflowsEnabled === true,
  );
}
