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
import { Radio, RadioGroup } from "../../components/ui/radio-group";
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

interface PendingSetupRetry {
  readonly vaultId: string;
  readonly vaultName: string;
  readonly isConvert: boolean;
}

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
  const [importPreset, setImportPreset] = useState<MemoryVaultPreset>("generic");
  const [startInterview, setStartInterview] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [pendingSetup, setPendingSetup] = useState<PendingSetupRetry | null>(null);

  const projects = useAtomValue(environmentProjects.projectsAtom).filter(
    (project) => project.environmentId === props.environmentId && project.archivedAt == null,
  );
  const [selectedProjectId, setSelectedProjectId] = useState<ProjectId | null>(null);
  const effectiveProjectId =
    selectedProjectId !== null && projects.some((project) => project.id === selectedProjectId)
      ? selectedProjectId
      : (props.fallbackProjectId ?? projects[0]?.id ?? null);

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
  const selectedProjectTitle = projects.find((project) => project.id === effectiveProjectId)?.title;
  const importPresetLabel =
    importPreset === "para"
      ? gt("PARA (structured folders, intent search, and doctor checks)")
      : gt("Generic Markdown (universal links and search)");
  const scratchAvailable = scratchWorkspaceRootFor(props.environmentId) !== null;

  const resetForm = () => {
    setName("");
    setDescription("");
    setRootPath("");
    setErrorText(null);
    setPendingSetup(null);
    setSubmitting(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) resetForm();
    props.onOpenChange(nextOpen);
  };

  const launchSetupThread = async (target: PendingSetupRetry): Promise<boolean> => {
    let projectRef = null;
    if (scratchWorkspaceRootFor(props.environmentId) !== null) {
      const scratch = await openScratchProject(
        props.environmentId,
        m(msg("Could not open setup workspace on this server")),
      );
      if (scratch) projectRef = scopeProjectRef(scratch.environmentId, scratch.id);
    }
    if (projectRef === null && effectiveProjectId !== null) {
      projectRef = scopeProjectRef(props.environmentId, effectiveProjectId);
    }
    if (projectRef === null) {
      setPendingSetup(target);
      setErrorText(
        gt(
          "Vault was registered, but no project or scratch workspace is available on this server to open a setup thread.",
        ),
      );
      return false;
    }

    const prompt = target.isConvert
      ? `Read BOOTSTRAP.md in the imported Memory Vault "${target.vaultName}" using j5_vault_list and j5_vault_read, inventory the existing notes, and interview me one question per turn to reorganize it into PARA safely.`
      : `Read BOOTSTRAP.md and AGENTS.md in the new Memory Vault "${target.vaultName}" using j5_vault_list and j5_vault_read, then interview me one question per turn to set it up for my needs.`;

    const opened = await handleNewThread(projectRef, { prompt });
    if (opened === null) {
      setPendingSetup(target);
      setErrorText(
        gt("Vault was registered, but the setup thread could not be opened. Try again."),
      );
      return false;
    }

    const assigned = await setSetupState({
      environmentId: props.environmentId,
      input: {
        vaultId: target.vaultId,
        action: "assign",
        setupThreadId: opened.threadId,
      },
    });
    if (assigned._tag === "Failure") {
      if (!isAtomCommandInterrupted(assigned)) {
        const err = squashAtomCommandFailure(assigned);
        const message =
          thrownErrorMessage(err, m) ??
          gt("Vault was registered, but binding the setup thread failed. Try again.");
        setPendingSetup(target);
        setErrorText(message);
        // Also toast in case handleNewThread navigated away and unmounted the dialog.
        toastManager.add({
          type: "error",
          title: gt("Setup thread binding failed"),
          description: message,
        });
      }
      return false;
    }

    return true;
  };

  const handleSubmit = async () => {
    if (pendingSetup !== null) {
      setSubmitting(true);
      setErrorText(null);
      const ok = await launchSetupThread(pendingSetup);
      setSubmitting(false);
      if (ok) {
        resetForm();
        props.onOpenChange(false);
      }
      return;
    }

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

    if (wantsInterview) {
      const ok = await launchSetupThread({
        vaultId: createdVaultId,
        vaultName: trimmedName,
        isConvert: door === "import" && importMode === "convert_to_para",
      });
      if (!ok) {
        setSubmitting(false);
        return;
      }
    }

    resetForm();
    props.onOpenChange(false);
  };

  return (
    <>
      <Dialog open={props.open} onOpenChange={handleOpenChange}>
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
              <RadioGroup
                value={door}
                disabled={pendingSetup !== null}
                onValueChange={(value) => {
                  if (value === "para" || value === "blank" || value === "import") setDoor(value);
                }}
              >
                <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                  <Radio value="para" />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium text-foreground">
                      <T>Structured PARA Vault</T>
                    </span>
                    <span className="text-muted-foreground">
                      <T>
                        Recommended. Vendor-neutral PARA starter with ranked intent search,
                        structural doctor checks, and an agent setup interview.
                      </T>
                    </span>
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                  <Radio value="blank" />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium text-foreground">
                      <T>Blank Vault</T>
                    </span>
                    <span className="text-muted-foreground">
                      <T>
                        Minimal AGENTS.md and BOOTSTRAP.md with universal Markdown search and link
                        checks.
                      </T>
                    </span>
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                  <Radio value="import" />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium text-foreground">
                      <T>Import existing folder</T>
                    </span>
                    <span className="text-muted-foreground">
                      <T>
                        Attach a Markdown or Obsidian folder as-is, or add missing PARA folders
                        non-destructively and reorganize with an agent.
                      </T>
                    </span>
                  </span>
                </label>
              </RadioGroup>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium" htmlFor="j5-vault-name">
                  <T>Name</T>
                </label>
                <Input
                  id="j5-vault-name"
                  disabled={pendingSetup !== null}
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
                  disabled={pendingSetup !== null}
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
                      disabled={pendingSetup !== null}
                      value={rootPath}
                      onChange={(event) => setRootPath(event.currentTarget.value)}
                      placeholder={
                        door === "import"
                          ? gt("~/my-vault")
                          : gt("~/J5 Vaults/{slug}", { slug: slugPreview })
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pendingSetup !== null}
                    onClick={() => setPickerOpen(true)}
                  >
                    <FolderOpenIcon className="size-4" />
                    <T>Browse</T>
                  </Button>
                </div>
              </div>

              {door === "import" ? (
                <div className="flex flex-col gap-3 rounded-md border p-3">
                  <RadioGroup
                    value={importMode}
                    disabled={pendingSetup !== null}
                    onValueChange={(value) => {
                      if (value === "as_is" || value === "convert_to_para") setImportMode(value);
                    }}
                  >
                    <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                      <Radio value="as_is" />
                      <span className="flex flex-col gap-0.5">
                        <span className="font-medium text-foreground">
                          <T>Attach as-is</T>
                        </span>
                        <span className="text-muted-foreground">
                          <T>Leaves every existing file and folder untouched.</T>
                        </span>
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                      <Radio value="convert_to_para" />
                      <span className="flex flex-col gap-0.5">
                        <span className="font-medium text-foreground">
                          <T>Import and convert to PARA</T>
                        </span>
                        <span className="text-muted-foreground">
                          <T>
                            Never overwrites existing files. Adds missing PARA folders and a
                            migration BOOTSTRAP.md, then opens a setup thread to help reorganize.
                          </T>
                        </span>
                      </span>
                    </label>
                  </RadioGroup>

                  {importMode === "as_is" ? (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium">
                        <T>Search and doctor preset</T>
                      </span>
                      <Select
                        value={importPreset}
                        disabled={pendingSetup !== null}
                        onValueChange={(value) => {
                          if (value === "para" || value === "generic") setImportPreset(value);
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue>{importPresetLabel}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          <SelectItem value="generic">
                            <T>Generic Markdown (universal links and search)</T>
                          </SelectItem>
                          <SelectItem value="para">
                            <T>PARA (structured folders, intent search, and doctor checks)</T>
                          </SelectItem>
                        </SelectPopup>
                      </Select>
                    </div>
                  ) : null}
                </div>
              ) : (
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox
                    disabled={pendingSetup !== null}
                    checked={startInterview}
                    onCheckedChange={(checked) => setStartInterview(checked === true)}
                  />
                  <span>
                    <T>Open an agent setup interview thread right away</T>
                  </span>
                </label>
              )}

              {wantsInterview && !scratchAvailable && projects.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium">
                    <T>Project for setup thread</T>
                  </span>
                  <Select
                    value={effectiveProjectId ?? ""}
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
              onClick={() => handleOpenChange(false)}
            >
              {pendingSetup !== null ? <T>Done</T> : <T>Cancel</T>}
            </Button>
            <Button type="button" disabled={submitting} onClick={() => void handleSubmit()}>
              {submitting ? (
                <T>Working...</T>
              ) : pendingSetup !== null ? (
                <T>Retry setup thread</T>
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
