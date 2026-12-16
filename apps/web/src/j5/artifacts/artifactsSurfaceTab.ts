import { msg, type useMessages } from "gt-react";
import { FolderArchive } from "lucide-react";

type Messages = ReturnType<typeof useMessages>;

/** A host that passes neither prop still lists Artifacts, disabled, as every other surface is. */
interface ArtifactsSurfaceHost {
  readonly onAddArtifacts?: (() => void) | undefined;
  readonly artifactsAvailable?: boolean | undefined;
}

export const ARTIFACTS_SURFACE_TITLE = msg("Artifacts");
export const ArtifactsSurfaceIcon = FolderArchive;

const noop = () => undefined;

/** The "+" menu's Artifacts entry. */
export function artifactsSurfaceAction(host: ArtifactsSurfaceHost, messages: Messages) {
  return {
    label: ARTIFACTS_SURFACE_TITLE,
    icon: FolderArchive,
    shortcut: "R",
    available: host.artifactsAvailable === true,
    disabledReason: messages(msg("Artifacts are only available when a project is open.")),
    onClick: host.onAddArtifacts ?? noop,
  };
}

/** The empty panel's Artifacts entry. */
export function artifactsEmptyStateAction(host: ArtifactsSurfaceHost, messages: Messages) {
  return {
    label: ARTIFACTS_SURFACE_TITLE,
    description: msg("Browse generated planning documents."),
    icon: FolderArchive,
    shortcut: "R",
    available: host.artifactsAvailable === true,
    disabledReason: messages(msg("Available when a project is open.")),
    onClick: host.onAddArtifacts ?? noop,
  };
}
