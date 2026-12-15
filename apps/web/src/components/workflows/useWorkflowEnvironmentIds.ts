import type { EnvironmentId } from "@t3tools/contracts";

import { useServerConfigs } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useNarrowEnvironmentIds } from "../../j5/sharing/access";

/** The connected environments whose server has workflows turned on in Labs. */
export function useWorkflowEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  const connectedIds = useConnectedEnvironmentIds();
  const configs = useServerConfigs();
  // J5 (case 69): a server refuses its workflows to someone it shares less than everything with.
  const narrow = useNarrowEnvironmentIds();
  return connectedIds.filter(
    (id) => !narrow.has(id) && configs.get(id)?.settings.workflowsEnabled === true,
  );
}
