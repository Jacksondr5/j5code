import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import { playbookStepLabel } from "@t3tools/client-runtime/j5/playbooks";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { PlaybookSource } from "@t3tools/contracts/j5";
import { T, useGT, Var } from "gt-react-native";
import { useCallback, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, Share, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { environmentProjects } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnectionStatus } from "../../state/use-remote-environment-registry";
import { AgentFolderPickerModal } from "../agents/AgentFolderPickerModal";
import { useOwnedEnvironmentIds } from "../sharing/guestAccess";
import { j5Environment } from "../state";
import { useStartPlaybookConversation } from "./startPlaybookConversation";

export function PlaybookLibrarySettingsSection({
  environmentId,
}: {
  environmentId: EnvironmentId | null;
}) {
  const { connectedEnvironments } = useRemoteConnectionStatus();
  // Playbooks are managed on the servers the person owns (People and access AC27).
  const owned = useOwnedEnvironmentIds();
  const environments = connectedEnvironments.filter((entry) => owned.has(entry.environmentId));
  const environment = environments.find((entry) => entry.environmentId === environmentId);
  return environment ? (
    <PlaybookLibrary
      key={environment.environmentId}
      environmentId={environment.environmentId}
      label={environment.environmentLabel}
      environments={environments.map((entry) => ({
        environmentId: entry.environmentId,
        label: entry.environmentLabel,
      }))}
    />
  ) : (
    <Text className="p-4 text-foreground-muted">
      <T>No environment connected.</T>
    </Text>
  );
}

function PlaybookLibrary({
  environmentId,
  label,
  environments,
}: {
  environmentId: EnvironmentId;
  label: string;
  environments: ReadonlyArray<{ environmentId: EnvironmentId; label: string }>;
}) {
  const gt = useGT();
  const [projectId, setProjectId] = useState<ProjectId | null>(null);
  // As upstream's pickers: an archived project is not offered, but the chosen one stays listed.
  const projects = useAtomValue(environmentProjects.projectsAtom).filter(
    (project) =>
      project.environmentId === environmentId &&
      (project.archivedAt == null || project.id === projectId),
  );
  const project = projects.find((entry) => entry.id === projectId) ?? null;
  // A project's .j5/playbooks files join the list and win over a same-named library copy.
  const scope = project ? { projectId: project.id } : {};
  const query = useEnvironmentQuery(j5Environment.playbookLibrary({ environmentId, input: scope }));
  const sources = useEnvironmentQuery(j5Environment.playbookSources({ environmentId, input: {} }));
  const canOperate = useAtomValue(j5Environment.savePlaybook.permissionAtom(environmentId));
  const save = useAtomCommand(j5Environment.savePlaybook, { reportFailure: false });
  const setFolders = useAtomCommand(j5Environment.setPlaybookFolders, { reportFailure: false });
  const exportDefinition = useAtomCommand(j5Environment.exportPlaybook, { reportFailure: false });
  const remove = useAtomCommand(j5Environment.deletePlaybook, { reportFailure: false });
  const rename = useAtomCommand(j5Environment.renamePlaybook, { reportFailure: false });
  const [picking, setPicking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [name, setName] = useState("");
  const [yaml, setYaml] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startConversation = useStartPlaybookConversation(environmentId);
  const openConversation = (playbook: string | null) =>
    void act(() => startConversation({ playbook, projects, projectId: project?.id ?? null }));
  const [details, setDetails] = useState<string | null>(null);
  const [copyTarget, setCopyTarget] = useState<{
    name: string;
    destination: EnvironmentId;
    source: PlaybookSource;
  } | null>(null);
  const [renameTarget, setRenameTarget] = useState<{
    name: string;
    title: string;
    source: PlaybookSource;
  } | null>(null);
  const canSaveDestination = useAtomValue(
    j5Environment.savePlaybook.permissionAtom(copyTarget?.destination ?? environmentId),
  );
  const folderPaths = (sources.data?.folders ?? []).flatMap((entry) =>
    entry.source.kind === "folder" ? [entry.source.path] : [],
  );
  const detail = query.data?.playbooks.find((entry) => entry.name === details);
  const { refresh } = query;
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );
  async function act(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await settlePromise(operation);
    setBusy(false);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setError(cause instanceof Error ? cause.message : gt("Playbook action failed."));
      return;
    }
    query.refresh();
    sources.refresh();
  }
  async function changeFolders(folders: string[]) {
    const result = await setFolders({ environmentId, input: { folders } });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  }
  const closeEditor = () => {
    if (!busy) {
      setImporting(false);
      setCopyTarget(null);
      setRenameTarget(null);
      setName("");
      setYaml("");
      setError(null);
    }
  };
  return (
    <>
      <View className="flex-row items-center justify-between gap-3 p-4">
        {projects.length > 0 ? (
          <Menu
            actions={[
              { id: "", title: gt("Library only"), state: project ? "off" : "on" },
              ...projects.map((entry) => ({
                id: entry.id,
                title: entry.title,
                state: entry.id === project?.id ? ("on" as const) : ("off" as const),
              })),
            ]}
            onPressAction={({ nativeEvent }) =>
              setProjectId(nativeEvent.event ? (nativeEvent.event as ProjectId) : null)
            }
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Project playbooks")}
              className="flex-1"
            >
              <Text className="text-sm text-foreground">
                {project?.title ?? gt("Library only")} ▾
              </Text>
            </Pressable>
          </Menu>
        ) : (
          <Text className="flex-1 text-sm text-foreground-muted">
            <T>Available in every project.</T>
          </Text>
        )}
        <Menu
          actions={[
            {
              id: "create",
              title: gt("Create playbook"),
              attributes: { disabled: busy || !canOperate },
            },
            {
              id: "import",
              title: gt("Import YAML"),
              attributes: { disabled: busy || !canOperate },
            },
            {
              id: "folder",
              title: gt("Add source folder"),
              attributes: { disabled: busy || !canOperate || !sources.data },
            },
            {
              id: "refresh",
              title: gt("Refresh", { $context: "verb, menu item that reloads the playbook list" }),
              attributes: { disabled: busy },
            },
          ]}
          onPressAction={({ nativeEvent }) => {
            const action = nativeEvent.event;
            if (action === "create") openConversation(null);
            else if (action === "import") {
              setError(null);
              setImporting(true);
            } else if (action === "folder") setPicking(true);
            else {
              query.refresh();
              sources.refresh();
            }
          }}
        >
          <Pressable accessibilityRole="button" accessibilityLabel={gt("Playbook library actions")}>
            <Text className="text-primary">
              <T>Add / manage</T>
            </Text>
          </Pressable>
        </Menu>
      </View>
      {project ? (
        <Text className="px-4 pb-3 text-xs text-foreground-muted">
          <T>
            Includes <Var>{project.title}</Var>'s <Var>{".j5/playbooks"}</Var> folder. Those
            override a library playbook with the same name in that project.
          </T>
        </Text>
      ) : null}
      {error || sources.error || query.error ? (
        <Text accessibilityRole="alert" className="px-4 pb-3 text-danger-foreground">
          {error ?? sources.error ?? query.error}
        </Text>
      ) : null}
      {query.isPending && !query.data ? (
        <Text className="p-4">
          <T>Loading playbooks…</T>
        </Text>
      ) : null}
      {query.data?.playbooks.length === 0 ? (
        <View className="gap-1 p-4">
          <Text className="text-foreground">
            <T>No playbooks yet</T>
          </Text>
          <Text className="text-sm text-foreground-muted">
            <T>Create a repeatable workflow with your agent, or import YAML.</T>
          </Text>
        </View>
      ) : null}
      {query.data?.playbooks.map((playbook) => {
        const source = playbook.source ?? { kind: "environment" };
        return (
          <View key={playbook.name} className="gap-2 border-t border-border p-4">
            <View className="flex-row items-center justify-between gap-3">
              <Text className="flex-1 font-semibold text-foreground">{playbook.title}</Text>
              <Menu
                actions={[
                  {
                    id: "chat",
                    title: gt("Prepare chat"),
                    attributes: { disabled: busy || !!playbook.issue },
                  },
                  {
                    id: "steps",
                    title: gt("View steps"),
                    attributes: { disabled: !!playbook.issue },
                  },
                  {
                    id: "export",
                    title: gt("Export YAML"),
                    attributes: { disabled: busy || !!playbook.issue },
                  },
                  {
                    id: "rename",
                    title:
                      source.kind === "folder"
                        ? gt("Rename unavailable: edit source folder")
                        : gt("Rename", { $context: "verb, menu item that renames a playbook" }),
                    attributes: {
                      disabled: busy || !canOperate || source.kind === "folder" || !!playbook.issue,
                    },
                  },
                  ...environments
                    .filter(
                      (entry) =>
                        entry.environmentId !== environmentId || source.kind !== "environment",
                    )
                    .map((entry) => ({
                      id: `copy:${entry.environmentId}`,
                      title:
                        entry.environmentId === environmentId
                          ? gt("Copy to library")
                          : gt("Copy to {environment}", { environment: entry.label }),
                      attributes: { disabled: busy || !!playbook.issue },
                    })),
                  {
                    id: "delete",
                    title:
                      source.kind === "folder"
                        ? gt("Delete unavailable: edit source folder")
                        : gt("Delete", { $context: "verb, menu item that deletes a playbook" }),
                    attributes: { disabled: busy || !canOperate || source.kind === "folder" },
                  },
                ]}
                onPressAction={({ nativeEvent }) => {
                  const action = nativeEvent.event;
                  if (action === "chat") openConversation(playbook.name);
                  else if (action === "steps") setDetails(playbook.name);
                  else if (action.startsWith("copy:")) {
                    const destination = environments.find(
                      (entry) => `copy:${entry.environmentId}` === action,
                    );
                    if (destination) {
                      setError(null);
                      setName(playbook.name);
                      setCopyTarget({
                        name: playbook.name,
                        source,
                        destination: destination.environmentId,
                      });
                    }
                  } else if (action === "rename") {
                    setError(null);
                    setRenameTarget({ name: playbook.name, title: playbook.title, source });
                  } else if (action === "export")
                    void act(async () => {
                      const result = await exportDefinition({
                        environmentId,
                        input: { ...scope, name: playbook.name, source },
                      });
                      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                      await Share.share({
                        title: result.value.fileName,
                        message: result.value.yaml,
                      });
                    });
                  else if (action === "delete")
                    Alert.alert(
                      gt("Delete playbook"),
                      gt("Delete {title}?", { title: playbook.title }),
                      [
                        { text: gt("Cancel"), style: "cancel" },
                        {
                          text: gt("Delete", {
                            $context: "verb, button that confirms deleting a playbook",
                          }),
                          style: "destructive",
                          onPress: () =>
                            void act(async () => {
                              const result = await remove({
                                environmentId,
                                input: { ...scope, name: playbook.name, source },
                              });
                              if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                            }),
                        },
                      ],
                    );
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("More actions for {title}", { title: playbook.title })}
                >
                  <Text className="text-foreground-muted">•••</Text>
                </Pressable>
              </Menu>
            </View>
            <Text className="text-sm text-foreground-muted">{playbook.description}</Text>
            <Text className="text-xs text-foreground-muted">
              {gt("{count, plural, one {{count} step} other {{count} steps}}", {
                count: playbook.stepCount,
              })}
              {source.kind === "folder"
                ? ` · ${gt("From source folder on {environment}", { environment: label })}`
                : ""}
              {source.kind === "workspace"
                ? ` · ${
                    project
                      ? gt("From {project} on {environment}", {
                          project: project.title,
                          environment: label,
                        })
                      : gt("From project on {environment}", { environment: label })
                  }`
                : ""}
              {source.kind === "environment"
                ? ` · ${gt("Library on {environment}", { environment: label })}`
                : ""}
              {playbook.overridesLibrary ? ` · ${gt("Overrides library copy")}` : ""}
            </Text>
            {playbook.issue ? (
              <Text accessibilityRole="alert" className="text-danger-foreground">
                {playbook.issue.message}
              </Text>
            ) : null}
            {(playbook.warnings ?? []).map((warning) => (
              <Text
                accessibilityRole="alert"
                key={`${warning.stepId}:${warning.code}`}
                className="text-warning-foreground"
              >
                {warning.message}
              </Text>
            ))}
          </View>
        );
      })}
      {sources.data?.folders
        .filter((entry) => entry.source.kind === "folder" || entry.issue)
        .map((entry) => (
          <View key={entry.path} className="gap-2 border-t border-border p-4">
            <Text className="text-sm text-foreground-muted">
              {entry.source.kind === "folder" ? entry.path : gt("Environment library")}
            </Text>
            {entry.issue ? (
              <Text accessibilityRole="alert" className="text-danger-foreground">
                {entry.issue.message}
              </Text>
            ) : null}
            {entry.source.kind === "folder" ? (
              <Pressable
                accessibilityRole="button"
                disabled={!canOperate || busy}
                onPress={() =>
                  void act(() =>
                    changeFolders(
                      folderPaths.filter(
                        (folder) => entry.source.kind !== "folder" || folder !== entry.source.path,
                      ),
                    ),
                  )
                }
              >
                <Text className="text-primary">
                  <T>Remove source</T>
                </Text>
              </Pressable>
            ) : null}
          </View>
        ))}
      {picking ? (
        <AgentFolderPickerModal
          environmentId={environmentId}
          environmentLabel={label}
          onClose={() => setPicking(false)}
          onSelect={(path) => {
            setPicking(false);
            void act(() => changeFolders([...folderPaths, path]));
          }}
        />
      ) : null}
      {detail ? (
        <Modal
          visible
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setDetails(null)}
        >
          {/* SafeAreaView takes no className, so the theme surface and flex go on a View. */}
          <View className="flex-1 bg-sheet">
            <SafeAreaView style={{ flex: 1 }}>
              {/* The persona sheets' header: the title, and Done at the top. */}
              <View className="flex-row items-center justify-between gap-3 px-5 py-3">
                <Text className="min-w-0 shrink text-xl font-t3-semibold" numberOfLines={1}>
                  {detail.title}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setDetails(null)}
                  className="px-3 py-2"
                >
                  <Text>
                    <T context="button that closes the playbook steps sheet">Done</T>
                  </Text>
                </Pressable>
              </View>
              <ScrollView contentContainerClassName="gap-3 px-5 pb-6">
                <Text className="text-foreground-muted">{detail.description}</Text>
                {detail.steps.map((step, index) => (
                  <Text key={step.id}>{playbookStepLabel(step, index)}</Text>
                ))}
              </ScrollView>
            </SafeAreaView>
          </View>
        </Modal>
      ) : null}
      {importing || copyTarget || renameTarget ? (
        <Modal
          visible
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={closeEditor}
        >
          {/* SafeAreaView takes no className, so the theme surface and flex go on a View. */}
          <View className="flex-1 bg-sheet">
            <SafeAreaView style={{ flex: 1 }}>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 p-4">
                <Text className="text-xl font-semibold text-foreground">
                  {renameTarget
                    ? gt("Rename playbook")
                    : copyTarget
                      ? gt("Copy playbook")
                      : gt("Import playbook")}
                </Text>
                <Text className="text-foreground-muted">
                  <T>Available in every project on the environment.</T>
                </Text>
                <TextInput
                  accessibilityLabel={renameTarget ? gt("Playbook title") : gt("Playbook name")}
                  placeholder={
                    renameTarget
                      ? gt("Title", { $context: "placeholder for a playbook's title" })
                      : "release-review"
                  }
                  value={renameTarget ? renameTarget.title : name}
                  onChangeText={(value) =>
                    renameTarget
                      ? setRenameTarget({ ...renameTarget, title: value })
                      : setName(value)
                  }
                  editable={!busy}
                  autoCapitalize="none"
                  className="rounded-lg border border-border p-3 text-foreground"
                />
                {importing ? (
                  <TextInput
                    accessibilityLabel={gt("Playbook YAML")}
                    placeholder={gt("Paste YAML")}
                    value={yaml}
                    onChangeText={setYaml}
                    editable={!busy}
                    multiline
                    className="min-h-48 rounded-lg border border-border p-3 text-foreground"
                  />
                ) : null}
                {error ? (
                  <Text accessibilityRole="alert" className="text-danger-foreground">
                    {error}
                  </Text>
                ) : null}
                <View className="flex-row justify-end gap-4">
                  <Pressable accessibilityRole="button" disabled={busy} onPress={closeEditor}>
                    <Text>
                      <T>Cancel</T>
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={
                      busy ||
                      !canSaveDestination ||
                      (renameTarget
                        ? !renameTarget.title.trim()
                        : !name.trim() || (importing && !yaml.trim()))
                    }
                    onPress={() =>
                      void act(async () => {
                        if (renameTarget) {
                          const result = await rename({
                            environmentId,
                            input: { ...scope, ...renameTarget, title: renameTarget.title.trim() },
                          });
                          if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                          setRenameTarget(null);
                        } else {
                          let text = yaml;
                          if (copyTarget) {
                            const result = await exportDefinition({
                              environmentId,
                              input: { ...scope, name: copyTarget.name, source: copyTarget.source },
                            });
                            if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                            text = result.value.yaml;
                          }
                          const result = await save({
                            environmentId: copyTarget?.destination ?? environmentId,
                            input: { name, yaml: text },
                          });
                          if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                          setImporting(false);
                          setCopyTarget(null);
                          setName("");
                          setYaml("");
                        }
                      })
                    }
                  >
                    <Text className="text-primary">
                      {renameTarget
                        ? gt("Save", { $context: "verb, button that saves the renamed playbook" })
                        : copyTarget
                          ? gt("Copy", { $context: "verb, button that copies the playbook" })
                          : gt("Import", {
                              $context: "verb, button that imports the playbook YAML",
                            })}
                    </Text>
                  </Pressable>
                </View>
              </ScrollView>
            </SafeAreaView>
          </View>
        </Modal>
      ) : null}
    </>
  );
}
