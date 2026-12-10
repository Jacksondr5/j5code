import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { LIBRARY_FOR_OWNERS } from "@t3tools/client-runtime/j5/sharing";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type {
  MemoryVaultBindingMode,
  MemoryVaultGrantReachPreview,
  MemoryVaultPreset,
  MemoryVaultRecord,
  MemoryVaultScopeKind,
} from "@t3tools/contracts/j5";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import {
  FolderOpenIcon,
  MessageSquarePlusIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  UnlinkIcon,
} from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  SettingsUnavailableGroup,
} from "../../components/settings/settingsLayout";
import { SettingsScopeNotice } from "../../components/settings/SettingsScopeNotice";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Toggle } from "../../components/ui/toggle";
import { ToggleGroup } from "../../components/ui/toggle-group";
import { toastManager } from "../../components/ui/toast";
import { useOpenInPreferredEditor } from "../../editorPreferences";
import { useScratchProject } from "../../hooks/useScratchProject";
import { m } from "../../i18n/messages";
import { newThreadId } from "../../lib/utils";
import { clientHostEnvironmentAtom } from "../../state/clientHostEnvironment";
import { useServerConfigs } from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { environmentProjects } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useSettingsScopeEnvironments } from "../settingsScopeEnvironment";
import {
  useConnectionAccess,
  useIsOwnerSomewhere,
  useOwnedEnvironmentIds,
} from "../sharing/access";
import { j5Environment } from "../state";
import { MemoryVaultCreateDialog } from "./MemoryVaultCreateDialog";
import { startVaultSetupThread } from "./startVaultSetupThread";

export function MemoryVaultSettingsPage() {
  const gt = useGT();
  const messages = useMessages();
  if (!useIsOwnerSomewhere()) {
    return (
      <SettingsPageContainer>
        <SettingsSection title={gt("Memory Vaults")} id="memory-vaults">
          <SettingsUnavailableGroup message={messages(LIBRARY_FOR_OWNERS)}>
            {null}
          </SettingsUnavailableGroup>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }
  return <OwnerMemoryVaultSettings />;
}

function OwnerMemoryVaultSettings() {
  const gt = useGT();
  const navigate = useNavigate();
  const { environments: connected } = useEnvironments();
  const owned = useOwnedEnvironmentIds();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const ownedEnvironments = connected
    .filter((env) => owned.has(env.environmentId))
    .toSorted((left, right) => {
      const leftPrimary = left.environmentId === primaryEnvironmentId;
      const rightPrimary = right.environmentId === primaryEnvironmentId;
      return Number(rightPrimary) - Number(leftPrimary) || left.label.localeCompare(right.label);
    });

  const { candidates, initialEnvironmentId } = useSettingsScopeEnvironments(
    ownedEnvironments,
    primaryEnvironmentId,
  );
  const effectiveEnvironmentId =
    candidates.length > 1
      ? null
      : ownedEnvironments.some((env) => env.environmentId === initialEnvironmentId)
        ? initialEnvironmentId
        : null;
  const activeEnv =
    ownedEnvironments.find((env) => env.environmentId === effectiveEnvironmentId) ?? null;

  const openLabs = () => {
    void navigate({ to: "/settings/labs" });
  };

  if (
    candidates.length > 1 &&
    candidates.every((env) => env.serverConfig?.settings.memoryVaultsEnabled !== true)
  ) {
    return (
      <SettingsPageContainer>
        <SettingsSection title={gt("Memory Vaults")} id="memory-vaults">
          <SettingsRow
            title={gt("Memory Vaults is off")}
            description={gt(
              "Memory Vaults is a Labs feature. Turn it on in Settings → Labs to create, import, and connect durable Markdown vaults.",
            )}
            control={
              <Button size="sm" variant="outline" onClick={openLabs}>
                <T>Open Labs</T>
              </Button>
            }
          />
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  if (candidates.length > 1) {
    return (
      <SettingsPageContainer>
        <div className="space-y-3" id="memory-vaults">
          <SettingsSection title={gt("Memory Vaults")}>
            <SettingsRow
              title={gt("Choose an environment")}
              description={gt("Each Memory Vault lives as plain Markdown and Git on one server.")}
            />
          </SettingsSection>
          <SettingsScopeNotice
            target="environment"
            eligibleEnvironmentIds={candidates.map((env) => env.environmentId)}
          >
            {gt("Choose an environment to manage its Memory Vaults.")}
          </SettingsScopeNotice>
        </div>
      </SettingsPageContainer>
    );
  }

  if (activeEnv !== null && activeEnv.serverConfig?.settings.memoryVaultsEnabled !== true) {
    return (
      <SettingsPageContainer>
        <SettingsSection title={gt("Memory Vaults")} id="memory-vaults">
          <SettingsRow
            title={gt("Memory Vaults is off on this server")}
            description={gt(
              "Memory Vaults is a Labs feature. Turn it on in Settings → Labs to create, import, and connect durable Markdown vaults on {server}.",
              { server: activeEnv.label },
            )}
            control={
              <Button size="sm" variant="outline" onClick={openLabs}>
                <T>Open Labs</T>
              </Button>
            }
          />
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  return (
    <SettingsPageContainer>
      {activeEnv === null ? (
        <SettingsSection title={gt("Memory Vaults")} id="memory-vaults">
          <SettingsRow
            title={gt("No owned environment connected")}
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
        />
      )}
    </SettingsPageContainer>
  );
}

function formatLevelLabel(
  level: "owner" | "collaborator" | "viewer",
  gt: ReturnType<typeof useGT>,
): string {
  switch (level) {
    case "owner":
      return gt("Owner");
    case "collaborator":
      return gt("Collaborator");
    case "viewer":
      return gt("Viewer");
  }
}

function EnvironmentMemoryVaultSettings(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const access = useConnectionAccess(props.environmentId);
  const isLocalHost = useAtomValue(clientHostEnvironmentAtom(props.environmentId));
  const availableEditors = useServerConfigs().get(props.environmentId)?.availableEditors ?? [];
  const openInEditor = useOpenInPreferredEditor(props.environmentId, availableEditors);
  const { scratchWorkspaceRootFor, openScratchProject } = useScratchProject();
  const canManage = useAtomValue(
    j5Environment.createMemoryVault.permissionAtom(props.environmentId),
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [detachTarget, setDetachTarget] = useState<MemoryVaultRecord | null>(null);
  const [busyVaultId, setBusyVaultId] = useState<string | null>(null);
  const [pendingGrant, setPendingGrant] = useState<{
    readonly vaultId: string;
    readonly vaultName: string;
    readonly scopeKind: MemoryVaultScopeKind;
    readonly scopeId: string;
    readonly scopeLabel: string;
    readonly mode: MemoryVaultBindingMode;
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
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });

  const vaults = listQuery.data?.vaults ?? [];
  const bindings = listQuery.data?.bindings ?? [];
  const canStartInterview =
    scratchWorkspaceRootFor(props.environmentId) !== null || projects.length > 0;

  const handlePresetChange = async (vaultId: string, preset: MemoryVaultPreset) => {
    setBusyVaultId(vaultId);
    const result = await updateVault({
      environmentId: props.environmentId,
      input: { vaultId, preset },
    });
    setBusyVaultId(null);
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
    scopeKind: MemoryVaultScopeKind,
    scopeId: string,
    mode: MemoryVaultBindingMode,
  ) => {
    setBusyVaultId(vaultId);
    const result = await setBinding({
      environmentId: props.environmentId,
      input: { vaultId, scopeKind, scopeId, mode },
    });
    setBusyVaultId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt("Could not save vault binding"),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      });
    }
    setPendingGrant(null);
  };

  const requestScopeBinding = async (input: {
    readonly vault: MemoryVaultRecord;
    readonly scopeKind: "server" | "project";
    readonly scopeId: string;
    readonly scopeLabel: string;
    readonly currentMode: MemoryVaultBindingMode;
    readonly nextMode: MemoryVaultBindingMode;
    readonly fallbackInheritedMode?: "off" | "read" | "read_write" | undefined;
  }) => {
    const effectiveNext =
      input.nextMode === "inherit" ? (input.fallbackInheritedMode ?? "off") : input.nextMode;
    const effectiveCurrent =
      input.currentMode === "inherit" ? (input.fallbackInheritedMode ?? "off") : input.currentMode;
    const rank = (mode: "off" | "read" | "read_write") =>
      mode === "read_write" ? 2 : mode === "read" ? 1 : 0;
    const increasesAccess = rank(effectiveNext) > rank(effectiveCurrent);

    if (increasesAccess) {
      setBusyVaultId(input.vault.vaultId);
      const reach = await previewReach({
        environmentId: props.environmentId,
        input: { scopeKind: input.scopeKind, scopeId: input.scopeId },
      });
      setBusyVaultId(null);
      if (reach._tag === "Failure") {
        if (!isAtomCommandInterrupted(reach)) {
          toastManager.add({
            type: "error",
            title: gt("Could not check who reaches this scope"),
            description:
              thrownErrorMessage(squashAtomCommandFailure(reach), m) ??
              gt("Grant canceled for safety."),
          });
        }
        return;
      }
      const others = reach.value.affectedPeople.filter(
        (person) => access?.kind !== "person" || person.personId !== access.personId,
      );
      if (others.length > 0) {
        setPendingGrant({
          vaultId: input.vault.vaultId,
          vaultName: input.vault.name,
          scopeKind: input.scopeKind,
          scopeId: input.scopeId,
          scopeLabel: input.scopeLabel,
          mode: input.nextMode,
          preview: { ...reach.value, affectedPeople: others },
        });
        return;
      }
    }
    await applyBinding(input.vault.vaultId, input.scopeKind, input.scopeId, input.nextMode);
  };

  const handleValidate = async (vaultId: string) => {
    setBusyVaultId(vaultId);
    const result = await validateVault({
      environmentId: props.environmentId,
      input: { vaultId },
    });
    setBusyVaultId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt("Vault validation failed"),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      });
    }
  };

  const handleStartSetupInterview = async (vault: MemoryVaultRecord) => {
    setBusyVaultId(vault.vaultId);
    let projectId: ProjectId | null = null;
    if (scratchWorkspaceRootFor(props.environmentId) !== null) {
      const scratch = await openScratchProject(
        props.environmentId,
        m(msg("Could not open setup workspace on this server")),
      );
      if (scratch) projectId = scratch.id;
    }
    if (projectId === null) {
      projectId = projects[0]?.id ?? null;
    }
    if (projectId === null) {
      setBusyVaultId(null);
      toastManager.add({
        type: "error",
        title: gt("Could not start setup interview"),
        description: gt("No project or scratch workspace is available on this server."),
      });
      return;
    }

    const threadId = newThreadId();
    const bound = await setBinding({
      environmentId: props.environmentId,
      input: {
        vaultId: vault.vaultId,
        scopeKind: "thread",
        scopeId: threadId,
        mode: "read_write",
      },
    });
    if (bound._tag === "Failure") {
      setBusyVaultId(null);
      if (!isAtomCommandInterrupted(bound)) {
        toastManager.add({
          type: "error",
          title: gt("Could not start setup interview"),
          description:
            thrownErrorMessage(squashAtomCommandFailure(bound), m) ?? gt("An error occurred."),
        });
      }
      return;
    }

    const started = await startVaultSetupThread({
      environmentId: props.environmentId,
      projectId,
      threadId,
      vaultName: vault.name,
      isConvert: false,
      startTurn: (args) => startTurn(args),
      navigate: (opts) => navigate(opts),
    });
    setBusyVaultId(null);
    if (!started.ok) {
      toastManager.add({
        type: "error",
        title: gt("Could not start setup interview"),
        description: started.errorMessage,
      });
    }
  };

  const handleDetach = async (vault: MemoryVaultRecord) => {
    setBusyVaultId(vault.vaultId);
    const result = await detachVault({
      environmentId: props.environmentId,
      input: { vaultId: vault.vaultId },
    });
    setBusyVaultId(null);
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

  const handleOpenFolder = async (rootPath: string) => {
    const result = await openInEditor(rootPath);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt("Could not open vault folder"),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      });
    }
  };

  return (
    <>
      <SettingsSection
        title={gt("Memory Vaults")}
        id="memory-vaults"
        headerAction={
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            disabled={!canManage}
            onClick={() => setCreateOpen(true)}
          >
            <PlusIcon className="size-3.5" />
            <T>New or import vault</T>
          </Button>
        }
      >
        {listQuery.error ? (
          <SettingsRow title={gt("Unavailable")} description={listQuery.error} />
        ) : null}

        {vaults.length === 0 && !listQuery.error ? (
          <SettingsRow
            title={gt("No Memory Vaults yet")}
            description={gt(
              "Create a Structured PARA Vault, a Blank Vault, or import an existing Markdown folder.",
            )}
            control={
              <Button
                type="button"
                size="sm"
                disabled={!canManage}
                onClick={() => setCreateOpen(true)}
              >
                <PlusIcon className="size-4" />
                <T>New or import vault</T>
              </Button>
            }
          />
        ) : null}

        {vaults.map((vault) => {
          const isBusy = !canManage || busyVaultId === vault.vaultId;
          const serverBinding = bindings.find(
            (b) => b.vaultId === vault.vaultId && b.scopeKind === "server",
          );
          const serverMode: MemoryVaultBindingMode = serverBinding?.accessMode ?? "off";
          const projectBindings = bindings.filter(
            (b) => b.vaultId === vault.vaultId && b.scopeKind === "project",
          );
          const boundProjectIds = new Set(projectBindings.map((b) => b.scopeId));
          const unboundProjects = projects.filter((p) => !boundProjectIds.has(p.id));

          return (
            <div key={vault.vaultId} className="divide-y divide-border/60">
              <SettingsRow
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <span>{vault.name}</span>
                    <Badge variant="outline" size="sm">
                      {vault.preset === "para" ? "PARA" : gt("Generic")}
                    </Badge>
                    {vault.missingOnDisk ? (
                      <Badge variant="destructive" size="sm">
                        <T>Missing on disk</T>
                      </Badge>
                    ) : null}
                  </span>
                }
                description={
                  <span className="flex flex-col gap-1">
                    {vault.description ? <span>{vault.description}</span> : null}
                    <span className="font-mono text-xs">
                      {props.environmentLabel}: {vault.rootPath}
                    </span>
                    <span className="flex flex-wrap items-center gap-3 text-xs">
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
                            Checked{" "}
                            <Var>
                              {formatRelativeTimeLabel(vault.lastDoctorAt, undefined, messages)}
                            </Var>{" "}
                            (<Var>{vault.lastDoctor?.errors.length ?? 0}</Var> errors,{" "}
                            <Var>{vault.lastDoctor?.warnings.length ?? 0}</Var> warnings)
                          </T>
                        </span>
                      ) : null}
                    </span>
                  </span>
                }
                control={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canStartInterview && !vault.missingOnDisk ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleStartSetupInterview(vault)}
                      >
                        <MessageSquarePlusIcon className="size-3.5" />
                        <T>Setup interview</T>
                      </Button>
                    ) : null}
                    {isLocalHost && !vault.missingOnDisk && availableEditors.length > 0 ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleOpenFolder(vault.rootPath)}
                      >
                        <FolderOpenIcon className="size-3.5" />
                        <T>Open folder</T>
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleValidate(vault.vaultId)}
                    >
                      <RefreshCwIcon className="size-3.5" />
                      <T>Run doctor</T>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => setDetachTarget(vault)}
                    >
                      <UnlinkIcon className="size-3.5" />
                      <T>Detach</T>
                    </Button>
                  </div>
                }
              >
                {vault.lastDoctor && vault.lastDoctor.errors.length > 0 ? (
                  <div className="mt-2 rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-xs">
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
              </SettingsRow>

              <SettingsRow
                title={gt("Preset")}
                description={gt("Controls search ranking and doctor rules for this vault.")}
                control={
                  <Select
                    value={vault.preset}
                    disabled={isBusy}
                    onValueChange={(value) => {
                      if (value === "para" || value === "generic") {
                        void handlePresetChange(vault.vaultId, value);
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue>
                        {vault.preset === "para" ? gt("PARA") : gt("Generic Markdown")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="para">
                        <T>PARA</T>
                      </SelectItem>
                      <SelectItem value="generic">
                        <T>Generic Markdown</T>
                      </SelectItem>
                    </SelectPopup>
                  </Select>
                }
              />

              <SettingsRow
                title={gt("Server default")}
                description={gt(
                  "Inherited by projects and threads on this server unless overridden.",
                )}
                control={
                  <ToggleGroup
                    variant="segmented"
                    size="xs"
                    disabled={isBusy}
                    value={[serverMode]}
                    onValueChange={(values) => {
                      const next = values[0];
                      if (next === "off" || next === "read" || next === "read_write") {
                        if (next !== serverMode) {
                          void requestScopeBinding({
                            vault,
                            scopeKind: "server",
                            scopeId: "server",
                            scopeLabel: props.environmentLabel,
                            currentMode: serverMode,
                            nextMode: next === "off" ? "inherit" : next,
                          });
                        }
                      }
                    }}
                  >
                    <Toggle value="off">
                      <T>Off</T>
                    </Toggle>
                    <Toggle value="read">
                      <T>Read</T>
                    </Toggle>
                    <Toggle value="read_write">
                      <T>Read & write</T>
                    </Toggle>
                  </ToggleGroup>
                }
              />

              <SettingsRow
                title={gt("Project overrides")}
                description={gt(
                  "Override access for specific projects. Projects not listed inherit the server default.",
                )}
                control={
                  unboundProjects.length > 0 ? (
                    <Select
                      value=""
                      disabled={isBusy}
                      onValueChange={(value) => {
                        const targetProject = projects.find((p) => p.id === (value as ProjectId));
                        if (!targetProject) return;
                        void requestScopeBinding({
                          vault,
                          scopeKind: "project",
                          scopeId: targetProject.id,
                          scopeLabel: targetProject.title,
                          currentMode: "inherit",
                          nextMode: "read_write",
                          fallbackInheritedMode:
                            serverMode === "read_write" || serverMode === "read"
                              ? serverMode
                              : "off",
                        });
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue>{gt("Add project override")}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        {unboundProjects.map((project) => (
                          <SelectItem key={project.id} value={project.id}>
                            {project.title}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  ) : null
                }
              >
                {projectBindings.length > 0 ? (
                  <div className="mt-2 flex flex-col gap-2">
                    {projectBindings.map((binding) => {
                      const project = projects.find((p) => p.id === binding.scopeId);
                      const label = project?.title ?? binding.scopeId;
                      return (
                        <div
                          key={binding.scopeId}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <span className="truncate font-medium">{label}</span>
                          <div className="flex items-center gap-1.5">
                            <ToggleGroup
                              variant="segmented"
                              size="xs"
                              disabled={isBusy}
                              value={[binding.accessMode]}
                              onValueChange={(values) => {
                                const next = values[0];
                                if (next === "off" || next === "read" || next === "read_write") {
                                  if (next !== binding.accessMode) {
                                    void requestScopeBinding({
                                      vault,
                                      scopeKind: "project",
                                      scopeId: binding.scopeId,
                                      scopeLabel: label,
                                      currentMode: binding.accessMode,
                                      nextMode: next,
                                    });
                                  }
                                }
                              }}
                            >
                              <Toggle value="off">
                                <T>Off</T>
                              </Toggle>
                              <Toggle value="read">
                                <T>Read</T>
                              </Toggle>
                              <Toggle value="read_write">
                                <T>Read & write</T>
                              </Toggle>
                            </ToggleGroup>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              disabled={isBusy}
                              aria-label={gt("Remove override for {project}", { project: label })}
                              onClick={() =>
                                void requestScopeBinding({
                                  vault,
                                  scopeKind: "project",
                                  scopeId: binding.scopeId,
                                  scopeLabel: label,
                                  currentMode: binding.accessMode,
                                  nextMode: "inherit",
                                  fallbackInheritedMode:
                                    serverMode === "read_write" || serverMode === "read"
                                      ? serverMode
                                      : "off",
                                })
                              }
                            >
                              <Trash2Icon className="size-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </SettingsRow>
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

      <AlertDialog
        open={detachTarget !== null}
        onOpenChange={(open) => !open && setDetachTarget(null)}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Detach <Var>{detachTarget?.name ?? ""}</Var>?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Detaching removes this vault and its bindings from J5 Code. Every file and Git
                commit stays untouched on disk, and you can attach the folder again anytime.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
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
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      <AlertDialog
        open={pendingGrant !== null}
        onOpenChange={(open) => !open && setPendingGrant(null)}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Enable <Var>{pendingGrant?.vaultName ?? ""}</Var> on{" "}
                <Var>{pendingGrant?.scopeLabel ?? ""}</Var>?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Other people reach this scope (including live descendants):{" "}
                <Var>
                  {pendingGrant?.preview.affectedPeople
                    .map((p) => `${p.displayName ?? p.personId} (${formatLevelLabel(p.level, gt)})`)
                    .join(", ") ?? ""}
                </Var>
                . Future threads and children inherit access, and turning a vault off later stops
                future tool calls without recalling already-shared chat text.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button type="button" variant="ghost" onClick={() => setPendingGrant(null)}>
              <T>Cancel</T>
            </Button>
            <Button
              type="button"
              onClick={() =>
                pendingGrant &&
                void applyBinding(
                  pendingGrant.vaultId,
                  pendingGrant.scopeKind,
                  pendingGrant.scopeId,
                  pendingGrant.mode,
                )
              }
            >
              <T>Enable</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
