import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isOwnerAccess } from "@t3tools/client-runtime/j5/sharing";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type {
  MemoryVaultBindingMode,
  MemoryVaultEffectiveEntry,
  MemoryVaultGrantReachPreview,
} from "@t3tools/contracts/j5";
import { useNavigate } from "@tanstack/react-router";
import { BrainIcon, PlusIcon, RefreshCwIcon, Settings2Icon } from "lucide-react";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Popover,
  PopoverCreateHandle,
  PopoverPopup,
  PopoverTrigger,
} from "../../components/ui/popover";
import { Toggle } from "../../components/ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { toastManager } from "../../components/ui/toast";
import { m } from "../../i18n/messages";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useCanOperateThread, useConnectionAccess } from "../sharing/access";
import { j5Environment } from "../state";
import { MemoryVaultCreateDialog } from "./MemoryVaultCreateDialog";

const vaultPopoverHandle = PopoverCreateHandle();

function formatProvenance(entry: MemoryVaultEffectiveEntry, gt: ReturnType<typeof useGT>): string {
  if (entry.clampedBySandbox) return gt("Clamped to read-only by sandbox");
  switch (entry.provenance.kind) {
    case "thread_override":
      return gt("Overridden on this thread");
    case "inherited_from_parent":
      return entry.provenance.parentTitle
        ? gt("Inherited from parent agent {parent}", { parent: entry.provenance.parentTitle })
        : gt("Inherited from parent agent");
    case "inherited_from_project":
      return gt("Inherited from project");
    case "inherited_from_server":
      return gt("Inherited from server");
    case "walk_truncated":
      return gt("Disabled (ancestry limit reached)");
    case "default_off":
      return gt("Off by default");
  }
}

function formatModeLabel(mode: MemoryVaultBindingMode, gt: ReturnType<typeof useGT>): string {
  switch (mode) {
    case "inherit":
      return gt("Inherit");
    case "off":
      return gt("Off");
    case "read":
      return gt("Read");
    case "read_write":
      return gt("R/W");
  }
}

export function MemoryVaultHeaderControl(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId | null;
  readonly isServerThread: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const access = useConnectionAccess(props.environmentId);
  const isOwner = isOwnerAccess(access);
  const canOperate = useCanOperateThread(props.environmentId, props.threadId);

  const [open, setOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [pendingGrant, setPendingGrant] = useState<{
    readonly vaultId: string;
    readonly vaultName: string;
    readonly mode: "read" | "read_write";
    readonly preview: MemoryVaultGrantReachPreview;
  } | null>(null);

  const threadQuery = useEnvironmentQuery(
    props.isServerThread && (isOwner || canOperate)
      ? j5Environment.threadMemoryVaults({
          environmentId: props.environmentId,
          input: { threadId: props.threadId },
        })
      : null,
  );
  const ownerListQuery = useEnvironmentQuery(
    !props.isServerThread && isOwner
      ? j5Environment.memoryVaultsList({
          environmentId: props.environmentId,
          input: {},
        })
      : null,
  );

  const setBinding = useAtomCommand(j5Environment.setMemoryVaultBinding, { reportFailure: false });
  const previewReach = useAtomCommand(j5Environment.previewMemoryVaultReach, {
    reportFailure: false,
  });
  const validateVault = useAtomCommand(j5Environment.validateMemoryVault, {
    reportFailure: false,
  });
  const setSetupState = useAtomCommand(j5Environment.setMemoryVaultSetupState, {
    reportFailure: false,
  });

  // Viewers see no Brain control or vault surface (Memory Vaults AC14 / People and access AC24).
  if (!isOwner && !canOperate) return null;

  const envLabel =
    environments.length > 1
      ? environments.find((entry) => entry.environmentId === props.environmentId)?.label
      : undefined;

  // Draft threads show inherited Project/Server defaults plus any setup-thread binding before Turn 1 (AC33).
  const draftEntries: ReadonlyArray<MemoryVaultEffectiveEntry> =
    !props.isServerThread && ownerListQuery.data
      ? ownerListQuery.data.vaults.map((vault) => {
          const threadBinding = ownerListQuery.data!.bindings.find(
            (b) =>
              b.vaultId === vault.vaultId &&
              b.scopeKind === "thread" &&
              b.scopeId === props.threadId,
          );
          const projectBinding =
            props.projectId !== null
              ? ownerListQuery.data!.bindings.find(
                  (b) =>
                    b.vaultId === vault.vaultId &&
                    b.scopeKind === "project" &&
                    b.scopeId === props.projectId,
                )
              : undefined;
          const serverBinding = ownerListQuery.data!.bindings.find(
            (b) => b.vaultId === vault.vaultId && b.scopeKind === "server",
          );
          const effectiveAccess =
            threadBinding?.accessMode ??
            projectBinding?.accessMode ??
            serverBinding?.accessMode ??
            ("off" as const);
          return {
            vaultId: vault.vaultId,
            slug: vault.slug,
            name: vault.name,
            description: vault.description,
            preset: vault.preset,
            effectiveAccess,
            rawAccess: effectiveAccess,
            clampedBySandbox: false,
            explicitThreadMode: threadBinding?.accessMode ?? null,
            provenance: threadBinding
              ? { kind: "thread_override" as const }
              : projectBinding
                ? { kind: "inherited_from_project" as const, projectId: props.projectId! }
                : serverBinding
                  ? { kind: "inherited_from_server" as const }
                  : { kind: "default_off" as const },
            missingOnDisk: vault.missingOnDisk,
            setupInProgress: vault.setupThreadId !== null,
            setupThreadId: vault.setupThreadId,
            lastDoctor: vault.lastDoctor,
            lastDoctorAt: vault.lastDoctorAt,
            gitStatus: vault.gitStatus,
            rootPath: vault.rootPath,
          };
        })
      : [];

  const entries = props.isServerThread ? (threadQuery.data?.vaults ?? []) : draftEntries;
  const followsParentSession = props.isServerThread
    ? (threadQuery.data?.followsParentSession ?? false)
    : false;
  const activeEntries = entries.filter((entry) => entry.effectiveAccess !== "off");
  const hasAttention = entries.some(
    (entry) =>
      (entry.effectiveAccess !== "off" &&
        (entry.missingOnDisk || (entry.lastDoctor !== null && !entry.lastDoctor.ok))) ||
      entry.setupInProgress,
  );
  const queryError = props.isServerThread ? threadQuery.error : ownerListQuery.error;

  const tooltipText =
    activeEntries.length === 0
      ? gt("Memory Vaults (none active)")
      : gt("Memory Vaults: {summary}", {
          summary: activeEntries
            .map((entry) =>
              entry.effectiveAccess === "read_write"
                ? `${entry.name} (R/W)`
                : `${entry.name} (Read)`,
            )
            .join(", "),
        });

  const applyThreadMode = async (vaultId: string, mode: MemoryVaultBindingMode) => {
    const result = await setBinding({
      environmentId: props.environmentId,
      input: {
        vaultId,
        scopeKind: "thread",
        scopeId: props.threadId,
        mode,
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const err = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Could not update vault access"),
        description: thrownErrorMessage(err, m) ?? gt("An error occurred."),
      });
    }
    setPendingGrant(null);
  };

  const requestThreadMode = async (
    entry: MemoryVaultEffectiveEntry,
    mode: MemoryVaultBindingMode,
  ) => {
    if ((mode === "read" || mode === "read_write") && entry.effectiveAccess === "off") {
      const reach = await previewReach({
        environmentId: props.environmentId,
        input: { scopeKind: "thread", scopeId: props.threadId },
      });
      if (reach._tag === "Success") {
        const others = reach.value.affectedPeople.filter(
          (person) => access?.kind !== "person" || person.personId !== access.personId,
        );
        if (others.length > 0) {
          setPendingGrant({
            vaultId: entry.vaultId,
            vaultName: entry.name,
            mode,
            preview: { ...reach.value, affectedPeople: others },
          });
          return;
        }
      }
    }
    await applyThreadMode(entry.vaultId, mode);
  };

  const handleRunDoctor = async (vaultId: string) => {
    const result = await validateVault({
      environmentId: props.environmentId,
      input: { vaultId },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const err = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Vault validation failed"),
        description: thrownErrorMessage(err, m) ?? gt("An error occurred."),
      });
    }
  };

  const handleSetupAction = async (vaultId: string, action: "finish" | "dismiss") => {
    const result = await setSetupState({
      environmentId: props.environmentId,
      input: { vaultId, action },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const err = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Could not update setup state"),
        description: thrownErrorMessage(err, m) ?? gt("An error occurred."),
      });
    }
  };

  const brainToggle = (
    <Toggle
      className="relative shrink-0 [-webkit-app-region:no-drag]"
      pressed={open || activeEntries.length > 0}
      aria-label={gt("Memory Vaults")}
      data-memory-vault-toggle
      variant="ghost"
      size="sm"
    >
      <BrainIcon className="size-4" />
      {activeEntries.length > 1 ? (
        <span className="ml-0.5 text-3xs font-medium tabular-nums">{activeEntries.length}</span>
      ) : null}
      {hasAttention ? (
        <span
          className="absolute right-1 top-1 size-1.5 rounded-full bg-warning ring-2 ring-background"
          aria-hidden="true"
        />
      ) : null}
    </Toggle>
  );

  return (
    <>
      <Popover handle={vaultPopoverHandle} open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger render={<span className="flex shrink-0" />}>
            <PopoverTrigger handle={vaultPopoverHandle} render={brainToggle} />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{tooltipText}</TooltipPopup>
        </Tooltip>

        <PopoverPopup side="bottom" align="end">
          <div className="flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3 p-1">
            <div className="flex items-center justify-between gap-2 border-b pb-2">
              <div className="min-w-0">
                <div className="text-sm font-medium">
                  <T>Memory Vaults</T>
                </div>
                {envLabel ? (
                  <div className="truncate text-xs text-muted-foreground">{envLabel}</div>
                ) : null}
              </div>
              {isOwner ? (
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      setOpen(false);
                      setCreateOpen(true);
                    }}
                  >
                    <PlusIcon className="size-3.5" />
                    <T>New</T>
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Memory Vault settings")}
                    onClick={() => {
                      setOpen(false);
                      void navigate({ to: "/settings/memory-vaults" });
                    }}
                  >
                    <Settings2Icon className="size-3.5" />
                  </Button>
                </div>
              ) : null}
            </div>

            {queryError ? <p className="text-xs text-destructive">{queryError}</p> : null}

            {!props.isServerThread ? (
              <p className="text-xs text-muted-foreground">
                <T>Showing inherited defaults. Thread overrides unlock after the first message.</T>
              </p>
            ) : followsParentSession ? (
              <p className="text-xs text-muted-foreground">
                <T>Follows parent session's vault access.</T>
              </p>
            ) : null}

            {pendingGrant ? (
              <div className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs">
                <div className="font-medium">
                  <T>
                    Enable <Var>{pendingGrant.vaultName}</Var> on shared thread?
                  </T>
                </div>
                <p className="text-muted-foreground">
                  <T>
                    People who reach this thread (including descendants):{" "}
                    <Var>
                      {pendingGrant.preview.affectedPeople
                        .map((p) => `${p.displayName ?? p.personId} (${p.level})`)
                        .join(", ")}
                    </Var>
                    . Future children inherit access, and turning a vault off later stops future
                    tool calls without recalling already-shared chat text.
                  </T>
                </p>
                <div className="flex justify-end gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setPendingGrant(null)}
                  >
                    <T>Cancel</T>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    onClick={() => void applyThreadMode(pendingGrant.vaultId, pendingGrant.mode)}
                  >
                    <T>Enable</T>
                  </Button>
                </div>
              </div>
            ) : null}

            {entries.length === 0 && !queryError ? (
              <div className="flex flex-col gap-2 py-2 text-xs text-muted-foreground">
                <p>
                  {isOwner ? (
                    <T>No Memory Vaults registered on this server yet.</T>
                  ) : (
                    <T>No Memory Vaults are active on this thread.</T>
                  )}
                </p>
                {isOwner ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setOpen(false);
                      setCreateOpen(true);
                    }}
                  >
                    <PlusIcon className="size-3.5" />
                    <T>New or import Memory Vault</T>
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="flex max-h-96 flex-col gap-2.5 overflow-y-auto">
                {entries.map((entry) => {
                  const selectedMode: MemoryVaultBindingMode =
                    entry.explicitThreadMode ?? "inherit";
                  const doctorOk = entry.lastDoctor?.ok;
                  return (
                    <div
                      key={entry.vaultId}
                      className="flex flex-col gap-1.5 rounded-md border p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium">{entry.name}</span>
                            <Badge variant="outline" size="sm">
                              {entry.preset === "para" ? "PARA" : gt("Generic")}
                            </Badge>
                          </div>
                          <div className="text-2xs text-muted-foreground">
                            {formatProvenance(entry, gt)}
                          </div>
                        </div>
                        <Badge
                          variant={
                            entry.effectiveAccess === "read_write"
                              ? "default"
                              : entry.effectiveAccess === "read"
                                ? "secondary"
                                : "outline"
                          }
                          size="sm"
                        >
                          {entry.effectiveAccess === "read_write"
                            ? gt("R/W")
                            : entry.effectiveAccess === "read"
                              ? gt("Read")
                              : gt("Off")}
                        </Badge>
                      </div>

                      {isOwner && props.isServerThread && !followsParentSession ? (
                        <div className="flex flex-wrap gap-1">
                          {(["inherit", "off", "read", "read_write"] as const).map((mode) => (
                            <Button
                              key={mode}
                              type="button"
                              size="xs"
                              variant={selectedMode === mode ? "default" : "outline"}
                              onClick={() => void requestThreadMode(entry, mode)}
                            >
                              {formatModeLabel(mode, gt)}
                            </Button>
                          ))}
                        </div>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                        {entry.missingOnDisk ? (
                          <span className="text-destructive">
                            <T>Missing on disk</T>
                          </span>
                        ) : null}
                        {entry.gitStatus.available && entry.gitStatus.uncommittedCount !== null ? (
                          <span>
                            <T>
                              Git: <Var>{entry.gitStatus.uncommittedCount}</Var> uncommitted
                            </T>
                          </span>
                        ) : null}
                        {entry.lastDoctorAt ? (
                          <span>
                            {doctorOk ? (
                              <T>
                                Last checked{" "}
                                <Var>{entry.lastDoctorAt.slice(0, 16).replace("T", " ")}</Var> (OK)
                              </T>
                            ) : (
                              <T>
                                Last checked{" "}
                                <Var>{entry.lastDoctorAt.slice(0, 16).replace("T", " ")}</Var> (
                                <Var>{entry.lastDoctor?.errors.length ?? 0}</Var> errors)
                              </T>
                            )}
                          </span>
                        ) : null}
                        {isOwner ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => void handleRunDoctor(entry.vaultId)}
                          >
                            <RefreshCwIcon className="size-3" />
                            <T>Run doctor</T>
                          </Button>
                        ) : null}
                      </div>

                      {isOwner && entry.setupInProgress ? (
                        <div className="flex flex-wrap items-center gap-1.5 border-t pt-1.5 text-2xs">
                          <span className="text-warning">
                            <T>Setup interview in progress</T>
                          </span>
                          {entry.setupThreadId ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                setOpen(false);
                                const threadRef = scopeThreadRef(
                                  props.environmentId,
                                  entry.setupThreadId!,
                                );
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
                                    params: {
                                      environmentId: props.environmentId,
                                      threadId: entry.setupThreadId!,
                                    },
                                  });
                                }
                              }}
                            >
                              <T>Resume</T>
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => void handleSetupAction(entry.vaultId, "finish")}
                          >
                            <T>Finish</T>
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => void handleSetupAction(entry.vaultId, "dismiss")}
                          >
                            <T>Dismiss</T>
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </PopoverPopup>
      </Popover>

      {isOwner ? (
        <MemoryVaultCreateDialog
          open={createOpen}
          environmentId={props.environmentId}
          environmentLabel={envLabel}
          fallbackProjectId={props.projectId}
          onOpenChange={setCreateOpen}
        />
      ) : null}
    </>
  );
}
