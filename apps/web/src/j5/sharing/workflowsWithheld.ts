import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { useEnvironments } from "../../state/environments";
import { useWorkflowsWithheldEnvironmentIds } from "./access";
import { workflowsWithheldOn } from "./upstreamDoors.logic";

/**
 * What the Workflows page says where the server refuses this person its workflows, in place of
 * upstream's "Workflows are off", which sends them to a Labs page that is not theirs. `null` for
 * everyone the server lets in, which is everyone on a server that has no people.
 */
export function useWorkflowsWithheldNotice(
  asked: EnvironmentId | null,
  connected: ReadonlyArray<EnvironmentId>,
): { readonly title: string; readonly description: string } | null {
  const gt = useGT();
  const withheldIds = useWorkflowsWithheldEnvironmentIds();
  const { environments } = useEnvironments();
  const withheld = workflowsWithheldOn({ asked, connected, withheld: withheldIds });
  if (withheld === null) return null;
  const server =
    environments.find((environment) => environment.environmentId === withheld)?.label ?? withheld;
  return {
    title: gt("You can't open workflows on {server}", { server }),
    description: gt(
      "Workflows are for Owners and Collaborators of the whole server. Ask an Owner of {server}.",
      { server },
    ),
  };
}
