import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type { MemoryVaultBindingMode, MemoryVaultEffectiveEntry } from "@t3tools/contracts/j5";
import { T, useGT, Var } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import type { AppBarAction } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Sheet } from "../../components/ui/Sheet";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { j5Sharing, useCanOperateThread, useOwnedEnvironmentIds } from "../sharing/guestAccess";
import { j5Environment } from "../state";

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
      return gt("Read & write");
  }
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

/**
 * Mobile thread header Memory Vaults action and sheet (Memory Vaults AC34).
 * Hidden for Viewers, read-only active summaries for Collaborators, and per-thread controls
 * with fail-closed reach disclosure for Owners.
 */
export function useThreadMemoryVaultControl(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId | null;
  readonly isDraft: boolean;
}) {
  const gt = useGT();
  const serverConfig = useEnvironmentServerConfig(input.environmentId);
  const memoryVaultsEnabled = serverConfig?.settings.memoryVaultsEnabled === true;
  const owned = useOwnedEnvironmentIds();
  const isOwner = owned.has(input.environmentId);
  const canOperate = useCanOperateThread(input.environmentId, input.threadId);
  const [open, setOpen] = useState(false);

  const visible = memoryVaultsEnabled && (isOwner || canOperate);
  const query = useEnvironmentQuery(
    visible
      ? j5Environment.threadMemoryVaults({
          environmentId: input.environmentId,
          input: {
            threadId: input.threadId,
            ...(input.isDraft && input.projectId !== null ? { projectId: input.projectId } : {}),
          },
        })
      : null,
  );

  const entries = query.data?.vaults ?? [];
  const activeCount = entries.filter((entry) => entry.effectiveAccess !== "off").length;

  const action: AppBarAction | null = visible
    ? {
        accessibilityLabel: gt("Memory Vaults"),
        icon: "text.book.closed",
        selected: open || activeCount > 0,
        separateBackground: false,
        onPress: () => {
          query.refresh();
          setOpen(true);
        },
      }
    : null;

  const sheet =
    visible && open ? (
      <MemoryVaultsSheet
        environmentId={input.environmentId}
        threadId={input.threadId}
        isDraft={input.isDraft}
        isOwner={isOwner}
        followsParentSession={query.data?.followsParentSession ?? false}
        entries={entries}
        isPending={query.isPending && query.data === null}
        queryError={query.error}
        onClose={() => setOpen(false)}
      />
    ) : null;

  return { action, sheet };
}

function MemoryVaultsSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isDraft: boolean;
  readonly isOwner: boolean;
  readonly followsParentSession: boolean;
  readonly entries: ReadonlyArray<MemoryVaultEffectiveEntry>;
  readonly isPending: boolean;
  readonly queryError: string | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const connectionAccess = useAtomValue(j5Sharing.connectionAccess(props.environmentId));
  const [busyVaultId, setBusyVaultId] = useState<string | null>(null);
  const setBinding = useAtomCommand(j5Environment.setMemoryVaultBinding, { reportFailure: false });
  const previewReach = useAtomCommand(j5Environment.previewMemoryVaultReach, {
    reportFailure: false,
  });
  const validateVault = useAtomCommand(j5Environment.validateMemoryVault, {
    reportFailure: false,
  });

  const applyMode = async (vaultId: string, mode: MemoryVaultBindingMode) => {
    setBusyVaultId(vaultId);
    const result = await setBinding({
      environmentId: props.environmentId,
      input: {
        vaultId,
        scopeKind: "thread",
        scopeId: props.threadId,
        mode,
      },
    });
    setBusyVaultId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(
        gt("Could not update vault access"),
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      );
    }
  };

  const requestMode = async (entry: MemoryVaultEffectiveEntry, mode: MemoryVaultBindingMode) => {
    const increasesAccess =
      (mode === "read" && entry.effectiveAccess === "off") ||
      (mode === "read_write" && entry.effectiveAccess !== "read_write") ||
      (mode === "inherit" &&
        entry.explicitThreadMode !== null &&
        entry.explicitThreadMode !== "read_write");

    if (increasesAccess) {
      setBusyVaultId(entry.vaultId);
      const reach = await previewReach({
        environmentId: props.environmentId,
        input: { scopeKind: "thread", scopeId: props.threadId },
      });
      setBusyVaultId(null);
      if (reach._tag === "Failure") {
        if (!isAtomCommandInterrupted(reach)) {
          Dialog.alert(
            gt("Could not check who reaches this thread"),
            thrownErrorMessage(squashAtomCommandFailure(reach), m) ??
              gt("Grant canceled for safety."),
          );
        }
        return;
      }
      const currentPersonId =
        connectionAccess?.kind === "person" ? connectionAccess.personId : null;
      const others = reach.value.affectedPeople.filter((p) => p.personId !== currentPersonId);
      if (others.length > 0) {
        Dialog.confirm({
          title: gt("Enable {vault} on shared thread?", { vault: entry.name }),
          message: gt(
            "People who reach this thread (including descendants): {people}. Future children inherit access, and turning a vault off later stops future tool calls without recalling already-shared chat text.",
            {
              people: others
                .map((p) => `${p.displayName ?? p.personId} (${formatLevelLabel(p.level, gt)})`)
                .join(", "),
            },
          ),
          confirmText: gt("Enable"),
          cancelText: gt("Cancel"),
          onConfirm: () => {
            void applyMode(entry.vaultId, mode);
          },
        });
        return;
      }
    }
    await applyMode(entry.vaultId, mode);
  };

  const handleDoctor = async (vaultId: string) => {
    setBusyVaultId(vaultId);
    const result = await validateVault({
      environmentId: props.environmentId,
      input: { vaultId },
    });
    setBusyVaultId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(
        gt("Vault validation failed"),
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      );
    }
  };

  return (
    <Sheet title={gt("Memory Vaults")} onClose={props.onClose}>
      <ScrollView contentContainerClassName="gap-3 px-4 pb-8 pt-2">
        {props.queryError !== null ? (
          <View className="gap-1 rounded-xl border border-warning/40 bg-warning/10 p-3">
            <Text className="text-sm font-medium text-foreground">
              <T>Vault status unavailable</T>
            </Text>
            <Text className="text-xs text-foreground-muted">{props.queryError}</Text>
          </View>
        ) : null}

        {props.isDraft ? (
          <Text className="text-xs text-foreground-muted">
            <T>Showing inherited defaults. Thread overrides unlock after the first message.</T>
          </Text>
        ) : props.followsParentSession ? (
          <Text className="text-xs text-foreground-muted">
            <T>Follows parent session's vault access.</T>
          </Text>
        ) : null}

        {props.isPending && props.queryError === null ? (
          <Text className="text-sm text-foreground-muted">
            <T>Loading Memory Vaults...</T>
          </Text>
        ) : props.entries.length === 0 && props.queryError === null ? (
          <Text className="text-sm text-foreground-muted">
            {props.isOwner ? (
              <T>
                No Memory Vaults registered on this server yet. Create or import a vault in Settings
                on desktop or web.
              </T>
            ) : (
              <T>No Memory Vaults are active on this thread.</T>
            )}
          </Text>
        ) : null}

        {props.entries.map((entry) => {
          const selectedMode: MemoryVaultBindingMode = entry.explicitThreadMode ?? "inherit";
          const isBusy = busyVaultId === entry.vaultId;
          return (
            <View
              key={entry.vaultId}
              className="gap-2 rounded-xl border border-border bg-surface p-3"
            >
              <View className="flex-row items-center justify-between gap-2">
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
                    {entry.name}
                  </Text>
                  <Text className="text-xs text-foreground-muted">
                    {formatProvenance(entry, gt)}
                  </Text>
                </View>
                <Text className="text-xs font-medium text-foreground-muted">
                  {entry.effectiveAccess === "read_write"
                    ? gt("Read & write")
                    : entry.effectiveAccess === "read"
                      ? gt("Read")
                      : gt("Off")}
                </Text>
              </View>

              {props.isOwner && !props.isDraft && !props.followsParentSession ? (
                <View className="flex-row flex-wrap gap-1.5">
                  {(["inherit", "off", "read", "read_write"] as const).map((mode) => {
                    const active = selectedMode === mode;
                    return (
                      <Pressable
                        key={mode}
                        disabled={isBusy}
                        onPress={() => {
                          if (!active) void requestMode(entry, mode);
                        }}
                        className={cn(
                          "rounded-lg border px-2.5 py-1.5",
                          active ? "border-accent bg-accent" : "border-border bg-background",
                        )}
                      >
                        <Text
                          className={cn(
                            "text-xs font-medium",
                            active ? "text-accent-foreground" : "text-foreground",
                          )}
                        >
                          {formatModeLabel(mode, gt)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <Text className="text-xs text-foreground-muted">
                  {entry.missingOnDisk ? (
                    <T>Missing on disk</T>
                  ) : entry.gitStatus.available && entry.gitStatus.uncommittedCount !== null ? (
                    <T>
                      Git: <Var>{entry.gitStatus.uncommittedCount}</Var> uncommitted
                    </T>
                  ) : (
                    <T>Git: unavailable</T>
                  )}
                </Text>
                {props.isOwner ? (
                  <Pressable
                    disabled={isBusy}
                    onPress={() => void handleDoctor(entry.vaultId)}
                    className="rounded-md px-2 py-1"
                  >
                    <Text className="text-xs font-medium text-accent">
                      <T>Run doctor</T>
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        })}

        {props.isOwner ? (
          <Text className="pt-1 text-xs text-foreground-muted">
            <T>Manage vault registration, import, and defaults in Settings on desktop or web.</T>
          </Text>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
