import { Atom } from "effect/reactivity";
import type { ServerProvider } from "@t3tools/contracts";
import { serverEnvironment } from "../../state/server";
import { useAtomValue } from "@effect/atom-react";
import { toastManager } from "../../components/ui/toast";
import { requestConfirmDialog } from "../../confirmDialog";
import { AgentImportConflictSelection } from "./AgentImportConflictSelection";
import { AgentCreateDialog } from "./AgentCreateDialog";
import {
  agentPersonaDuplicateDraft,
  agentPersonaRemovalQuestion,
  type AgentPersonaCreateDraft,
} from "@t3tools/client-runtime/j5/agent-personas";
import { AgentEditorDialog } from "./AgentEditorDialog";
import { AgentFolderPickerDialog } from "./AgentFolderPickerDialog";
import {
  ChevronDownIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import {
  AGENT_PERSONA_OVERRIDE_NOTE,
  agentPersonaFolderNudges,
  agentPersonaFolderStatusLabel,
  agentPersonaUsageById,
  importAgentPersonasWithConfirmation,
  presentAgentPersonaCatalog,
  presentAgentPersonaUsage,
} from "@t3tools/client-runtime/j5/agent-personas";
import type {
  AgentPersonaEditInput,
  AgentPersonaImportConflict,
  AgentPersonaImportConflictError,
  EnvironmentId,
} from "@t3tools/contracts";
import { msg, T, useGT, useLocale, useMessages, Var } from "gt-react";
import { useState } from "react";

import { useOpenInPreferredEditor } from "../../editorPreferences";
import { m } from "../../i18n/messages";
import { useServerConfigs } from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useSettingsScopeEnvironments } from "../settingsScopeEnvironment";
import { LIBRARY_FOR_OWNERS } from "@t3tools/client-runtime/j5/sharing";
import { useIsOwnerSomewhere, useOwnedEnvironmentIds } from "../sharing/access";
import { agentPersonaEnvironment } from "./agentPersonaAtoms";
import { SettingsScopeNotice } from "../../components/settings/SettingsScopeNotice";
import { AgentSetupLinks } from "./AgentSetupLinks";
import { CrewApprovalSettings } from "../crew/CrewApprovalSettings";
import { PlaybookLibrarySettings } from "../playbooks/PlaybookLibrarySettings";
import { useEnvironmentQuery } from "../../state/query";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../../components/ui/menu";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { Badge } from "../../components/ui/badge";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  SettingsUnavailableGroup,
} from "../../components/settings/settingsLayout";

const noProvidersAtom = Atom.make<ReadonlyArray<ServerProvider>>([]);

const PERSONA_ACTION_FAILED = msg("Persona action failed");

/** Outside the component: the React Compiler cannot compile `try`/`finally` or `throw` inside `try`. */
async function runPersonaAction(failureTitle: string, action: () => Promise<void>) {
  try {
    await action();
  } catch (error) {
    toastManager.add({
      type: "error",
      title: failureTitle,
      description: error instanceof Error ? error.message : String(error),
    });
  }
}

export function AgentLibrarySettings() {
  const gt = useGT();
  const messages = useMessages();
  // Settings is an Owner's, for the servers they own (People and access AC27).
  return !useIsOwnerSomewhere() ? (
    <SettingsPageContainer>
      <SettingsSection title={gt("Personas")}>
        <SettingsUnavailableGroup message={messages(LIBRARY_FOR_OWNERS)}>
          {null}
        </SettingsUnavailableGroup>
      </SettingsSection>
    </SettingsPageContainer>
  ) : (
    <MemberAgentLibrarySettings />
  );
}

function MemberAgentLibrarySettings() {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const { environments: connected, isReady } = useEnvironments();
  const ownedEnvironmentIds = useOwnedEnvironmentIds();
  const environments = connected.filter((environment) =>
    ownedEnvironmentIds.has(environment.environmentId),
  );
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const orderedEnvironments = environments.toSorted((left, right) => {
    const leftPrimary = left.environmentId === primaryEnvironmentId;
    const rightPrimary = right.environmentId === primaryEnvironmentId;
    return Number(rightPrimary) - Number(leftPrimary) || left.label.localeCompare(right.label);
  });
  const { candidates: libraryEnvironments, initialEnvironmentId } = useSettingsScopeEnvironments(
    orderedEnvironments,
    primaryEnvironmentId,
  );
  const effectiveEnvironmentId =
    libraryEnvironments.length > 1
      ? null
      : orderedEnvironments.some((entry) => entry.environmentId === initialEnvironmentId)
        ? initialEnvironmentId
        : null;
  const selectedEnvironment = orderedEnvironments.find(
    (environment) => environment.environmentId === effectiveEnvironmentId,
  );
  const providers = useAtomValue(
    effectiveEnvironmentId === null
      ? noProvidersAtom
      : serverEnvironment.providersValueAtom(effectiveEnvironmentId),
  );
  const catalog = useEnvironmentQuery(
    effectiveEnvironmentId === null
      ? null
      : agentPersonaEnvironment.catalog({
          environmentId: effectiveEnvironmentId,
          input: {},
        }),
  );
  const usage = useEnvironmentQuery(
    effectiveEnvironmentId === null
      ? null
      : agentPersonaEnvironment.usage({ environmentId: effectiveEnvironmentId, input: {} }),
  );
  const usageById = agentPersonaUsageById(usage.data);
  const librarySources = useEnvironmentQuery(
    effectiveEnvironmentId === null
      ? null
      : agentPersonaEnvironment.librarySources({
          environmentId: effectiveEnvironmentId,
          input: {},
        }),
  );
  const availableEditors =
    useServerConfigs().get(effectiveEnvironmentId ?? ("" as EnvironmentId))?.availableEditors ?? [];
  const openInEditor = useOpenInPreferredEditor(effectiveEnvironmentId, availableEditors);
  const setLibraryFolders = useAtomCommand(agentPersonaEnvironment.setLibraryFolders, {
    reportFailure: false,
  });
  /** Which question the environment path picker is answering, if it is open. */
  const [picking, setPicking] = useState<"library-folder" | "import-file" | "import-folder" | null>(
    null,
  );
  const otherEnvironments = orderedEnvironments.filter(
    (environment) => environment.environmentId !== effectiveEnvironmentId,
  );
  const [busy, setBusy] = useState(false);
  // A session that may not change the library can still read and export it.
  const canOperate = useAtomValue(
    agentPersonaEnvironment.createAgentPersona.permissionAtom(effectiveEnvironmentId),
  );
  const locked = busy || !canOperate;
  const [creating, setCreating] = useState<{ initial?: AgentPersonaCreateDraft } | null>(null);
  const [editing, setEditing] = useState<{
    environmentId: EnvironmentId;
    initial: Omit<AgentPersonaEditInput, "instructions">;
  } | null>(null);
  const importAgents = useAtomCommand(agentPersonaEnvironment.importAgentPersonas, {
    reportFailure: false,
  });
  const readImportFiles = useAtomCommand(agentPersonaEnvironment.readImportFiles, {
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
  async function confirmReplacement(
    error: AgentPersonaImportConflictError,
  ): Promise<ReadonlyArray<AgentPersonaImportConflict> | null> {
    let selected = error.conflicts;
    const confirmation = requestConfirmDialog(
      m(msg("Replace existing personas?")),
      { variant: "destructive" },
      {
        confirmLabel: m(msg("Import selected")),
        content: (
          <AgentImportConflictSelection
            key={JSON.stringify(error.conflicts)}
            error={error}
            onChange={(value) => {
              selected = value;
            }}
          />
        ),
      },
    );
    if (confirmation === undefined)
      throw new Error(
        m(msg("The confirmation dialog is unavailable. Please reopen Settings and try again.")),
      );
    return (await confirmation) ? selected : null;
  }
  /** Export plus import in one gesture: the target environment validates and resolves ID conflicts. */
  async function copyPersona(
    personaId: string,
    target: { environmentId: EnvironmentId; label: string },
  ) {
    if (busy) return;
    setBusy(true);
    await runPersonaAction(m(PERSONA_ACTION_FAILED), async () => {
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
      toastManager.add({
        type: "success",
        title:
          result.importedIds.length === 0
            ? m(
                msg("{environment} kept its existing {persona}", {
                  environment: target.label,
                  persona: definition.displayName,
                }),
              )
            : m(
                msg("Copied {persona} to {environment}", {
                  persona: definition.displayName,
                  environment: target.label,
                }),
              ),
      });
      if (target.environmentId === effectiveEnvironmentId) catalog.refresh();
    });
    setBusy(false);
  }
  async function saveFolders(folders: ReadonlyArray<string>) {
    if (effectiveEnvironmentId === null || busy) return;
    const environmentId = effectiveEnvironmentId;
    setBusy(true);
    await runPersonaAction(m(msg("Library folders not saved")), async () => {
      const result = await setLibraryFolders({ environmentId, input: { folders } });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      librarySources.refresh();
      catalog.refresh();
    });
    setBusy(false);
  }
  async function openFolder(path: string) {
    const result = await openInEditor(path);
    if (result._tag === "Failure")
      toastManager.add({
        type: "error",
        title: m(msg("Could not open folder")),
        description: m(
          msg("Sign in to an editor on this environment, or open the path shown above."),
        ),
      });
  }
  /** Imports a YAML file, or every YAML file under a folder, from the environment's machine. */
  async function importFromPath(path: string) {
    if (effectiveEnvironmentId === null || busy) return;
    const environmentId = effectiveEnvironmentId;
    setBusy(true);
    await runPersonaAction(m(PERSONA_ACTION_FAILED), async () => {
      const read = await readImportFiles({ environmentId, input: { path } });
      if (read._tag === "Failure") throw squashAtomCommandFailure(read);
      const result = await importAgentPersonasWithConfirmation(
        read.value.files,
        async (input) => {
          const response = await importAgents({ environmentId, input });
          if (response._tag === "Failure") throw squashAtomCommandFailure(response);
          return response.value;
        },
        confirmReplacement,
      );
      if (result === null) return;
      toastManager.add({
        type: "success",
        title: m(msg("Imported {count} persona(s).", { count: result.importedIds.length })),
      });
      catalog.refresh();
    });
    setBusy(false);
  }
  const setAgentEnabled = useAtomCommand(agentPersonaEnvironment.setAgentPersonaEnabled, {
    reportFailure: false,
  });
  // Leaves `busy` alone, which would disable every other control while it saves; the server
  // serializes the writes.
  async function toggleAgent(personaId: string, enabled: boolean) {
    if (effectiveEnvironmentId === null || busy) return;
    const environmentId = effectiveEnvironmentId;
    await runPersonaAction(m(PERSONA_ACTION_FAILED), async () => {
      const result = await setAgentEnabled({ environmentId, input: { personaId, enabled } });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      catalog.refresh();
    });
  }
  async function removePersona(persona: {
    readonly personaId: string;
    readonly displayName: string;
    readonly imported: boolean;
  }) {
    if (effectiveEnvironmentId === null || busy) return;
    const environmentId = effectiveEnvironmentId;
    const { personaId } = persona;
    // A folder persona comes back with Restore; anything else is deleted, so ask first.
    if (persona.imported) {
      const question = agentPersonaRemovalQuestion(persona.displayName, m);
      const confirmed = await (requestConfirmDialog(
        `${question.title}\n${question.message}`,
        { variant: "destructive" },
        { confirmLabel: m(msg("Remove", { $context: "verb, deletes a persona" })) },
      ) ?? Promise.resolve(false));
      if (!confirmed) return;
    }
    setBusy(true);
    await runPersonaAction(m(PERSONA_ACTION_FAILED), async () => {
      const result = await removeAgent({
        environmentId,
        input: { personaId },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      toastManager.add({ type: "success", title: m(msg("Persona removed")) });
      catalog.refresh();
    });
    setBusy(false);
  }
  async function readDefinition(personaId: string) {
    if (effectiveEnvironmentId === null) throw new Error(m(msg("Select an environment first.")));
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
    await runPersonaAction(m(PERSONA_ACTION_FAILED), async () => {
      const { definition } = await readDefinition(personaId);
      setCreating({ initial: agentPersonaDuplicateDraft(definition, m) });
    });
    setBusy(false);
  }
  async function exportPersona(personaId: string) {
    if (busy) return;
    setBusy(true);
    await runPersonaAction(m(PERSONA_ACTION_FAILED), async () => {
      const { fileName, yaml } = await readDefinition(personaId);
      const url = URL.createObjectURL(new Blob([yaml], { type: "application/yaml" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
      toastManager.add({ type: "success", title: m(msg("Exported {file}", { file: fileName })) });
    });
    setBusy(false);
  }
  async function restorePersona(personaId: string) {
    if (effectiveEnvironmentId === null || busy) return;
    const environmentId = effectiveEnvironmentId;
    setBusy(true);
    await runPersonaAction(m(PERSONA_ACTION_FAILED), async () => {
      const result = await restoreAgent({ environmentId, input: { personaId } });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      toastManager.add({ type: "success", title: m(msg("Persona restored")) });
      catalog.refresh();
    });
    setBusy(false);
  }
  const personas =
    catalog.data === null || catalog.data === undefined
      ? []
      : presentAgentPersonaCatalog(catalog.data, providers ?? [], messages);

  if (libraryEnvironments.length > 1)
    return (
      <SettingsPageContainer>
        <AgentSetupLinks />
        <div id="personas" className="space-y-3">
          <SettingsSection title={gt("Personas")}>
            <SettingsRow
              title={gt("Choose an environment")}
              description={gt(
                "Persona libraries and Playbooks are stored separately on each environment.",
              )}
            />
          </SettingsSection>
          <SettingsScopeNotice
            target="environment"
            eligibleEnvironmentIds={libraryEnvironments.map((entry) => entry.environmentId)}
          >
            {gt("Choose an environment to manage its Personas and Playbooks.")}
          </SettingsScopeNotice>
        </div>
        <CrewApprovalSettings />
        <SettingsSection title={gt("Playbooks")} id="playbooks">
          <SettingsRow title={gt("Choose an environment above")} />
        </SettingsSection>
      </SettingsPageContainer>
    );

  return (
    <SettingsPageContainer>
      <AgentSetupLinks />

      <SettingsSection
        id="personas"
        title={gt("Personas")}
        headerAction={
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={locked || effectiveEnvironmentId === null}
              onClick={() => setCreating({})}
            >
              <PlusIcon aria-hidden="true" className="size-3" />
              <T>Create persona</T>
            </Button>
            <Menu>
              <MenuTrigger
                render={<Button size="xs" variant="ghost-muted" />}
                disabled={locked || effectiveEnvironmentId === null}
              >
                <T context="verb, menu that imports personas">Import</T>
                <ChevronDownIcon aria-hidden="true" className="size-3" />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem
                  disabled={locked || effectiveEnvironmentId === null}
                  onClick={() => setPicking("import-file")}
                >
                  <T context="import menu item, import from one persona file">Persona file</T>
                </MenuItem>
                <MenuItem
                  disabled={locked || effectiveEnvironmentId === null}
                  onClick={() => setPicking("import-folder")}
                >
                  <T context="import menu item, import every persona file in a folder">Folder</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        }
      >
        {catalog.data?.diagnostics?.map((diagnostic) => (
          <SettingsRow
            key={`${diagnostic.path}:${diagnostic.message}`}
            title={gt("Invalid persona file: {path}", { path: diagnostic.path })}
            description={diagnostic.message}
          />
        ))}
        {effectiveEnvironmentId === null ? (
          <SettingsRow
            title={isReady ? gt("No connected environments") : gt("Loading environments")}
            description={gt("Connect an environment to inspect its persona library.")}
          />
        ) : catalog.isPending ? (
          <SettingsRow
            title={gt("Loading personas")}
            description={gt("Reading the persona library.")}
          />
        ) : catalog.error ? (
          <SettingsRow title={gt("Personas unavailable")} description={catalog.error} />
        ) : personas.length === 0 ? (
          <SettingsRow
            title={gt("No personas")}
            description={gt(
              "Create or import a persona, or add a library source folder to get started.",
            )}
          />
        ) : (
          personas.map((persona) => {
            const usageEntry = usageById.get(persona.personaId);
            const usageSummary =
              usageEntry === undefined
                ? null
                : presentAgentPersonaUsage(usageEntry, messages, locale);
            return (
              <SettingsRow
                key={persona.personaId}
                title={persona.displayName}
                description={persona.description}
                status={
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {persona.blockedReasons.length > 0 ? (
                      <Tooltip>
                        <TooltipTrigger
                          render={<Badge variant="warning">{persona.availabilityLabel}</Badge>}
                        />
                        <TooltipPopup className="max-w-sm">
                          {persona.blockedReasons.map((reason) => (
                            <span key={reason} className="block">
                              {reason}
                            </span>
                          ))}
                        </TooltipPopup>
                      </Tooltip>
                    ) : (
                      <Badge variant={persona.availability === "available" ? "success" : "outline"}>
                        {persona.availabilityLabel}
                      </Badge>
                    )}
                    {persona.unsandboxed ? (
                      <Badge variant="warning">
                        <T>Full access</T>
                      </Badge>
                    ) : null}
                    {persona.originLabel ? (
                      <>
                        <span aria-hidden="true">·</span>
                        {persona.overridesFolder !== null ? (
                          <Tooltip>
                            <TooltipTrigger render={<span>{persona.originLabel}</span>} />
                            <TooltipPopup>
                              {messages(AGENT_PERSONA_OVERRIDE_NOTE)}{" "}
                              <T>
                                Team file: <Var>{persona.overridesFolder}</Var>
                              </T>
                            </TooltipPopup>
                          </Tooltip>
                        ) : persona.origin?.kind === "folder" ? (
                          <Tooltip>
                            <TooltipTrigger render={<span>{persona.originLabel}</span>} />
                            <TooltipPopup variant="code">{persona.origin.path}</TooltipPopup>
                          </Tooltip>
                        ) : (
                          <span>{persona.originLabel}</span>
                        )}
                      </>
                    ) : null}
                    {usageSummary ? (
                      usageSummary.routes.length === 0 ? (
                        <span className="basis-full">{usageSummary.line}</span>
                      ) : (
                        <Tooltip>
                          <TooltipTrigger
                            render={<span className="basis-full">{usageSummary.line}</span>}
                          />
                          <TooltipPopup>
                            {usageSummary.routes.map((route) => (
                              <span key={route} className="block">
                                {route}
                              </span>
                            ))}
                          </TooltipPopup>
                        </Tooltip>
                      )
                    ) : null}
                    {persona.availability === "unsupported" ? (
                      <span className="basis-full">{persona.blockedReasons.join("; ")}</span>
                    ) : persona.edit === null && !persona.removed ? (
                      <span className="basis-full">
                        <T>Duplicate this persona to edit a copy</T>
                      </span>
                    ) : null}
                  </div>
                }
                control={
                  <>
                    {persona.removed ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={locked}
                        aria-label={gt("Restore {name}", { name: persona.displayName })}
                        onClick={() => void restorePersona(persona.personaId)}
                      >
                        <Undo2Icon className="size-4" />
                        <T context="verb, restores a removed persona">Restore</T>
                      </Button>
                    ) : (
                      <Switch
                        checked={persona.enabled}
                        disabled={locked}
                        aria-label={gt("Enable {name}", { name: persona.displayName })}
                        onCheckedChange={(enabled) => void toggleAgent(persona.personaId, enabled)}
                      />
                    )}
                    <Menu>
                      <MenuTrigger
                        disabled={busy}
                        aria-label={gt("More actions for {name}", { name: persona.displayName })}
                        render={<Button variant="ghost" size="icon-sm" />}
                      >
                        <MoreHorizontalIcon className="size-4" />
                      </MenuTrigger>
                      <MenuPopup align="end">
                        {persona.removed ? null : (
                          <MenuItem
                            disabled={locked || persona.edit === null}
                            onClick={() => {
                              if (persona.edit && effectiveEnvironmentId)
                                setEditing({
                                  environmentId: effectiveEnvironmentId,
                                  initial: persona.edit,
                                });
                            }}
                          >
                            <PencilIcon />
                            <T context="verb, edits a persona">Edit</T>
                          </MenuItem>
                        )}
                        <MenuItem
                          disabled={!canOperate || persona.availability === "unsupported"}
                          onClick={() => void duplicatePersona(persona.personaId)}
                        >
                          <CopyIcon />
                          <T>Duplicate as personal persona</T>
                        </MenuItem>
                        <MenuItem onClick={() => void exportPersona(persona.personaId)}>
                          <DownloadIcon />
                          <T>Export YAML</T>
                        </MenuItem>
                        {otherEnvironments.length > 0 ? (
                          <MenuSub>
                            <MenuSubTrigger>
                              <T>Copy to environment</T>
                            </MenuSubTrigger>
                            <MenuSubPopup>
                              {otherEnvironments.map((environment) => (
                                <MenuItem
                                  key={environment.environmentId}
                                  onClick={() =>
                                    void copyPersona(persona.personaId, {
                                      environmentId: environment.environmentId,
                                      label: environment.label,
                                    })
                                  }
                                >
                                  {environment.label}
                                </MenuItem>
                              ))}
                            </MenuSubPopup>
                          </MenuSub>
                        ) : null}
                        {persona.removed ? null : (
                          <>
                            <MenuSeparator />
                            <MenuItem
                              variant="destructive"
                              disabled={locked}
                              onClick={() => void removePersona(persona)}
                            >
                              <Trash2Icon />
                              <T context="verb, removes a persona from the library">Remove</T>
                            </MenuItem>
                          </>
                        )}
                      </MenuPopup>
                    </Menu>
                  </>
                }
              />
            );
          })
        )}
      </SettingsSection>

      {effectiveEnvironmentId !== null ? (
        <SettingsSection
          title={gt("Library sources")}
          headerAction={
            librarySources.data && !librarySources.isPending && !librarySources.error ? (
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={locked}
                onClick={() => setPicking("library-folder")}
              >
                <PlusIcon aria-hidden="true" className="size-3" />
                <T>Add folder</T>
              </Button>
            ) : null
          }
        >
          {librarySources.isPending ? (
            <SettingsRow
              title={gt("Loading folders")}
              description={gt("Reading the library configuration.")}
            />
          ) : librarySources.error ? (
            <SettingsRow title={gt("Folders unavailable")} description={librarySources.error} />
          ) : librarySources.data ? (
            <>
              {librarySources.data.folders.length === 0 ? (
                <SettingsRow
                  title={gt("No source folders")}
                  description={gt("Only personal and imported personas are available.")}
                />
              ) : null}
              {librarySources.data.folders.map((folder) => {
                const nudges = agentPersonaFolderNudges(folder.git, messages);
                const configured = librarySources.data?.configured;
                const canOpen = folder.exists && availableEditors.length > 0;
                return (
                  <SettingsRow
                    key={folder.configuredPath}
                    title={<span className="font-mono text-sm">{folder.configuredPath}</span>}
                    description={
                      folder.path !== folder.configuredPath || !configured ? (
                        <>
                          {folder.path !== folder.configuredPath ? (
                            <span className="block font-mono text-xs">{folder.path}</span>
                          ) : null}
                          {configured ? null : (
                            <span className="block">
                              <T>Adding a folder replaces the bundled examples.</T>
                            </span>
                          )}
                        </>
                      ) : null
                    }
                    status={
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Badge variant={folder.exists || !configured ? "outline" : "error"}>
                          {agentPersonaFolderStatusLabel(folder, configured, messages)}
                        </Badge>
                        {nudges.map((nudge) => (
                          <span key={nudge} className="text-warning-foreground">
                            {nudge}
                          </span>
                        ))}
                      </div>
                    }
                    control={
                      <Menu>
                        <MenuTrigger
                          disabled={busy}
                          aria-label={gt("Actions for {path}", { path: folder.configuredPath })}
                          render={<Button variant="ghost" size="icon-sm" />}
                        >
                          <MoreHorizontalIcon className="size-4" />
                        </MenuTrigger>
                        <MenuPopup align="end">
                          {canOpen ? (
                            <>
                              <MenuItem
                                disabled={locked}
                                onClick={() => void openFolder(folder.path)}
                              >
                                <ExternalLinkIcon />
                                <T>Open in editor</T>
                              </MenuItem>
                              <MenuSeparator />
                            </>
                          ) : null}
                          <MenuItem
                            variant="destructive"
                            disabled={locked}
                            onClick={() =>
                              void saveFolders(
                                (librarySources.data?.folders ?? [])
                                  .map(({ configuredPath }) => configuredPath)
                                  .filter((candidate) => candidate !== folder.configuredPath),
                              )
                            }
                          >
                            <Trash2Icon />
                            <T>Stop reading folder</T>
                          </MenuItem>
                        </MenuPopup>
                      </Menu>
                    }
                  />
                );
              })}
            </>
          ) : null}
        </SettingsSection>
      ) : null}
      {picking && effectiveEnvironmentId ? (
        <AgentFolderPickerDialog
          key={picking}
          environmentId={effectiveEnvironmentId}
          environmentLabel={selectedEnvironment?.label}
          mode={picking === "import-file" ? "file" : "folder"}
          title={
            picking === "library-folder"
              ? gt("Choose a library folder")
              : picking === "import-file"
                ? gt("Import a persona file")
                : gt("Import a persona folder")
          }
          confirmLabel={
            picking === "library-folder"
              ? gt("Choose folder")
              : gt("Import", { $context: "verb, confirms importing the chosen path" })
          }
          onClose={() => setPicking(null)}
          onSelect={(path) => {
            setPicking(null);
            if (picking !== "library-folder") return void importFromPath(path);
            void saveFolders([
              ...(librarySources.data?.folders ?? []).map(({ configuredPath }) => configuredPath),
              path,
            ]);
          }}
        />
      ) : null}
      {creating && effectiveEnvironmentId ? (
        <AgentCreateDialog
          environmentId={effectiveEnvironmentId}
          {...(creating.initial ? { initial: creating.initial } : {})}
          onClose={() => setCreating(null)}
          onCreated={(displayName) => {
            setCreating(null);
            toastManager.add({
              type: "success",
              title: m(msg("Created {name}", { name: displayName })),
            });
            catalog.refresh();
          }}
        />
      ) : null}
      {editing ? (
        <AgentEditorDialog
          key={`${editing.environmentId}:${editing.initial.personaId}`}
          {...editing}
          onClose={() => {
            setEditing(null);
            catalog.refresh();
          }}
          onSaved={() => {
            setEditing(null);
            catalog.refresh();
          }}
        />
      ) : null}
      <CrewApprovalSettings />
      <PlaybookLibrarySettings environmentId={effectiveEnvironmentId} />
    </SettingsPageContainer>
  );
}
