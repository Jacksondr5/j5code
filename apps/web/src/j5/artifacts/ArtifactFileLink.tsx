import { artifactPathFromWorkspaceRelativePath } from "@t3tools/client-runtime/j5/artifacts";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { fileLinkLabel } from "@t3tools/shared/fileLinks";

import { MarkdownFileLink } from "../../components/chat/MarkdownFileLink";
import type { MarkdownFileLinkMeta } from "../../markdown-links";
import { openArtifactSurface } from "./artifactPanelSelection";

/** The artifact a chat file link names, when it is an `artifacts/…` reference (case 33). */
export const artifactPathOfFileLink = (meta: MarkdownFileLinkMeta) =>
  artifactPathFromWorkspaceRelativePath(meta.workspaceRelativePath);

/**
 * A chat link to `artifacts/…` opens the project's artifact, not a workspace file: no editor,
 * reveal, browser or media actions, and its copied path is the logical one.
 */
export function ArtifactFileLink(props: {
  readonly artifactPath: string;
  readonly meta: MarkdownFileLinkMeta;
  readonly parentSuffixByPath: Parameters<typeof fileLinkLabel>[1];
  readonly copyMarkdown: string;
  readonly environmentId: EnvironmentId | null;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly theme: "light" | "dark";
  /** Opens the artifact where the thread's right panel isn't on screen. */
  readonly onOpenArtifact: ((artifactPath: string) => void) | undefined;
  readonly resolveDragPath: () => Promise<string>;
}) {
  const { artifactPath, meta, threadRef, onOpenArtifact } = props;
  const logicalPath = `artifacts/${artifactPath}`;
  const openInPanel = (path: string) => {
    if (onOpenArtifact) return onOpenArtifact(path);
    if (!threadRef) return;
    openArtifactSurface(threadRef, path);
  };
  return (
    <MarkdownFileLink
      environmentId={props.environmentId}
      href={meta.targetPath}
      targetPath={logicalPath}
      iconPath={logicalPath}
      workspaceRelativePath={null}
      panelPath={threadRef || onOpenArtifact ? artifactPath : null}
      line={meta.line}
      label={fileLinkLabel(
        {
          path: meta.filePath,
          ...(meta.line !== undefined ? { line: meta.line } : {}),
          ...(meta.column !== undefined ? { column: meta.column } : {}),
          ...(meta.endLine !== undefined ? { endLine: meta.endLine } : {}),
        },
        props.parentSuffixByPath,
      )}
      copyMarkdown={props.copyMarkdown}
      theme={props.theme}
      threadRef={threadRef}
      resolveDragPath={props.resolveDragPath}
      resolveCopyPaths={async () => ({ fullPath: logicalPath, relativePath: logicalPath })}
      onOpenInPanel={openInPanel}
      // No editor entry: an artifact has no `onOpen`, so the menu never shows this label.
      openInEditorMenuLabel=""
      artifact
    />
  );
}
