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
import { useNavigate } from "@tanstack/react-router";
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
import { useScratchProject } from "../../hooks/useScratchProject";
import { m } from "../../i18n/messages";
import { newThreadId } from "../../lib/utils";
import { environmentProjects } from "../../state/projects";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { AgentFolderPickerDialog } from "../agents/AgentFolderPickerDialog";
import { j5Environment } from "../state";
import { startVaultSetupThread } from "./startVaultSetupThread";

type CreateDoor = "para" | "blank" | "import";

export function MemoryVaultCreateDialog(props: {
  readonly open: boolean;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string | undefined;
  readonly fallbackProjectId?: ProjectId | null | undefined;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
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

  const projects = useAtomValue(environmentProjects.projectsAtom).filter(
    (project) => project.environmentId === props.environmentId && project.archivedAt == null,
  );
  const [selectedProjectId, setSelectedProjectId] = useState<ProjectId | null>(null);
  const effectiveProjectId =
    selectedProjectId !== null && projects.some((project) => project.id === selectedProjectId)
      ? selectedProjectId
      : (props.fallbackProjectId ?? projects[0]?.id ?? null);

  const { scratchWorkspaceRootFor, openScratchProject } = useScratchProject();
  const createVault = useAtomCommand(j5Environment.createMemoryVault, { reportFailure: false });
  const attachVault = useAtomCommand(j5Environment.attachMemoryVault, { reportFailure: false });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });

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
    setSubmitting(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) resetForm();
    props.onOpenChange(nextOpen);
  };

  const resolveSetupProjectId = async (): Promise<ProjectId | null> => {
    if (scratchWorkspaceRootFor(props.environmentId) !== null) {
      const scratch = await openScratchProject(
        props.environmentId,
        m(msg("Could not open setup workspace on this server")),
      );
      if (scratch) return scratch.id;
    }
    return effectiveProjectId;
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

    const setupProjectId = wantsInterview ? await resolveSetupProjectId() : null;
    const initialThreadId = wantsInterview && setupProjectId !== null ? newThreadId() : undefined;

    if (door === "import") {
      const result = await attachVault({
        environmentId: props.environmentId,
        input: {
          name: trimmedName,
          ...(description.trim() ? { description: description.trim() } : {}),
          rootPath: rootPath.trim(),
          preset: importMode === "convert_to_para" ? "para" : importPreset,
          mode: importMode,
          ...(initialThreadId !== undefined ? { initialThreadId } : {}),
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
          ...(initialThreadId !== undefined ? { initialThreadId } : {}),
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
      toastManager.add({
        type: "success",
        title: gt("Created Memory Vault {name}", { name: trimmedName }),
      });
    }

    if (wantsInterview) {
      if (setupProjectId === null || initialThreadId === undefined) {
        toastManager.add({
          type: "info",
          title: gt("Setup interview not started"),
          description: gt(
            "No project or scratch workspace is available on this server. You can start a setup interview later from Settings.",
          ),
        });
      } else {
        const started = await startVaultSetupThread({
          environmentId: props.environmentId,
          projectId: setupProjectId,
          threadId: initialThreadId,
          vaultName: trimmedName,
          isConvert: door === "import" && importMode === "convert_to_para",
          startTurn: (args) => startTurn(args),
          navigate: (opts) => navigate(opts),
        });
        if (!started.ok) {
          toastManager.add({
            type: "error",
            title: gt("Could not start setup interview"),
            description: started.errorMessage,
          });
        }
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
                          ? gt("~/my-vault")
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
                  <RadioGroup
                    value={importMode}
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
                            migration BOOTSTRAP.md, then starts a setup interview to help
                            reorganize.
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
                    checked={startInterview}
                    onCheckedChange={(checked) => setStartInterview(checked === true)}
                  />
                  <span>
                    <T>Start an agent setup interview right away</T>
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
