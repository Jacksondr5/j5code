import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type {
  MemoryVaultBindingMode,
  MemoryVaultGrantReachPreview,
  MemoryVaultPreset,
  MemoryVaultRecord,
} from "@t3tools/contracts/j5";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { FolderOpenIcon, PlusIcon, RefreshCwIcon, UnlinkIcon } from "lucide-react";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "../../components/settings/settingsLayout";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { isElectron } from "../../env";
import { useComposerDraftStore } from "../../composerDraftStore";
import { m } from "../../i18n/messages";
import { readLocalApi } from "../../localApi";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { environmentProjects } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useConnectionAccess, useOwnedEnvironmentIds } from "../sharing/access";
import { j5Environment } from "../state";
import { MemoryVaultCreateDialog } from "./MemoryVaultCreateDialog";

export function MemoryVaultSettingsPage() {
  const gt = useGT();
  const { environments: connected } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const owned = useOwnedEnvironmentIds();
  const ownedEnvs = connected.filter((env) => owned.has(env.environmentId));
  const [selectedEnvId, setSelectedEnvId] = useState<EnvironmentId | null>(
    () =>
      ownedEnvs.find((e) => e.environmentId === primaryEnvironmentId)?.environmentId ??
      ownedEnvs[0]?.environmentId ??
      null,
  );
  const activeEnv =
    ownedEnvs.find((e) => e.environmentId === selectedEnvId) ?? ownedEnvs[0] ?? null;

  return (
    <SettingsPageContainer>
      {activeEnv === null ? (
        <SettingsSection title={gt("Memory Vaults")} id="memory-vaults">
          <SettingsRow
            title={gt("Owner access required")}
            description={gt(
              "Connect as a server Owner to create, import, or configure Memory Vaults.",
            )}
          />
        </SettingsSection>
      ) : (
        <EnvironmentMemoryVaultSettings
          key={activeEnv.environmentId}
          environmentId={activeEnv.environmentId}
          environmentLabel={activeEnv.label}
          isLocalDesktopEnv={isElectron && activeEnv.environmentId === primaryEnvironmentId}
          ownedEnvs={ownedEnvs}
          onSelectEnv={setSelectedEnvId}
        />
      )}
    </SettingsPageContainer>
  );
}

function EnvironmentMemoryVaultSettings(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly isLocalDesktopEnv: boolean;
  readonly ownedEnvs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly onSelectEnv: (id: EnvironmentId) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const access = useConnectionAccess(props.environmentId);
  const [createOpen, setCreateOpen] = useState(false);
  const [detachTarget, setDetachTarget] = useState<MemoryVaultRecord | null>(null);
  const [pendingProjectGrant, setPendingProjectGrant] = useState<{
    readonly vaultId: string;
    readonly vaultName: string;
    readonly projectId: string;
    readonly projectName: string;
    readonly mode: "read" | "read_write";
    readonly preview: MemoryVaultGrantReachPreview;
  } | null>(null);

  const listQuery = useEnvironmentQuery(
    j5Environment.memoryVaultsList({ environmentId: props.environmentId, input: {} }),
  );
  const projects = useAtomValue(environmentProjects.projectsAtom).filter(
    (project) => project.environmentId === props.environmentId && project.archivedAt == null,
  );

  const updateVault = useAtomCommand(j5Environment.updateMemoryVault, { reportFailure: false });
  const detachVault = useAtomCommand(j5Environment.detachMemoryVault, { reportFailure: false });
  const setBinding = useAtomCommand(j5Environment.setMemoryVaultBinding, { reportFailure: false });
  const previewReach = useAtomCommand(j5Environment.previewMemoryVaultReach, {
    reportFailure: false,
  });
  const validateVault = useAtomCommand(j5Environment.validateMemoryVault, { reportFailure: false });
  const setSetupState = useAtomCommand(j5Environment.setMemoryVaultSetupState, {
    reportFailure: false,
  });

  const vaults = listQuery.data?.vaults ?? [];
  const bindings = listQuery.data?.bindings ?? [];

  const handlePresetChange = async (vaultId: string, preset: MemoryVaultPreset) => {
    const result = await updateVault({
      environmentId: props.environmentId,
      input: { vaultId, preset },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt("Could not update preset"),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      });
    }
  };

  const applyBinding = async (
    vaultId: string,
    scopeKind: "server" | "project",
    scopeId: string,
    mode: MemoryVaultBindingMode,
  ) => {
    const result = await setBinding({
      environmentId: props.environmentId,
      input: { vaultId, scopeKind, scopeId, mode },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt("Could not save vault binding"),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      });
    }
    setPendingProjectGrant(null);
  };

  const handleProjectBinding = async (
    vault: MemoryVaultRecord,
    projectId: string,
    projectName: string,
    mode: MemoryVaultBindingMode,
  ) => {
    if (mode === "read" || mode === "read_write") {
      const reach = await previewReach({
        environmentId: props.environmentId,
        input: { scopeKind: "project", scopeId: projectId },
      });
      if (reach._tag === "Success") {
        const others = reach.value.affectedPeople.filter(
          (p) => access?.kind !== "person" || p.personId !== access.personId,
        );
        if (others.length > 0) {
          setPendingProjectGrant({
            vaultId: vault.vaultId,
            vaultName: vault.name,
            projectId,
            projectName,
            mode,
            preview: { ...reach.value, affectedPeople: others },
          });
          return;
        }
      }
    }
    await applyBinding(vault.vaultId, "project", projectId, mode);
  };

  const handleDetach = async (vault: MemoryVaultRecord) => {
    const result = await detachVault({
      environmentId: props.environmentId,
      input: { vaultId: vault.vaultId },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt("Could not detach vault"),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      });
    } else if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: gt("Detached {name} (files untouched on disk)", { name: vault.name }),
      });
    }
    setDetachTarget(null);
  };

  const handleOpenFolder = (rootPath: string) => {
    const api = readLocalApi();
    if (!api) return;
    void api.shell.openExternal(`file://${encodeURI(rootPath)}`);
  };

  const handleResumeSetup = (setupThreadId: ThreadId) => {
    const threadRef = scopeThreadRef(props.environmentId, setupThreadId);
    const store = useComposerDraftStore.getState();
    const draft = store.getDraftSessionByRef(threadRef);
    const draftId = store.getDraftIdByRef(threadRef);
    if (draft && draft.promotedTo == null && draftId !== null) {
      void navigate({
        to: "/draft/$draftId",
        params: { draftId },
      });
    } else {
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: props.environmentId, threadId: setupThreadId },
      });
    }
  };

  return (
    <>
      <SettingsSection title={gt("Memory Vaults")} id="memory-vaults">
        {props.ownedEnvs.length > 1 ? (
          <SettingsRow
            title={gt("Server")}
            description={gt("Each Memory Vault lives on one server.")}
          >
            <Select
              value={props.environmentId}
              onValueChange={(value) => {
                if (value) props.onSelectEnv(value as EnvironmentId);
              }}
            >
              <SelectTrigger>
                <SelectValue>{props.environmentLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {props.ownedEnvs.map((env) => (
                  <SelectItem key={env.environmentId} value={env.environmentId}>
                    {env.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </SettingsRow>
        ) : null}

        <SettingsRow
          title={gt("Add a Memory Vault")}
          description={gt(
            "Create a Structured PARA Vault, a Blank Vault, or import an existing folder (as-is or convert to PARA).",
          )}
        >
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
            <PlusIcon className="size-4" />
            <T>New or import vault</T>
          </Button>
        </SettingsRow>

        {listQuery.error ? (
          <SettingsRow title={gt("Unavailable")} description={listQuery.error} />
        ) : null}

        {vaults.length === 0 && !listQuery.error ? (
          <SettingsRow
            title={gt("No Memory Vaults yet")}
            description={gt(
              "Create or import a vault to give durable agents long-lived Markdown operating memory.",
            )}
          />
        ) : null}

        {vaults.map((vault) => {
          const serverBinding = bindings.find(
            (b) => b.vaultId === vault.vaultId && b.scopeKind === "server",
          );
          const serverMode: MemoryVaultBindingMode = serverBinding?.accessMode ?? "inherit";
          return (
            <div key={vault.vaultId} className="flex flex-col gap-3 rounded-lg border p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-semibold">{vault.name}</h4>
                    <Badge variant="outline" size="sm">
                      {vault.preset === "para" ? "PARA" : gt("Generic")}
                    </Badge>
                    {vault.missingOnDisk ? (
                      <Badge variant="destructive" size="sm">
                        <T>Missing on disk</T>
                      </Badge>
                    ) : null}
                    {vault.setupThreadId ? (
                      <Badge variant="secondary" size="sm">
                        <T>Setup open</T>
                      </Badge>
                    ) : null}
                  </div>
                  {vault.description ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">{vault.description}</p>
                  ) : null}
                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                    {props.environmentLabel}: {vault.rootPath}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {props.isLocalDesktopEnv ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => handleOpenFolder(vault.rootPath)}
                    >
                      <FolderOpenIcon className="size-3.5" />
                      <T>Open folder</T>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      void validateVault({
                        environmentId: props.environmentId,
                        input: { vaultId: vault.vaultId },
                      })
                    }
                  >
                    <RefreshCwIcon className="size-3.5" />
                    <T>Run doctor</T>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setDetachTarget(vault)}
                  >
                    <UnlinkIcon className="size-3.5" />
                    <T>Detach</T>
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <span>
                    <T>Preset:</T>
                  </span>
                  <Select
                    value={vault.preset}
                    onValueChange={(value) => {
                      if (value === "para" || value === "generic") {
                        void handlePresetChange(vault.vaultId, value);
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue>
                        {vault.preset === "para" ? gt("PARA (fh-memory)") : gt("Generic Markdown")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="para">
                        <T>PARA (fh-memory)</T>
                      </SelectItem>
                      <SelectItem value="generic">
                        <T>Generic Markdown</T>
                      </SelectItem>
                    </SelectPopup>
                  </Select>
                </div>

                {vault.gitStatus.available && vault.gitStatus.uncommittedCount !== null ? (
                  <span>
                    <T>
                      Git (<Var>{vault.gitStatus.branch ?? "HEAD"}</Var>):{" "}
                      <Var>{vault.gitStatus.uncommittedCount}</Var> uncommitted
                    </T>
                  </span>
                ) : (
                  <span>
                    <T>Git: unavailable</T>
                  </span>
                )}

                {vault.lastDoctorAt ? (
                  <span>
                    <T>
                      Last checked <Var>{vault.lastDoctorAt.slice(0, 16).replace("T", " ")}</Var> (
                      <Var>{vault.lastDoctor?.errors.length ?? 0}</Var> errors,{" "}
                      <Var>{vault.lastDoctor?.warnings.length ?? 0}</Var> warnings)
                    </T>
                  </span>
                ) : null}

                {vault.setupThreadId ? (
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => handleResumeSetup(vault.setupThreadId!)}
                    >
                      <T>Resume</T>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        void setSetupState({
                          environmentId: props.environmentId,
                          input: { vaultId: vault.vaultId, action: "finish" },
                        })
                      }
                    >
                      <T>Finish setup</T>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        void setSetupState({
                          environmentId: props.environmentId,
                          input: { vaultId: vault.vaultId, action: "dismiss" },
                        })
                      }
                    >
                      <T>Dismiss</T>
                    </Button>
                  </div>
                ) : null}
              </div>

              {vault.lastDoctor && vault.lastDoctor.errors.length > 0 ? (
                <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-xs">
                  <div className="font-medium text-destructive">
                    <T>Doctor errors</T>
                  </div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {vault.lastDoctor.errors.slice(0, 8).map((issue, idx) => (
                      // oxlint-disable-next-line react/no-array-index-key -- doctor issues may repeat file+check
                      <li key={`${issue.check}:${issue.file}:${idx}`}>
                        <code>{issue.file}</code>: {issue.message}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="flex flex-col gap-2 border-t pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium">
                    <T>Server default</T>
                  </span>
                  <div className="flex gap-1">
                    {(["inherit", "off", "read", "read_write"] as const).map((mode) => (
                      <Button
                        key={mode}
                        type="button"
                        size="xs"
                        variant={serverMode === mode ? "default" : "outline"}
                        onClick={() => void applyBinding(vault.vaultId, "server", "server", mode)}
                      >
                        {mode === "inherit"
                          ? gt("Unset")
                          : mode === "off"
                            ? gt("Off")
                            : mode === "read"
                              ? gt("Read")
                              : gt("R/W")}
                      </Button>
                    ))}
                  </div>
                </div>

                {projects.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">
                      <T>Project defaults</T>
                    </span>
                    {projects.map((project) => {
                      const projBinding = bindings.find(
                        (b) =>
                          b.vaultId === vault.vaultId &&
                          b.scopeKind === "project" &&
                          b.scopeId === project.id,
                      );
                      const projMode: MemoryVaultBindingMode = projBinding?.accessMode ?? "inherit";
                      return (
                        <div
                          key={project.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <span className="truncate">{project.title}</span>
                          <div className="flex gap-1">
                            {(["inherit", "off", "read", "read_write"] as const).map((mode) => (
                              <Button
                                key={mode}
                                type="button"
                                size="xs"
                                variant={projMode === mode ? "default" : "outline"}
                                onClick={() =>
                                  void handleProjectBinding(vault, project.id, project.title, mode)
                                }
                              >
                                {mode === "inherit"
                                  ? gt("Inherit")
                                  : mode === "off"
                                    ? gt("Off")
                                    : mode === "read"
                                      ? gt("Read")
                                      : gt("R/W")}
                              </Button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </SettingsSection>

      <MemoryVaultCreateDialog
        open={createOpen}
        environmentId={props.environmentId}
        environmentLabel={props.environmentLabel}
        onOpenChange={setCreateOpen}
      />

      <Dialog open={detachTarget !== null} onOpenChange={(open) => !open && setDetachTarget(null)}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              <T>
                Detach <Var>{detachTarget?.name ?? ""}</Var>?
              </T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Detaching removes this vault and its bindings from J5 Code. Every file and Git
                commit stays untouched on disk, and you can attach the folder again anytime.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setDetachTarget(null)}>
              <T>Cancel</T>
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => detachTarget && void handleDetach(detachTarget)}
            >
              <T>Detach vault</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <Dialog
        open={pendingProjectGrant !== null}
        onOpenChange={(open) => !open && setPendingProjectGrant(null)}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              <T>
                Enable <Var>{pendingProjectGrant?.vaultName ?? ""}</Var> on{" "}
                <Var>{pendingProjectGrant?.projectName ?? ""}</Var>?
              </T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Other people reach this project (including descendants):{" "}
                <Var>
                  {pendingProjectGrant?.preview.affectedPeople
                    .map((p) => `${p.displayName ?? p.personId} (${p.level})`)
                    .join(", ") ?? ""}
                </Var>
                . Future threads and children inherit access, and turning a vault off later stops
                future tool calls without recalling already-shared chat text.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setPendingProjectGrant(null)}>
              <T>Cancel</T>
            </Button>
            <Button
              type="button"
              onClick={() =>
                pendingProjectGrant &&
                void applyBinding(
                  pendingProjectGrant.vaultId,
                  "project",
                  pendingProjectGrant.projectId,
                  pendingProjectGrant.mode,
                )
              }
            >
              <T>Enable</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
