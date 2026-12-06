import { serverEnvironment } from "../../state/server";
import { LIBRARY_FOR_OWNERS } from "@t3tools/client-runtime/j5/sharing";
import { useOwnedEnvironmentIds, useOwnerSomewhere } from "../sharing/guestAccess";
import { AgentLibraryToast, type AgentLibraryNotification } from "./AgentLibraryToast";
import { AgentImportConflictSheet } from "./AgentImportConflictSheet";
import {
  agentPersonaDuplicateDraft,
  agentPersonaRemovalQuestion,
} from "@t3tools/client-runtime/j5/agent-personas";
import * as Dialog from "../../components/ui/Dialog";
import { PersonaSheet, type PersonaSheetActionRow } from "./PersonaSheet";
import { useSettingsFormNavigation } from "./SettingsFormScreen";
import { environmentOffline } from "./environmentOffline";
import { sendWhenReconnected } from "./watchEnvironmentSessions";
import { personaRowMarker, personaSheetActions } from "./personaSheetActions";
import { Menu } from "../../components/ui/Menu";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { RowPressable } from "../../components/ui/RowPressable";
import { useResolveClassNames } from "uniwind";
import {
  agentPersonaFolderNudges,
  agentPersonaFolderStatusLabel,
  agentPersonaUsageById,
  presentAgentPersonaCatalog,
  presentAgentPersonaUsage,
  importAgentPersonasWithConfirmation,
} from "@t3tools/client-runtime/j5/agent-personas";
import {
  type AgentPersonaImportConflict,
  type AgentPersonaImportConflictError,
  type AgentPersonaLibraryFolder,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import { Platform, Pressable, Share, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useCallback, useEffect, useMemo, useState } from "react";

import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { pickAgentDefinitions } from "./pickAgentDefinitions";
import { useAtomCommand } from "../../state/use-atom-command";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { agentPersonaEnvironment } from "./agentPersonaAtoms";
import { useEnvironmentQuery } from "../../state/query";
import {
  useRemoteConnectionStatus,
  useRemoteEnvironmentRuntime,
} from "../../state/use-remote-environment-registry";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { PlaybookLibrarySettingsSection } from "../playbooks/PlaybookLibrarySettingsScreen";
import { j5Environment } from "../state";
import { InfoRow } from "./InfoRow";

const noProvidersAtom = Atom.make<ReadonlyArray<ServerProvider>>([]);

export function AgentLibrarySettingsScreen() {
  const gt = useGT();
  const resolve = useMessages();
  // Personas and Playbooks are managed by a server's Owners (People and access AC27).
  return useOwnerSomewhere() === false ? (
    <SettingsScreen title={gt("Agent Setup")}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-5 pt-4"
      >
        <Text className="text-base text-foreground-muted">{resolve(LIBRARY_FOR_OWNERS)}</Text>
      </ScreenScrollView>
    </SettingsScreen>
  ) : (
    <OwnerAgentLibrarySettingsScreen />
  );
}

function OwnerAgentLibrarySettingsScreen() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const { connectedEnvironments: connected } = useRemoteConnectionStatus();
  const ownedEnvironmentIds = useOwnedEnvironmentIds();
  const connectedEnvironments = useMemo(
    () => connected.filter((environment) => ownedEnvironmentIds.has(environment.environmentId)),
    [connected, ownedEnvironmentIds],
  );
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const effectiveEnvironmentId = connectedEnvironments.some(
    (environment) => environment.environmentId === selectedEnvironmentId,
  )
    ? selectedEnvironmentId
    : (connectedEnvironments[0]?.environmentId ?? null);
  // Every read of a server that isn't connected fails with its raw id, so the page says it once.
  const runtime = useRemoteEnvironmentRuntime(effectiveEnvironmentId);
  const offline = environmentOffline(runtime);
  // A read that failed while the server was away re-runs once it's back, so its error is stale till then.
  const readsLive = runtime?.connectionState === "connected";
  const providers = useAtomValue(
    effectiveEnvironmentId === null
      ? noProvidersAtom
      : serverEnvironment.providersValueAtom(effectiveEnvironmentId),
  );
  const catalog = useEnvironmentQuery(
    effectiveEnvironmentId === null
      ? null
      : agentPersonaEnvironment.catalogForAgentSetup({
          environmentId: effectiveEnvironmentId,
          input: {},
        }),
  );
  const usage = useEnvironmentQuery(
    effectiveEnvironmentId === null
      ? null
      : agentPersonaEnvironment.usage({ environmentId: effectiveEnvironmentId, input: {} }),
  );
  const usageById = useMemo(() => agentPersonaUsageById(usage.data), [usage.data]);
  const librarySources = useEnvironmentQuery(
    effectiveEnvironmentId === null
      ? null
      : agentPersonaEnvironment.librarySources({
          environmentId: effectiveEnvironmentId,
          input: {},
        }),
  );
  // Read here too, the same atoms the Playbooks section uses, so the page appears once rather
  // than section by section. A read that fails counts as settled and shows its own error.
  const playbooks = useEnvironmentQuery(
    effectiveEnvironmentId === null
      ? null
      : j5Environment.playbookLibrary({ environmentId: effectiveEnvironmentId, input: {} }),
  );
  const playbookSources = useEnvironmentQuery(
    effectiveEnvironmentId === null
      ? null
      : j5Environment.playbookSources({ environmentId: effectiveEnvironmentId, input: {} }),
  );
  const settled =
    effectiveEnvironmentId === null ||
    offline ||
    [catalog, librarySources, playbooks, playbookSources].every(
      (query) => query.data !== null || query.error !== null,
    );
  const setLibraryFolders = useAtomCommand(agentPersonaEnvironment.setLibraryFolders, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  // The import row that was tapped shows the spinner; the rest keep their look (D17).
  const [importingKind, setImportingKind] = useState<"folder" | "agent" | null>(null);
  // A session that may not change the library can still read and export it.
  // Writes wait for an offline server, a lasting reason, so they are the only actions it disables.
  const canOperate =
    useAtomValue(
      agentPersonaEnvironment.createAgentPersona.permissionAtom(effectiveEnvironmentId),
    ) && !offline;
  const locked = busy || !canOperate;
  // Copying a persona imports it into the target, so only targets that permit the import are offered.
  const otherEnvironments = useAtomValue(
    useMemo(
      () =>
        Atom.make((get) =>
          connectedEnvironments.filter(
            (environment) =>
              environment.environmentId !== effectiveEnvironmentId &&
              get(
                agentPersonaEnvironment.importAgentPersonas.permissionAtom(
                  environment.environmentId,
                ),
              ),
          ),
        ),
      [connectedEnvironments, effectiveEnvironmentId],
    ),
  );
  const [confirmation, setConfirmation] = useState<{
    error: AgentPersonaImportConflictError;
    resolve: (selected: ReadonlyArray<AgentPersonaImportConflict> | null) => void;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a replaced or unmounted confirmation resolves its waiting import as cancelled.
  useEffect(() => () => confirmation?.resolve(null), [confirmation]);
  const navigation = useSettingsFormNavigation();
  const [notification, setNotification] = useState<AgentLibraryNotification | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const dismissNotification = useCallback(() => setNotification(null), []);
  const importAgents = useAtomCommand(agentPersonaEnvironment.importAgentPersonas, {
    reportFailure: false,
  });
  const removeAgent = useAtomCommand(agentPersonaEnvironment.removeAgentPersona, {
    reportFailure: false,
  });
  const restoreAgent = useAtomCommand(agentPersonaEnvironment.restoreSourceAgentPersona, {
    reportFailure: false,
  });
  const readAgent = useAtomCommand(agentPersonaEnvironment.readAgentPersona, {
    reportFailure: false,
  });
  const confirmReplacement = (error: AgentPersonaImportConflictError) =>
    new Promise<ReadonlyArray<AgentPersonaImportConflict> | null>((resolve) => {
      setConfirmation({ error, resolve });
    });
  /** Export plus import in one gesture; the target environment validates and resolves ID conflicts. */
  async function copyPersona(
    personaId: string,
    target: { environmentId: EnvironmentId; label: string },
  ) {
    if (busy) return;
    setBusy(true);
    const copied = await settlePromise(async () => {
      const { definition, fileName, yaml } = await readDefinition(personaId);
      const result = await importAgentPersonasWithConfirmation(
        [{ name: fileName, content: yaml }],
        async (input) => {
          const response = await importAgents({ environmentId: target.environmentId, input });
          if (response._tag === "Failure") throw squashAtomCommandFailure(response);
          return response.value;
        },
        confirmReplacement,
      );
      if (result === null) return;
      setNotification({
        type: "success",
        title:
          result.importedIds.length === 0
            ? gt("{environment} kept its existing {name}", {
                environment: target.label,
                name: definition.displayName,
              })
            : gt("Copied {name} to {environment}", {
                name: definition.displayName,
                environment: target.label,
              }),
      });
    });
    setBusy(false);
    if (copied._tag === "Failure")
      setNotification(failureNotice(gt("Persona action failed"), copied));
  }
  async function saveFolders(folders: ReadonlyArray<string>) {
    if (effectiveEnvironmentId === null || busy) return;
    setBusy(true);
    const result = await setLibraryFolders({
      environmentId: effectiveEnvironmentId,
      input: { folders },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setNotification(failureNotice(gt("Library folders not saved"), result));
      return;
    }
    librarySources.refresh();
    catalog.refresh();
  }
  async function importSelection(kind: "folder" | "agent") {
    if (effectiveEnvironmentId === null || busy) return;
    const environmentId = effectiveEnvironmentId;
    setBusy(true);
    setImportingKind(kind);
    const imported = await settlePromise(async () => {
      const files = await pickAgentDefinitions(kind);
      if (files === null) return;
      const result = await importAgentPersonasWithConfirmation(
        files,
        (input) =>
          sendWhenReconnected(environmentId, async () => {
            const response = await importAgents({ environmentId, input });
            if (response._tag === "Failure") throw squashAtomCommandFailure(response);
            return response.value;
          }),
        confirmReplacement,
      );
      if (result === null) return;
      setNotification({
        type: "success",
        title:
          result.importedIds.length === 0
            ? gt("Nothing imported. You kept your existing personas.")
            : gt(
                "{count, plural, one {Imported {count} persona.} other {Imported {count} personas.}}",
                { count: result.importedIds.length },
              ),
      });
      catalog.refresh();
    });
    setBusy(false);
    setImportingKind(null);
    if (imported._tag === "Failure") {
      setNotification(failureNotice(gt("Persona action failed"), imported));
    }
  }
  const setAgentEnabled = useAtomCommand(agentPersonaEnvironment.setAgentPersonaEnabled, {
    reportFailure: false,
  });
  /**
   * Resolves whether the server took the change, so the row can drop its pending value. It leaves
   * `busy` alone, which would dim every other row while it saves; the server serializes the writes.
   */
  async function toggleAgent(personaId: string, enabled: boolean): Promise<boolean> {
    if (effectiveEnvironmentId === null || busy) return false;
    const result = await setAgentEnabled({
      environmentId: effectiveEnvironmentId,
      input: { personaId, enabled },
    });
    if (result._tag === "Failure") {
      setNotification(failureNotice(gt("Persona action failed"), result));
      return false;
    }
    catalog.refresh();
    return true;
  }
  async function removePersona(personaId: string) {
    if (effectiveEnvironmentId === null || busy) return;
    setBusy(true);
    const result = await removeAgent({
      environmentId: effectiveEnvironmentId,
      input: { personaId },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setNotification(failureNotice(gt("Persona action failed"), result));
      return;
    }
    setNotification({ type: "success", title: gt("Persona removed") });
    catalog.refresh();
  }
  async function readDefinition(personaId: string) {
    if (effectiveEnvironmentId === null) throw new Error(gt("Select an environment first."));
    const result = await readAgent({
      environmentId: effectiveEnvironmentId,
      input: { personaId },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return result.value;
  }
  async function duplicatePersona(personaId: string) {
    if (busy) return;
    setBusy(true);
    const draft = await settlePromise(async () => {
      const read = await readDefinition(personaId);
      return agentPersonaDuplicateDraft(read.definition, m);
    });
    setBusy(false);
    if (draft._tag === "Failure") {
      setNotification(failureNotice(gt("Persona action failed"), draft));
      return;
    }
    if (effectiveEnvironmentId === null) return;
    navigation.navigate("SettingsPersonaNew", {
      environmentId: effectiveEnvironmentId,
      initial: draft.value,
    });
  }
  async function exportPersona(personaId: string) {
    if (busy) return;
    setBusy(true);
    const shared = await settlePromise(async () => {
      const { fileName, yaml } = await readDefinition(personaId);
      await shareAgentDefinition(fileName, yaml);
    });
    setBusy(false);
    if (shared._tag === "Failure")
      setNotification(failureNotice(gt("Persona action failed"), shared));
  }
  async function restorePersona(personaId: string) {
    if (effectiveEnvironmentId === null || busy) return;
    setBusy(true);
    const result = await restoreAgent({
      environmentId: effectiveEnvironmentId,
      input: { personaId },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setNotification(failureNotice(gt("Persona action failed"), result));
      return;
    }
    setNotification({ type: "success", title: gt("Persona restored") });
    catalog.refresh();
  }
  const personas =
    catalog.data === null || catalog.data === undefined
      ? []
      : presentAgentPersonaCatalog(catalog.data, providers ?? [], m);

  const viewedPersona = personas.find((persona) => persona.personaId === viewing);
  const sheetActions: ReadonlyArray<PersonaSheetActionRow> =
    viewedPersona === undefined
      ? []
      : personaSheetActions(
          {
            removed: viewedPersona.removed,
            editable: viewedPersona.edit !== null && canOperate,
          },
          otherEnvironments.length > 0,
        ).flatMap((action): ReadonlyArray<PersonaSheetActionRow> => {
          const id = viewedPersona.personaId;
          switch (action) {
            case "edit":
              return [
                {
                  key: action,
                  label: gt("Edit", { $context: "verb, opens the persona editor" }),
                  disabled: locked,
                  onPress: () => {
                    if (viewedPersona.edit && effectiveEnvironmentId)
                      navigation.navigate("SettingsPersonaEdit", {
                        environmentId: effectiveEnvironmentId,
                        initial: viewedPersona.edit,
                      });
                  },
                },
              ];
            case "duplicate":
              return [
                {
                  key: action,
                  label: gt("Duplicate as personal persona"),
                  disabled: locked || viewedPersona.availability === "unsupported",
                  onPress: () => void duplicatePersona(id),
                },
              ];
            case "export":
              return [
                {
                  key: action,
                  label: gt("Export {format}", {
                    format: "YAML",
                    $context: "verb, exports the persona definition as a file",
                  }),
                  disabled: busy || offline,
                  onPress: () => void exportPersona(id),
                },
              ];
            case "copy":
              return otherEnvironments.map((environment) => ({
                key: `copy:${environment.environmentId}`,
                label: gt("Copy to {environment}", { environment: environment.environmentLabel }),
                disabled: busy || offline,
                onPress: () =>
                  void copyPersona(id, {
                    environmentId: environment.environmentId,
                    label: environment.environmentLabel,
                  }),
              }));
            case "remove":
              return [
                {
                  key: action,
                  label: gt("Remove", { $context: "verb, removes the persona from the library" }),
                  tone: "danger" as const,
                  disabled: locked,
                  onPress: () => {
                    // A folder persona comes back with Restore; anything else is deleted.
                    if (!viewedPersona.imported) {
                      void removePersona(id);
                      return;
                    }
                    Dialog.confirm({
                      ...agentPersonaRemovalQuestion(viewedPersona.displayName, m),
                      confirmText: gt("Remove", {
                        $context: "verb, removes the persona from the library",
                      }),
                      destructive: true,
                      onConfirm: () => void removePersona(id),
                    });
                  },
                },
              ];
            case "restore":
              return [
                {
                  key: action,
                  label: gt("Restore", { $context: "verb, restores a removed persona" }),
                  disabled: locked,
                  onPress: () => void restorePersona(id),
                },
              ];
          }
        });
  const folders = librarySources.data?.folders ?? [];
  const environmentLabel =
    connectedEnvironments.find(
      (environment) => environment.environmentId === effectiveEnvironmentId,
    )?.environmentLabel ?? null;

  return (
    <SettingsScreen
      title={gt("Agent Setup")}
      actions={[
        {
          accessibilityLabel: gt("Create persona"),
          icon: "plus",
          disabled: !canOperate || effectiveEnvironmentId === null,
          onPress: () => {
            if (effectiveEnvironmentId !== null && !busy)
              navigation.navigate("SettingsPersonaNew", { environmentId: effectiveEnvironmentId });
          },
        },
      ]}
    >
      {confirmation ? (
        <AgentImportConflictSheet
          key={JSON.stringify(confirmation.error.conflicts)}
          error={confirmation.error}
          onConfirm={(selected) => {
            confirmation.resolve(selected);
            setConfirmation(null);
          }}
        />
      ) : null}
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {connectedEnvironments.length > 1 ? (
          <SettingsSection
            title={gt("Environment", {
              $context: "noun, section that picks which environment's library to manage",
            })}
          >
            <Menu
              actions={connectedEnvironments.map((environment) => ({
                id: environment.environmentId,
                title: environment.environmentLabel,
                state:
                  environment.environmentId === effectiveEnvironmentId
                    ? ("on" as const)
                    : undefined,
              }))}
              onPressAction={({ nativeEvent }) => {
                const next = connectedEnvironments.find(
                  (environment) => environment.environmentId === nativeEvent.event,
                );
                if (next && !busy) setSelectedEnvironmentId(next.environmentId);
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  environmentLabel === null
                    ? gt("Environment, this environment")
                    : gt("Environment, {environment}", { environment: environmentLabel })
                }
                className="min-h-14 flex-row items-center gap-3 px-4 py-3 active:opacity-70"
              >
                <Text textRole="body" className="text-foreground">
                  <T context="noun, row label for the selected environment">Environment</T>
                </Text>
                <Text
                  textRole="footnote"
                  className="min-w-0 flex-1 text-right text-foreground-muted"
                  numberOfLines={1}
                >
                  {environmentLabel ?? gt("this environment")}
                </Text>
                <SymbolView
                  name="chevron.down"
                  size={14}
                  tintColorClassName="accent-chevron"
                  type="monochrome"
                />
              </Pressable>
            </Menu>
          </SettingsSection>
        ) : null}

        <SettingsSection
          title={gt("Personas")}
          footer={
            Platform.OS === "web"
              ? gt("Use Settings → Agent Setup in the web app to import files.")
              : gt(
                  "In a {codex} or {claude} conversation, type {mention}, or {at} and the start of a persona’s name, to run a persona as a subagent.",
                  { codex: "Codex", claude: "Claude", mention: "@persona:id", at: "@" },
                )
          }
        >
          {offline ? (
            <InfoRow
              text={gt(
                "{environment} isn't connected. Personas and Playbooks load when it's back.",
                { environment: environmentLabel },
              )}
            />
          ) : null}
          {effectiveEnvironmentId === null ? (
            <InfoRow text={gt("No connected environments")} />
          ) : !settled ? (
            <InfoRow text={gt("Loading…")} />
          ) : catalog.error && readsLive && !catalog.isPending ? (
            <InfoRow tone="danger" text={catalog.error} />
          ) : catalog.data === null ? (
            offline ? null : (
              <InfoRow text={gt("Loading…")} />
            )
          ) : personas.length === 0 ? (
            <InfoRow text={gt("No personas in this library")} />
          ) : (
            personas.map((persona, index) => (
              <PersonaRow
                // Per environment too, so a pending switch value never carries across a switch.
                key={`${effectiveEnvironmentId}:${persona.personaId}`}
                persona={persona}
                borderTop={index > 0 || offline}
                canOperate={canOperate}
                busy={busy}
                onToggle={(enabled) => toggleAgent(persona.personaId, enabled)}
                onOpen={() => setViewing(persona.personaId)}
              />
            ))
          )}
          {/* Last in the card, so diagnostics that arrive late move nothing above them. */}
          {settled
            ? catalog.data?.diagnostics?.map((diagnostic) => (
                <InfoRow
                  key={`${diagnostic.path}:${diagnostic.message}`}
                  borderTop
                  tone="danger"
                  text={gt("Invalid persona file: {path}: {message}", {
                    path: diagnostic.path,
                    message: diagnostic.message,
                  })}
                />
              ))
            : null}
          {Platform.OS === "web" || effectiveEnvironmentId === null || !settled ? null : (
            <>
              <View className="border-t border-border-subtle" />
              <ImportRow
                icon="doc.text"
                label={gt("Import persona file")}
                disabled={!canOperate}
                importing={importingKind === "agent"}
                onPress={() => void importSelection("agent")}
              />
              <View className="border-t border-border-subtle" />
              <ImportRow
                icon="folder"
                label={gt("Import a folder of personas")}
                disabled={!canOperate}
                importing={importingKind === "folder"}
                onPress={() => void importSelection("folder")}
              />
            </>
          )}
        </SettingsSection>

        {effectiveEnvironmentId !== null && settled ? (
          <SettingsSection
            title={gt("Persona library sources")}
            footer={
              librarySources.data?.configured === false
                ? gt(
                    "Folders this environment reads YAML definitions from, on its machine. Bundled examples appear until a folder is configured or the default folder exists. Adding a folder writes {file}.",
                    { file: "agent-personas.json" },
                  )
                : gt(
                    "Folders this environment reads YAML definitions from, on its machine; relative paths resolve from its state directory. Files are read on every catalog request, so edits and git pulls apply without a restart.",
                  )
            }
          >
            {librarySources.error && readsLive && !librarySources.isPending ? (
              <InfoRow tone="danger" text={librarySources.error} />
            ) : librarySources.data === null ? null : folders.length === 0 ? (
              <InfoRow
                text={gt("No source folders. Only personal and imported personas are available.")}
              />
            ) : (
              folders.map((folder, index) => (
                <FolderRow
                  key={folder.configuredPath}
                  folder={folder}
                  configured={librarySources.data?.configured}
                  borderTop={index > 0}
                  locked={locked}
                  onRemove={() =>
                    void saveFolders(
                      folders
                        .map(({ configuredPath }) => configuredPath)
                        .filter((candidate) => candidate !== folder.configuredPath),
                    )
                  }
                />
              ))
            )}
            <View className="border-t border-border-subtle" />
            <SettingsActionRow
              icon="plus"
              label={gt("Add folder")}
              disabled={!canOperate}
              onPress={() => {
                if (effectiveEnvironmentId !== null && !busy)
                  navigation.navigate("SettingsPersonaFolder", {
                    environmentId: effectiveEnvironmentId,
                    environmentLabel,
                  });
              }}
            />
          </SettingsSection>
        ) : null}
        {settled ? (
          <>
            <SettingsSection title={gt("Playbooks")}>
              <PlaybookLibrarySettingsSection
                environmentId={effectiveEnvironmentId}
                offline={offline}
              />
            </SettingsSection>
            <PointerNote
              title={gt("Crews")}
              text={gt(
                "Crew settings (auto-approve, member models and reasoning) are in Agent Setup on web and desktop. The phone follows them.",
              )}
            />
            <PointerNote
              title={gt("Skills")}
              text={gt(
                "Skills are installed and linked to providers in Settings → Skills on web and desktop. Installed skills work in chat here.",
              )}
            />
          </>
        ) : null}
      </ScreenScrollView>
      {notification ? (
        <AgentLibraryToast notification={notification} onDismiss={dismissNotification} />
      ) : null}
      {viewedPersona && effectiveEnvironmentId ? (
        <PersonaSheet
          key={`${effectiveEnvironmentId}:${viewedPersona.personaId}`}
          environmentId={effectiveEnvironmentId}
          environmentLabel={environmentLabel}
          persona={viewedPersona}
          usageLine={(() => {
            const entry = usageById.get(viewedPersona.personaId);
            return entry === undefined ? null : presentAgentPersonaUsage(entry, m, locale).line;
          })()}
          actions={sheetActions}
          onClose={() => setViewing(null)}
        />
      ) : null}
    </SettingsScreen>
  );
}

function failureNotice(
  title: string,
  result: Parameters<typeof squashAtomCommandFailure>[0],
): AgentLibraryNotification {
  const error = squashAtomCommandFailure(result);
  const message = error instanceof Error ? error.message : String(error);
  // The reason leads; a class name such as "AgentPersonaLibraryError:" says nothing to a person.
  return { type: "error", title, description: message.replace(/^\w+Error: /, "") };
}

/**
 * Native platforms share a real .yaml file; the web build falls back to sharing the text. Kept
 * outside the screen because the React Compiler skips a component that holds `import()`.
 */
async function shareAgentDefinition(fileName: string, yaml: string) {
  if (Platform.OS === "web") {
    await Share.share({ title: fileName, message: yaml });
    return;
  }
  const [FileSystem, Sharing] = await Promise.all([
    import("expo-file-system/legacy"),
    import("expo-sharing"),
  ]);
  const uri = `${FileSystem.cacheDirectory ?? ""}${fileName}`;
  await FileSystem.writeAsStringAsync(uri, yaml);
  await Sharing.shareAsync(uri, { mimeType: "application/yaml", dialogTitle: fileName });
}

/**
 * An import action row. While its import runs it shows a spinner but keeps its look, as persona
 * switches do (D17); upstream's ListActionRow dims a loading row. `importSelection` ignores taps.
 */
function ImportRow(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly disabled: boolean;
  readonly importing: boolean;
  readonly onPress: () => void;
}) {
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled, busy: props.importing }}
      disabled={props.disabled}
      onPress={props.onPress}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      className="bg-grouped-card"
    >
      <ListRowLayout
        icon={props.icon}
        label={props.label}
        disabled={props.disabled}
        accessory={
          props.importing ? <AppActivityIndicator colorClassName="accent-icon" /> : undefined
        }
      />
    </RowPressable>
  );
}

/** A topic managed elsewhere: a section title and one muted line, with no card (AG-13). */
function PointerNote(props: { readonly title: string; readonly text: string }) {
  return (
    <View className="gap-2">
      <Text
        textRole="footnote"
        className={cn(
          "font-t3-medium text-foreground-muted",
          Platform.OS === "android" ? "px-4" : "px-2",
        )}
      >
        {props.title}
      </Text>
      <Text textRole="footnote" className="px-4 text-foreground-muted">
        {props.text}
      </Text>
    </View>
  );
}

type PresentedPersona = ReturnType<typeof presentAgentPersonaCatalog>[number];

/** One persona as a settings row: its name, one status word, and its switch. A tap opens its sheet. */
function PersonaRow(props: {
  readonly persona: PresentedPersona;
  readonly borderTop: boolean;
  readonly canOperate: boolean;
  readonly busy: boolean;
  readonly onToggle: (enabled: boolean) => Promise<boolean>;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { persona } = props;
  // The tapped value holds until the reread catalog shows it; a controlled Switch otherwise snaps
  // back to the old value while the toggle saves. A failed toggle drops it, so the row reverts.
  const [pending, setPending] = useState<boolean | null>(null);
  const enabled = pending ?? persona.enabled;
  if (pending !== null && pending === persona.enabled) setPending(null);
  const marker = personaRowMarker(
    {
      removed: persona.removed,
      blocked:
        !persona.removed &&
        persona.availability !== "available" &&
        persona.blockedReasons.length > 0,
      overrideLabel: persona.overridesFolder === null ? null : persona.originLabel,
    },
    resolve,
  );
  return (
    <View
      className={cn(
        // The Import rows' height (D16). The padding sits on the text, not the row, so Android's
        // 48 dp switch fits inside min-h-14 instead of growing the row.
        "min-h-14 flex-row items-center gap-3 px-4",
        props.borderTop && "border-t border-border-subtle",
      )}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          marker === null
            ? persona.displayName
            : gt("{name}, {status}", { name: persona.displayName, status: marker.label })
        }
        accessibilityHint={gt("Opens its details and actions")}
        disabled={props.busy}
        onPress={props.onOpen}
        className="min-w-0 flex-1 gap-1 py-3 active:opacity-70"
      >
        <Text
          textRole="body"
          className={
            persona.enabled && !persona.removed ? "text-foreground" : "text-foreground-muted"
          }
          numberOfLines={1}
        >
          {persona.displayName}
        </Text>
        {marker === null ? null : (
          <Text
            className={cn(
              "text-sm",
              marker.tone === "danger" ? "text-danger-foreground" : "text-foreground-muted",
            )}
            numberOfLines={1}
          >
            {marker.label}
          </Text>
        )}
      </Pressable>
      {persona.removed ? null : (
        <ThemedSwitch
          // React Native's Switch sets alignSelf: flex-start, which ignores the row's centring.
          style={{ alignSelf: "center" }}
          value={enabled}
          // Not disabled while a change saves, since a dimmed switch reads as a redraw.
          disabled={!props.canOperate}
          accessibilityLabel={gt("Enable {name}", { name: persona.displayName })}
          onValueChange={(next) => {
            // One change at a time: a second tap before the reread lands would race it.
            if (pending !== null) return;
            setPending(next);
            void props.onToggle(next).then((saved) => {
              if (!saved) setPending(null);
            });
          }}
        />
      )}
    </View>
  );
}

/** One source folder: its path on one line, its status, git nudges, and a menu to stop reading it. */
function FolderRow(props: {
  readonly folder: AgentPersonaLibraryFolder;
  readonly configured: boolean | undefined;
  readonly borderTop: boolean;
  readonly locked: boolean;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { folder } = props;
  const nudges = agentPersonaFolderNudges(folder.git, resolve);
  const missing = !folder.exists && props.configured !== false;
  return (
    <View
      className={cn(
        "flex-row items-center gap-2 py-2 pl-4 pr-1",
        props.borderTop && "border-t border-border-subtle",
      )}
    >
      <View className="min-w-0 flex-1 gap-0.5 py-1">
        <Text textRole="body" className="text-foreground" numberOfLines={1} ellipsizeMode="middle">
          {folder.configuredPath}
        </Text>
        {folder.path !== folder.configuredPath ? (
          <Text className="text-sm text-foreground-muted" numberOfLines={1} ellipsizeMode="middle">
            {folder.path}
          </Text>
        ) : null}
        <Text
          className={cn("text-sm", missing ? "text-danger-foreground" : "text-foreground-muted")}
        >
          {agentPersonaFolderStatusLabel(folder, props.configured, resolve)}
        </Text>
        {nudges.map((nudge) => (
          <Text key={nudge} className="text-sm text-foreground">
            {nudge}
          </Text>
        ))}
      </View>
      <Menu
        actions={[
          {
            id: "remove",
            title: gt("Stop reading this folder"),
            attributes: { destructive: true, disabled: props.locked },
          },
        ]}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === "remove") props.onRemove();
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Actions for {path}", { path: folder.configuredPath })}
          className="size-11 items-center justify-center"
        >
          <SymbolView
            name="ellipsis"
            size={18}
            tintColorClassName="accent-icon"
            type="monochrome"
          />
        </Pressable>
      </Menu>
    </View>
  );
}
