import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import {
  suggestMemoryVaultSlug,
  type MemoryVaultAttachMode,
  type MemoryVaultPreset,
} from "@t3tools/contracts/j5";
import { useAtomValue } from "@effect/atom-react";
import { FolderOpenIcon } from "lucide-react";
import { msg, T, useGT, Var } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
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
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useScratchProject } from "../../hooks/useScratchProject";
import { m } from "../../i18n/messages";
import { environmentProjects } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { AgentFolderPickerDialog } from "../agents/AgentFolderPickerDialog";
import { j5Environment } from "../state";

type CreateDoor = "para" | "blank" | "import";

export function MemoryVaultCreateDialog(props: {
  readonly open: boolean;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string | undefined;
  readonly fallbackProjectId?: ProjectId | null | undefined;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const [door, setDoor] = useState<CreateDoor>("para");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [rootPath, setRootPath] = useState("");
  const [importMode, setImportMode] = useState<MemoryVaultAttachMode>("as_is");
  const [importPreset, setImportPreset] = useState<MemoryVaultPreset>("para");
  const [startInterview, setStartInterview] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const projects = useAtomValue(environmentProjects.projectsAtom).filter(
    (project) => project.environmentId === props.environmentId && project.archivedAt == null,
  );
  const [selectedProjectId, setSelectedProjectId] = useState<ProjectId | null>(
    props.fallbackProjectId ?? projects[0]?.id ?? null,
  );

  const { scratchWorkspaceRootFor, openScratchProject } = useScratchProject();
  const handleNewThread = useNewThreadHandler();
  const createVault = useAtomCommand(j5Environment.createMemoryVault, { reportFailure: false });
  const attachVault = useAtomCommand(j5Environment.attachMemoryVault, { reportFailure: false });
  const setSetupState = useAtomCommand(j5Environment.setMemoryVaultSetupState, {
    reportFailure: false,
  });

  const slugPreview = suggestMemoryVaultSlug(name.trim()) ?? "my-vault";
  const wantsInterview =
    door === "para" || door === "blank" ? startInterview : importMode === "convert_to_para";
  const selectedProjectTitle =
    projects.find((project) => project.id === selectedProjectId)?.title ?? projects[0]?.title;
  const importPresetLabel =
    importPreset === "para"
      ? gt("PARA (fh-memory rules and intent search)")
      : gt("Generic Markdown (universal links and search)");

  const resetForm = () => {
    setName("");
    setDescription("");
    setRootPath("");
    setErrorText(null);
    setSubmitting(false);
  };

  const resolveSetupProjectRef = async () => {
    // Open scratch on the selected vault's server (never preferring primary server blindly).
    if (scratchWorkspaceRootFor(props.environmentId) !== null) {
      const scratch = await openScratchProject(
        props.environmentId,
        m(msg("Could not open setup workspace on this server")),
      );
      if (scratch) return scopeProjectRef(scratch.environmentId, scratch.id);
    }
    const fallback = selectedProjectId ?? props.fallbackProjectId ?? projects[0]?.id ?? null;
    return fallback ? scopeProjectRef(props.environmentId, fallback) : null;
  };

  const handleSubmit = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorText(gt("Enter a vault name."));
      return;
    }
    if (door === "import" && rootPath.trim().length === 0) {
      setErrorText(gt("Choose the folder to import."));
      return;
    }

    setSubmitting(true);
    setErrorText(null);

    try {
      let createdVaultId: string;

      if (door === "import") {
        const result = await attachVault({
          environmentId: props.environmentId,
          input: {
            name: trimmedName,
            ...(description.trim() ? { description: description.trim() } : {}),
            rootPath: rootPath.trim(),
            preset: importMode === "convert_to_para" ? "para" : importPreset,
            mode: importMode,
          },
        });
        if (result._tag === "Failure") {
          if (!isAtomCommandInterrupted(result)) {
            const err = squashAtomCommandFailure(result);
            setErrorText(thrownErrorMessage(err, m) ?? gt("Could not import Memory Vault."));
          }
          setSubmitting(false);
          return;
        }
        createdVaultId = result.value.vault.vaultId;
        toastManager.add({
          type: "success",
          title:
            importMode === "convert_to_para"
              ? gt("Imported {name} for PARA migration", { name: trimmedName })
              : gt("Attached Memory Vault {name}", { name: trimmedName }),
        });
      } else {
        const result = await createVault({
          environmentId: props.environmentId,
          input: {
            name: trimmedName,
            ...(description.trim() ? { description: description.trim() } : {}),
            starter: door,
            ...(rootPath.trim() ? { rootPath: rootPath.trim() } : {}),
          },
        });
        if (result._tag === "Failure") {
          if (!isAtomCommandInterrupted(result)) {
            const err = squashAtomCommandFailure(result);
            setErrorText(thrownErrorMessage(err, m) ?? gt("Could not create Memory Vault."));
          }
          setSubmitting(false);
          return;
        }
        createdVaultId = result.value.vault.vaultId;
        toastManager.add({
          type: "success",
          title: gt("Created Memory Vault {name}", { name: trimmedName }),
        });
      }

      resetForm();
      props.onOpenChange(false);

      if (wantsInterview) {
        const projectRef = await resolveSetupProjectRef();
        if (projectRef !== null) {
          const prompt =
            door === "import" && importMode === "convert_to_para"
              ? gt(
                  'Read BOOTSTRAP.md in the imported Memory Vault "{name}" using j5_vault_list and j5_vault_read, inventory the existing notes, and interview me one question per turn to reorganize it into PARA (fh-memory structure) safely.',
                  { name: trimmedName },
                )
              : gt(
                  'Read BOOTSTRAP.md and AGENTS.md in the new Memory Vault "{name}" using j5_vault_list and j5_vault_read, then interview me one question per turn to set it up for my needs.',
                  { name: trimmedName },
                );
          const opened = await handleNewThread(projectRef, { prompt });
          if (opened) {
            await setSetupState({
              environmentId: props.environmentId,
              input: {
                vaultId: createdVaultId,
                action: "assign",
                setupThreadId: opened.threadId,
              },
            });
          }
        }
      }
    } catch (error) {
      setErrorText(thrownErrorMessage(error, m) ?? gt("Memory Vault operation failed."));
      setSubmitting(false);
    }
  };

  return (
    <>
      <Dialog open={props.open} onOpenChange={props.onOpenChange}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              <T>New or import Memory Vault</T>
            </DialogTitle>
            <DialogDescription>
              {props.environmentLabel ? (
                <T>
                  Stored as plain Markdown and Git on <Var>{props.environmentLabel}</Var>.
                </T>
              ) : (
                <T>Stored as plain Markdown and Git on this server.</T>
              )}
            </DialogDescription>
          </DialogHeader>

          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={door === "para" ? "default" : "outline"}
                  onClick={() => setDoor("para")}
                >
                  <T>Structured PARA Vault</T>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={door === "blank" ? "default" : "outline"}
                  onClick={() => setDoor("blank")}
                >
                  <T>Blank Vault</T>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={door === "import" ? "default" : "outline"}
                  onClick={() => setDoor("import")}
                >
                  <T>Import existing folder</T>
                </Button>
              </div>

              <p className="text-xs text-muted-foreground">
                {door === "para" ? (
                  <T>
                    Recommended. Creates a vendor-neutral PARA vault (fh-memory structure) with
                    ranked intent search, structural doctor checks, and an agent setup interview.
                  </T>
                ) : door === "blank" ? (
                  <T>
                    Starts with a minimal AGENTS.md and BOOTSTRAP.md using universal Markdown search
                    and link validation.
                  </T>
                ) : (
                  <T>
                    Attach an existing Markdown, Obsidian, or fh-memory folder as-is, or add missing
                    PARA scaffolding non-destructively and let an agent help reorganize it.
                  </T>
                )}
              </p>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium" htmlFor="j5-vault-name">
                  <T>Name</T>
                </label>
                <Input
                  id="j5-vault-name"
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                  placeholder={gt("Engineering Memory")}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium" htmlFor="j5-vault-desc">
                  <T>Short description (shown to agents)</T>
                </label>
                <Input
                  id="j5-vault-desc"
                  value={description}
                  onChange={(event) => setDescription(event.currentTarget.value)}
                  placeholder={gt("Project synthesis, decisions, and daily focus")}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium" htmlFor="j5-vault-path">
                  {door === "import" ? <T>Existing folder path</T> : <T>Folder path (optional)</T>}
                </label>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Input
                      id="j5-vault-path"
                      value={rootPath}
                      onChange={(event) => setRootPath(event.currentTarget.value)}
                      placeholder={
                        door === "import"
                          ? gt("~/fh-memory")
                          : gt("~/J5 Vaults/{slug}", { slug: slugPreview })
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setPickerOpen(true)}
                  >
                    <FolderOpenIcon className="size-4" />
                    <T>Browse</T>
                  </Button>
                </div>
              </div>

              {door === "import" ? (
                <div className="flex flex-col gap-3 rounded-md border p-3">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium">
                      <T>Import mode</T>
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={importMode === "as_is" ? "default" : "outline"}
                        onClick={() => setImportMode("as_is")}
                      >
                        <T>Attach as-is</T>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={importMode === "convert_to_para" ? "default" : "outline"}
                        onClick={() => setImportMode("convert_to_para")}
                      >
                        <T>Import and convert to PARA (fh-memory)</T>
                      </Button>
                    </div>
                  </div>

                  {importMode === "as_is" ? (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium">
                        <T>Search and doctor preset</T>
                      </span>
                      <Select
                        value={importPreset}
                        onValueChange={(value) => {
                          if (value === "para" || value === "generic") setImportPreset(value);
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue>{importPresetLabel}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          <SelectItem value="para">
                            <T>PARA (fh-memory rules and intent search)</T>
                          </SelectItem>
                          <SelectItem value="generic">
                            <T>Generic Markdown (universal links and search)</T>
                          </SelectItem>
                        </SelectPopup>
                      </Select>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      <T>
                        Existing files are never overwritten. Missing PARA folders and a migration
                        BOOTSTRAP.md are added, and an agent setup thread opens to help reorganize
                        your notes.
                      </T>
                    </p>
                  )}
                </div>
              ) : (
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox
                    checked={startInterview}
                    onCheckedChange={(checked) => setStartInterview(checked === true)}
                  />
                  <span>
                    <T>Open an agent setup interview thread right away</T>
                  </span>
                </label>
              )}

              {wantsInterview &&
              scratchWorkspaceRootFor(props.environmentId) === null &&
              projects.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium">
                    <T>Project for setup thread (scratch unavailable on this server)</T>
                  </span>
                  <Select
                    value={selectedProjectId ?? ""}
                    onValueChange={(value) =>
                      setSelectedProjectId((value || null) as ProjectId | null)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue>{selectedProjectTitle ?? gt("Select project")}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {projects.map((project) => (
                        <SelectItem key={project.id} value={project.id}>
                          {project.title}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : null}

              {errorText ? (
                <p role="alert" className="text-xs text-destructive">
                  {errorText}
                </p>
              ) : null}
            </div>
          </DialogPanel>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={submitting}
              onClick={() => props.onOpenChange(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button type="button" disabled={submitting} onClick={() => void handleSubmit()}>
              {submitting ? (
                <T>Working...</T>
              ) : door === "import" ? (
                importMode === "convert_to_para" ? (
                  <T>Import and start migration</T>
                ) : (
                  <T>Attach vault</T>
                )
              ) : (
                <T>Create vault</T>
              )}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      {pickerOpen ? (
        <AgentFolderPickerDialog
          environmentId={props.environmentId}
          environmentLabel={props.environmentLabel}
          mode="folder"
          title={
            door === "import"
              ? gt("Select existing Memory Vault folder")
              : gt("Select destination folder")
          }
          confirmLabel={gt("Use folder")}
          onClose={() => setPickerOpen(false)}
          onSelect={(selected) => {
            setRootPath(selected);
            setPickerOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
