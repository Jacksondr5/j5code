import { useAtomValue } from "@effect/atom-react";
import { playbookStepLabel } from "@t3tools/client-runtime/j5/playbooks";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { PLAYBOOK_MAX_BYTES, type PlaybookSource } from "@t3tools/contracts/j5";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { MoreHorizontalIcon, PlusIcon, RefreshCwIcon } from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useEffect, useState } from "react";
import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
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
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";

import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  MenuSub,
  MenuSubTrigger,
  MenuSubPopup,
} from "../../components/ui/menu";
import { toastManager } from "../../components/ui/toast";
import { useEnvironments } from "../../state/environments";
import { environmentProjects } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { AgentFolderPickerDialog } from "../agents/AgentFolderPickerDialog";
import { useOwnedEnvironmentIds } from "../sharing/access";
import { j5Environment } from "../state";
import { playbookImportName } from "./importPlaybookFile";
import { PlaybookConversationDialog } from "./PlaybookConversationDialog";

/** Shares the Personas page's environment selection; a selected project adds its own playbooks. */
export function PlaybookLibrarySettings({
  environmentId,
}: {
  environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const { environments: connected } = useEnvironments();
  // Settings manages the servers the person owns (People and access AC27).
  const owned = useOwnedEnvironmentIds();
  const environments = connected.filter((entry) => owned.has(entry.environmentId));
  const environment = environments.find((entry) => entry.environmentId === environmentId);
  return environment ? (
    <PlaybookLibrary
      key={environment.environmentId}
      environmentId={environment.environmentId}
      label={environment.label}
      environments={environments}
    />
  ) : (
    <SettingsSection title={gt("Playbooks")} id="playbooks">
      <SettingsRow title={gt("No environment connected")} />
    </SettingsSection>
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
  const messages = useMessages();
  const gt = useGT();
  const projects = useAtomValue(environmentProjects.projectsAtom).filter(
    (project) => project.environmentId === environmentId,
  );
  const [projectId, setProjectId] = useState<ProjectId | null>(null);
  const project = projects.find((entry) => entry.id === projectId) ?? null;
  // A project's .j5/playbooks files join the list and win over a same-named library copy.
  const scope = project ? { projectId: project.id } : {};
  const query = useEnvironmentQuery(j5Environment.playbookLibrary({ environmentId, input: scope }));
  const sources = useEnvironmentQuery(j5Environment.playbookSources({ environmentId, input: {} }));
  const canOperate = useAtomValue(j5Environment.savePlaybook.permissionAtom(environmentId));
  const save = useAtomCommand(j5Environment.savePlaybook, { reportFailure: false });
  const setFolders = useAtomCommand(j5Environment.setPlaybookFolders, { reportFailure: false });
  const exportDefinition = useAtomCommand(j5Environment.exportPlaybook, { reportFailure: false });
  const rename = useAtomCommand(j5Environment.renamePlaybook, { reportFailure: false });
  const remove = useAtomCommand(j5Environment.deletePlaybook, { reportFailure: false });
  const [picking, setPicking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [name, setName] = useState("");
  const [yaml, setYaml] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conversation, setConversation] = useState<{ name: string | null } | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<{
    name: string;
    title: string;
    source: PlaybookSource;
  } | null>(null);
  const [copyTarget, setCopyTarget] = useState<{
    name: string;
    targetName: string;
    source: PlaybookSource;
    destination: EnvironmentId;
  } | null>(null);
  const overridesFolder =
    copyTarget?.source.kind === "folder" &&
    copyTarget.destination === environmentId &&
    copyTarget.targetName.trim() === copyTarget.name;
  const canSaveDestination = useAtomValue(
    j5Environment.savePlaybook.permissionAtom(copyTarget?.destination ?? environmentId),
  );
  const folderPaths = (sources.data?.folders ?? []).flatMap((entry) =>
    entry.source.kind === "folder" ? [entry.source.path] : [],
  );
  const detail = query.data?.playbooks.find((entry) => entry.name === details);
  const { refresh } = query;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- rereads the library when the window regains focus, since Playbooks change on disk.
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  async function act(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await operation();
      query.refresh();
      sources.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt("Playbook action failed."));
    }
    setBusy(false);
  }
  async function changeFolders(folders: string[]) {
    const result = await setFolders({ environmentId, input: { folders } });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  }
  async function copy(target: NonNullable<typeof copyTarget>) {
    const exported = await exportDefinition({
      environmentId,
      input: { ...scope, name: target.name, source: target.source },
    });
    if (exported._tag === "Failure") throw squashAtomCommandFailure(exported);
    const result = await save({
      environmentId: target.destination,
      input: {
        name: target.targetName.trim(),
        yaml: exported.value.yaml,
        ...(overridesFolder ? { overrideFolder: true } : {}),
      },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    toastManager.add({
      type: "success",
      title: gt("Playbook copied"),
      description: gt("Available across the destination environment. Copies remain independent."),
    });
    setCopyTarget(null);
  }
  const startCopy = (name: string, source: PlaybookSource, destination: EnvironmentId) => {
    setError(null);
    setCopyTarget({ name, targetName: name, source, destination });
  };
  return (
    <>
      <SettingsSection
        title={gt("Playbooks")}
        id="playbooks"
        headerAction={
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={!canOperate || busy}
              onClick={() => setConversation({ name: null })}
            >
              <PlusIcon className="size-3" />
              <T>Create playbook</T>
            </Button>
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={!canOperate || busy}
              onClick={() => {
                setError(null);
                setImporting(true);
              }}
            >
              <T>Import YAML</T>
            </Button>
            <Menu>
              <MenuTrigger
                aria-label={gt("Playbook library actions")}
                render={<Button size="icon-xs" variant="ghost-muted" />}
              >
                <MoreHorizontalIcon className="size-3.5" />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem
                  disabled={busy || query.isPending}
                  onClick={() => {
                    query.refresh();
                    sources.refresh();
                  }}
                >
                  <RefreshCwIcon />
                  <T context="verb, menu item that reloads the playbook library">Refresh</T>
                </MenuItem>
                <MenuItem
                  disabled={!canOperate || busy || !sources.data}
                  onClick={() => setPicking(true)}
                >
                  <T>Add source folder</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        }
      >
        {projects.length > 0 ? (
          <SettingsRow
            title={gt("Project", { $context: "noun, settings row that picks a project" })}
            description={gt(
              "Also show a project's own playbooks from its {folder} folder. They override a library playbook with the same name in that project.",
              { folder: ".j5/playbooks" },
            )}
            control={
              <Select
                items={[
                  { value: "", label: gt("Library only") },
                  ...projects.map((entry) => ({ value: entry.id, label: entry.title })),
                ]}
                value={project?.id ?? ""}
                onValueChange={(value) => setProjectId(value ? (value as ProjectId) : null)}
              >
                <SelectTrigger aria-label={gt("Project playbooks")} className="w-40" size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="">
                    <T>Library only</T>
                  </SelectItem>
                  {projects.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {entry.title}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
        ) : null}
        {(error && !importing && !renameTarget && !copyTarget) || query.error || sources.error ? (
          <SettingsRow
            title={gt("Playbooks unavailable")}
            status={
              <p role="alert" className="text-destructive">
                {error ?? query.error ?? sources.error}
              </p>
            }
          />
        ) : null}
        {query.isPending && !query.data ? (
          <SettingsRow title={gt("Loading playbooks…")} role="status" />
        ) : null}
        {query.data?.playbooks.length === 0 ? (
          <SettingsRow
            title={gt("No playbooks yet")}
            description={gt("Create a repeatable workflow with your agent, or import a YAML file.")}
          />
        ) : null}
        {query.data?.playbooks.map((playbook) => {
          const source = playbook.source ?? { kind: "environment" };
          return (
            <SettingsRow
              key={playbook.name}
              title={playbook.title}
              description={playbook.description}
              status={
                <>
                  <span>
                    {gt("{count, plural, one {{count} step} other {{count} steps}}", {
                      count: playbook.stepCount,
                    })}
                    {source.kind === "folder" ? ` · ${gt("From source folder")}` : ""}
                    {source.kind === "workspace"
                      ? ` · ${project ? gt("From {project}", { project: project.title }) : gt("From project")}`
                      : ""}
                    {playbook.overridesLibrary ? ` · ${gt("Overrides library copy")}` : ""}
                    {playbook.overridesFolder ? ` · ${gt("Overrides team folder")}` : ""}
                  </span>
                  {playbook.issue ? (
                    <p role="alert" className="text-destructive">
                      {playbook.issue.message}
                    </p>
                  ) : null}
                  {(playbook.warnings ?? []).map((warning) => (
                    <p
                      role="status"
                      key={`${warning.stepId}:${warning.code}`}
                      className="text-warning"
                    >
                      {warning.message}
                    </p>
                  ))}
                </>
              }
              control={
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !!playbook.issue}
                    onClick={() => setConversation({ name: playbook.name })}
                  >
                    <T>Prepare chat</T>
                  </Button>
                  <Menu>
                    <MenuTrigger
                      disabled={busy}
                      aria-label={gt("More actions for {title}", { title: playbook.title })}
                      render={<Button size="icon-sm" variant="ghost" />}
                    >
                      <MoreHorizontalIcon className="size-4" />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem
                        disabled={!!playbook.issue}
                        onClick={() => setDetails(playbook.name)}
                      >
                        <T>View steps</T>
                      </MenuItem>
                      <MenuItem
                        disabled={!!playbook.issue}
                        onClick={() =>
                          void act(async () => {
                            const result = await exportDefinition({
                              environmentId,
                              input: { ...scope, name: playbook.name, source },
                            });
                            if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                            const url = URL.createObjectURL(
                              new Blob([result.value.yaml], { type: "application/yaml" }),
                            );
                            const anchor = document.createElement("a");
                            anchor.href = url;
                            anchor.download = result.value.fileName;
                            anchor.click();
                            setTimeout(() => URL.revokeObjectURL(url), 30_000);
                          })
                        }
                      >
                        <T>Export YAML</T>
                      </MenuItem>
                      <MenuItem
                        disabled={!canOperate || source.kind === "folder" || !!playbook.issue}
                        onClick={() => {
                          setError(null);
                          setRenameTarget({ name: playbook.name, title: playbook.title, source });
                        }}
                      >
                        {source.kind === "folder"
                          ? gt("Rename unavailable: edit source folder")
                          : gt("Rename", { $context: "verb, menu item that renames a playbook" })}
                      </MenuItem>
                      {source.kind !== "environment" ? (
                        <MenuItem
                          disabled={!canOperate || !!playbook.issue}
                          onClick={() => startCopy(playbook.name, source, environmentId)}
                        >
                          <T>Copy to library</T>
                        </MenuItem>
                      ) : null}
                      {environments.length > 1 ? (
                        <MenuSub>
                          <MenuSubTrigger disabled={!!playbook.issue}>
                            <T>Copy to environment</T>
                          </MenuSubTrigger>
                          <MenuSubPopup>
                            {environments
                              .filter((entry) => entry.environmentId !== environmentId)
                              .map((entry) => (
                                <MenuItem
                                  key={entry.environmentId}
                                  onClick={() =>
                                    startCopy(playbook.name, source, entry.environmentId)
                                  }
                                >
                                  {entry.label}
                                </MenuItem>
                              ))}
                          </MenuSubPopup>
                        </MenuSub>
                      ) : null}
                      <MenuSeparator />
                      <MenuItem
                        variant="destructive"
                        disabled={!canOperate || source.kind === "folder"}
                        onClick={() => {
                          if (window.confirm(gt("Delete {title}?", { title: playbook.title })))
                            void act(async () => {
                              const result = await remove({
                                environmentId,
                                input: { ...scope, name: playbook.name, source },
                              });
                              if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                            });
                        }}
                      >
                        {source.kind === "folder"
                          ? gt("Delete unavailable: edit source folder")
                          : gt("Delete", { $context: "verb, menu item that deletes a playbook" })}
                      </MenuItem>
                    </MenuPopup>
                  </Menu>
                </>
              }
            />
          );
        })}
      </SettingsSection>
      {(sources.data?.folders ?? []).some(
        (entry) => entry.source.kind === "folder" || entry.issue,
      ) ? (
        <SettingsSection title={gt("Playbook sources")}>
          {sources.data?.folders
            .filter((entry) => entry.source.kind === "folder" || entry.issue)
            .map((entry) => (
              <SettingsRow
                key={entry.path}
                title={entry.source.kind === "folder" ? entry.path : gt("Environment library")}
                status={
                  entry.issue ? (
                    <p role="alert" className="text-destructive">
                      {entry.issue.message}
                    </p>
                  ) : (
                    gt("Read-only source")
                  )
                }
                control={
                  entry.source.kind === "folder" ? (
                    <Menu>
                      <MenuTrigger
                        aria-label={gt("Actions for source {path}", { path: entry.path })}
                        render={<Button size="icon-sm" variant="ghost" />}
                      >
                        <MoreHorizontalIcon className="size-4" />
                      </MenuTrigger>
                      <MenuPopup align="end">
                        <MenuItem
                          disabled={!canOperate || busy}
                          onClick={() =>
                            void act(() =>
                              changeFolders(
                                folderPaths.filter(
                                  (folder) =>
                                    entry.source.kind !== "folder" || folder !== entry.source.path,
                                ),
                              ),
                            )
                          }
                        >
                          <T>Remove source</T>
                        </MenuItem>
                      </MenuPopup>
                    </Menu>
                  ) : undefined
                }
              />
            ))}
        </SettingsSection>
      ) : null}
      {picking ? (
        <AgentFolderPickerDialog
          environmentId={environmentId}
          environmentLabel={label}
          title={gt("Add playbook source folder")}
          confirmLabel={gt("Add folder")}
          onClose={() => setPicking(false)}
          onSelect={(path) => {
            setPicking(false);
            void act(() => changeFolders([...folderPaths, path]));
          }}
        />
      ) : null}
      {conversation ? (
        <PlaybookConversationDialog
          environmentId={environmentId}
          name={conversation.name}
          projectId={project?.id ?? null}
          onClose={() => setConversation(null)}
        />
      ) : null}
      {detail ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setDetails(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{detail.title}</DialogTitle>
              <DialogDescription>{detail.description}</DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <ol className="space-y-2 text-sm">
                {detail.steps.map((step, index) => (
                  <li key={step.id}>{playbookStepLabel(step, index, messages)}</li>
                ))}
              </ol>
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDetails(null)}>
                <T context="verb, button that closes the playbook steps dialog">Close</T>
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      ) : null}
      {renameTarget ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setRenameTarget(null);
          }}
        >
          <DialogPopup>
            <form
              className="flex min-h-0 flex-col"
              onSubmit={(event) => {
                event.preventDefault();
                void act(async () => {
                  const result = await rename({
                    environmentId,
                    input: { ...scope, ...renameTarget, title: renameTarget.title.trim() },
                  });
                  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                  setRenameTarget(null);
                });
              }}
            >
              <DialogHeader>
                <DialogTitle>
                  <T>Rename playbook</T>
                </DialogTitle>
              </DialogHeader>
              <DialogPanel>
                <Input
                  autoFocus
                  aria-label={gt("Playbook title")}
                  value={renameTarget.title}
                  disabled={busy}
                  onChange={(event) =>
                    setRenameTarget({ ...renameTarget, title: event.currentTarget.value })
                  }
                />
                {error ? (
                  <p role="alert" className="mt-3 text-sm text-destructive">
                    {error}
                  </p>
                ) : null}
              </DialogPanel>
              <DialogFooter>
                <Button
                  variant="outline"
                  type="button"
                  disabled={busy}
                  onClick={() => setRenameTarget(null)}
                >
                  <T>Cancel</T>
                </Button>
                <Button type="submit" disabled={busy || !renameTarget.title.trim()}>
                  <T context="verb, saves the new playbook title">Save</T>
                </Button>
              </DialogFooter>
            </form>
          </DialogPopup>
        </Dialog>
      ) : null}
      {copyTarget ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setCopyTarget(null);
          }}
        >
          <DialogPopup>
            <form
              className="flex min-h-0 flex-col"
              onSubmit={(event) => {
                event.preventDefault();
                void act(() => copy(copyTarget));
              }}
            >
              <DialogHeader>
                <DialogTitle>
                  <T>Copy playbook</T>
                </DialogTitle>
                <DialogDescription>
                  <T>
                    Name the copy. It will be available in every project on{" "}
                    <Var>
                      {environments.find((entry) => entry.environmentId === copyTarget.destination)
                        ?.label ?? label}
                    </Var>
                    .
                  </T>
                </DialogDescription>
              </DialogHeader>
              <DialogPanel>
                {overridesFolder ? (
                  <p className="mb-3 text-sm text-muted-foreground">
                    <T>
                      The library copy hides later updates from the team folder. Removing the
                      library copy restores the team version.
                    </T>
                  </p>
                ) : null}
                <Input
                  autoFocus
                  aria-label={gt("Name for the copied playbook")}
                  value={copyTarget.targetName}
                  disabled={busy}
                  onChange={(event) =>
                    setCopyTarget({ ...copyTarget, targetName: event.currentTarget.value })
                  }
                />
                {error ? (
                  <p role="alert" className="mt-3 text-sm text-destructive">
                    {error}
                  </p>
                ) : null}
              </DialogPanel>
              <DialogFooter>
                <Button
                  variant="outline"
                  type="button"
                  disabled={busy}
                  onClick={() => setCopyTarget(null)}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  type="submit"
                  disabled={busy || !canSaveDestination || !copyTarget.targetName.trim()}
                >
                  <T context="verb, button that copies the playbook">Copy</T>
                </Button>
              </DialogFooter>
            </form>
          </DialogPopup>
        </Dialog>
      ) : null}
      {importing ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setImporting(false);
          }}
        >
          <DialogPopup>
            <form
              className="flex min-h-0 flex-col"
              onSubmit={(event) => {
                event.preventDefault();
                void act(async () => {
                  const result = await save({ environmentId, input: { name, yaml } });
                  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                  setImporting(false);
                  setName("");
                  setYaml("");
                });
              }}
            >
              <DialogHeader>
                <DialogTitle>
                  <T>Import playbook</T>
                </DialogTitle>
                <DialogDescription>
                  <T>
                    Choose a YAML file or paste a definition. It will be available in every project
                    on this environment.
                  </T>
                </DialogDescription>
              </DialogHeader>
              <DialogPanel>
                <Input
                  type="file"
                  accept=".yaml,.yml"
                  aria-label={gt("Playbook file")}
                  disabled={busy}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file)
                      void act(async () => {
                        const nextName = playbookImportName(file.name, file.size);
                        const text = await file.text();
                        if (new TextEncoder().encode(text).byteLength > PLAYBOOK_MAX_BYTES)
                          throw new Error(gt("Playbook is too large."));
                        setName(nextName);
                        setYaml(text);
                      });
                  }}
                />
                <div className="space-y-2">
                  <label htmlFor="playbook-import-name" className="text-sm">
                    <T context="noun, label for the playbook name field">Name</T>
                  </label>
                  <Input
                    id="playbook-import-name"
                    placeholder="release-review"
                    value={name}
                    disabled={busy}
                    onChange={(event) => setName(event.currentTarget.value)}
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="playbook-import-yaml" className="text-sm">
                    <T context="label for the field holding the playbook's YAML definition">YAML</T>
                  </label>
                  <Textarea
                    id="playbook-import-yaml"
                    value={yaml}
                    disabled={busy}
                    onChange={(event) => setYaml(event.currentTarget.value)}
                  />
                </div>
                {error ? (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                ) : null}
              </DialogPanel>
              <DialogFooter>
                <Button
                  variant="outline"
                  type="button"
                  disabled={busy}
                  onClick={() => setImporting(false)}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  type="submit"
                  disabled={busy || !canOperate || !name.trim() || !yaml.trim()}
                >
                  <T context="verb, button that imports the playbook">Import</T>
                </Button>
              </DialogFooter>
            </form>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}
