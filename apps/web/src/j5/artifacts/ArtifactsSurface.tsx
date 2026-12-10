import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";

import { useArtifactPanelSelection } from "./artifactPanelSelection";
import { ArtifactsPage } from "./ArtifactsPage";

/** The right panel's Artifacts surface, opened on the thread's last selected artifact. */
export function ArtifactsSurface(props: {
  readonly threadRef: ScopedThreadRef;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
}) {
  const selection = useArtifactPanelSelection(props.threadRef);
  if (props.projectId === null) return null;
  return (
    <ArtifactsPage
      key={`${props.environmentId}:${props.projectId}:${selection.requestId}`}
      embedded
      initialEnvironmentId={props.environmentId}
      initialProjectId={props.projectId}
      {...(selection.path === null ? {} : { initialPath: selection.path })}
    />
  );
}
