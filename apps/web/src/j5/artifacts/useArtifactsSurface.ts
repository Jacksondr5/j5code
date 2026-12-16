import type { ProjectId, ScopedThreadRef } from "@t3tools/contracts";

import { useStableCallback } from "../../hooks/useStableCallback";
import { useRightPanelStore } from "../../rightPanelStore";

/** A thread's Artifacts surface (case 33): the tab bar's door to it, and the project it shows. */
export function useArtifactsSurface(
  threadRef: ScopedThreadRef | null,
  projectId: ProjectId | null,
) {
  const onAddArtifacts = useStableCallback(() => {
    if (!threadRef || projectId === null) return;
    useRightPanelStore.getState().open(threadRef, "artifacts");
  });
  return {
    tabs: { onAddArtifacts, artifactsAvailable: projectId !== null },
    panel: { artifactsProjectId: projectId },
  };
}
