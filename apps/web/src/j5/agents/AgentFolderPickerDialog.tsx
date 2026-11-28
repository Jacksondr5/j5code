import {
  filterFilesystemBrowseEntries,
  getFilesystemBrowsePath,
} from "@t3tools/client-runtime/state/filesystem";
import { getAddProjectInitialQuery } from "@t3tools/client-runtime/operations/projects";
import { appendBrowsePathSegment } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CornerLeftUpIcon, FileTextIcon, FolderIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { useServerConfigs } from "../../state/entities";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { agentPersonaEnvironment } from "./agentPersonaAtoms";

/** Mirrors the platform mapping the command palette uses for path browsing. */
function browsePlatform(os: string | null | undefined): string {
  return os === "windows" ? "Win32" : os === "darwin" ? "MacIntel" : "Linux";
}

/**
 * Pick a folder, or a YAML file in `file` mode, on the environment's machine, not the
 * browser's, by walking the same server directory listing the add-project flow uses. The chosen
 * path is resolved and absolute, so `~` never reaches the library configuration or an import.
 */
export function AgentFolderPickerDialog(props: {
  readonly environmentId: EnvironmentId;
  /** Undefined reads as "this environment". */
  readonly environmentLabel: string | undefined;
  readonly mode?: "folder" | "file";
  readonly title: string;
  readonly confirmLabel: string;
  readonly onClose: () => void;
  readonly onSelect: (path: string) => void;
}) {
  const gt = useGT();
  const pickFile = props.mode === "file";
  const serverConfig = useServerConfigs().get(props.environmentId);
  const platform = browsePlatform(serverConfig?.environment.platform.os);
  const [pathInput, setPathInput] = useState(() =>
    getAddProjectInitialQuery(serverConfig?.settings.addProjectBaseDirectory),
  );
  // The dialog opens on the add-project base folder, often a whole projects tree; folder mode
  // chooses nothing until the person browses or types, so one click cannot import all of it.
  const [browsed, setBrowsed] = useState(false);
  const browseTo = (path: string) => {
    setBrowsed(true);
    setPathInput(path);
  };
  const browsePath = getFilesystemBrowsePath(pathInput, platform);
  const browseState = useEnvironmentQuery(
    browsePath.directoryPath.length === 0
      ? null
      : filesystemEnvironment.browse({
          environmentId: props.environmentId,
          input: { partialPath: browsePath.directoryPath },
        }),
  );
  const { visibleEntries, exactEntry } = filterFilesystemBrowseEntries(
    browseState.data?.entries ?? [],
    browsePath.filterQuery,
  );
  const listedDirectory = browseState.data?.parentPath ?? null;
  const fileState = useEnvironmentQuery(
    !pickFile || listedDirectory === null
      ? null
      : agentPersonaEnvironment.listImportFiles({
          environmentId: props.environmentId,
          input: { directory: listedDirectory },
        }),
  );
  const files = filterFilesystemBrowseEntries(fileState.data?.files ?? [], browsePath.filterQuery);
  // A typed name that matches a listed entry selects it. Folder mode falls back to the listed
  // directory; file mode needs a file.
  const selection = pickFile
    ? (files.exactEntry?.fullPath ?? null)
    : browsed
      ? (exactEntry?.fullPath ?? listedDirectory)
      : null;
  const error = browseState.error ?? (pickFile ? fileState.error : null);

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogPopup className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>
            {props.environmentLabel === undefined
              ? pickFile
                ? gt("Files on this environment. Open folders to browse, then choose a YAML file.")
                : gt(
                    "Folders on this environment. Open a folder to browse into it, then choose it.",
                  )
              : pickFile
                ? gt("Files on {environment}. Open folders to browse, then choose a YAML file.", {
                    environment: props.environmentLabel,
                  })
                : gt("Folders on {environment}. Open a folder to browse into it, then choose it.", {
                    environment: props.environmentLabel,
                  })}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Input
            value={pathInput}
            aria-label={pickFile ? gt("File path") : gt("Folder path")}
            font="mono"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => browseTo(event.target.value)}
          />
          <div
            role="listbox"
            aria-label={pickFile ? gt("Folders and files") : gt("Folders")}
            className="max-h-72 overflow-y-auto rounded-md border border-border"
          >
            {browsePath.canBrowseUp && browsePath.parentPath ? (
              <button
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent"
                onClick={() => browseTo(browsePath.parentPath!)}
              >
                <CornerLeftUpIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                ..
              </button>
            ) : null}
            {error ? (
              <p className="px-3 py-2 text-sm text-destructive-foreground">{error}</p>
            ) : (browseState.isPending && browseState.data === null) ||
              (fileState.isPending && fileState.data === null) ? (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                <T>Reading folders…</T>
              </p>
            ) : visibleEntries.length === 0 && files.visibleEntries.length === 0 ? (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                {pickFile ? gt("No subfolders or YAML files.") : gt("No subfolders.")}
              </p>
            ) : (
              <>
                {visibleEntries.map((entry) => (
                  <button
                    key={entry.fullPath}
                    type="button"
                    role="option"
                    aria-selected={entry.fullPath === selection}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent aria-selected:bg-accent/60"
                    onClick={() =>
                      browseTo(appendBrowsePathSegment(browsePath.directoryPath, entry.name))
                    }
                  >
                    <FolderIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                    <span className="truncate">{entry.name}</span>
                  </button>
                ))}
                {files.visibleEntries.map((entry) => (
                  <button
                    key={entry.fullPath}
                    type="button"
                    role="option"
                    aria-selected={entry.fullPath === selection}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent aria-selected:bg-accent/60"
                    onClick={() => browseTo(`${browsePath.directoryPath}${entry.name}`)}
                  >
                    <FileTextIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                    <span className="truncate">{entry.name}</span>
                  </button>
                ))}
              </>
            )}
          </div>
          <p className="break-all font-mono text-xs text-muted-foreground">
            {selection ??
              (pickFile ? gt("Choose a YAML file.") : gt("Open a folder or enter its path."))}
          </p>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={selection === null}
            onClick={() => selection && props.onSelect(selection)}
          >
            {props.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
