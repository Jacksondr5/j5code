import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { AdjudicationDock } from "../a2a/AdjudicationDock";
import { CrewRosterGate } from "../crew/CrewRosterGate";
import { PlaybookComposerControl } from "../playbooks/PlaybookComposerControl";

/**
 * What sits above a server thread's composer (fork cases persona-composer-controls and 045): the roster, asks
 * and stages.
 */
export function J5ThreadProgressControl(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const { environmentId, threadId } = props;
  return (
    <>
      <CrewRosterGate
        key={`crew:${environmentId}:${threadId}`}
        environmentId={environmentId}
        threadId={threadId}
      />
      <AdjudicationDock
        key={`ask:${environmentId}:${threadId}`}
        environmentId={environmentId}
        threadId={threadId}
      />
      <PlaybookComposerControl
        key={`${environmentId}:${threadId}`}
        environmentId={environmentId}
        threadId={threadId}
      />
    </>
  );
}
