import { idleCompactionModeLabel } from "../contractLabels.ts";
import { resolveProviderInstanceDisplayName } from "../state/providerInstanceDisplay.ts";
import * as Schema from "effect/Schema";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import {
  AgentPersonaImportConflictError,
  AgentPersonaProviderOverrides,
  type AgentPersonaClaudeCompaction,
  IDLE_COMPACTION_MODES,
  ProviderInstanceId,
  agentPersonaReasoningDescriptor,
  isAgentPersonaAuthorityPolicy,
  isAgentPersonaDefinitionFile,
  isAgentPersonaReasoningOptionId,
  PROVIDER_DISPLAY_NAMES,
  AGENT_PERSONA_IMPORT_MAX_BYTES,
  AGENT_PERSONA_IMPORT_MAX_FILES,
} from "@t3tools/contracts";
import type {
  AgentPersonaAuthorityPolicy,
  AgentPersonaAccess,
  AgentPersonaFolderGitStatus,
  AgentPersonaLibraryFolder,
  AgentPersonaOrigin,
  AgentPersonaRouteAttempt,
  AgentPersonaRouteFailureCode,
  AgentPersonaUsage,
  AgentPersonaUsageEntry,
  AgentPersonaImportInput,
  AgentPersonaImportConflict,
  AgentPersonaDefinitionView,
  AgentPersonaEditInput,
  AgentPersonaModelEntry,
  ProviderDriverKind,
  ServerProvider,
  AgentPersonaId,
  ModelSelection,
  OrchestrationV2AgentPersonaAssignment,
  OrchestrationV2AgentPersonaCatalog,
} from "@t3tools/contracts";

const AUTHORITY_LABELS: Readonly<Record<AgentPersonaAuthorityPolicy, string>> = {
  "read-only": msg("Read only"),
  "workspace-write": msg("Workspace write"),
  "critic-review": msg("Review only"),
  "critic-fix": msg("Targeted fixes"),
  diagnostic: msg("Diagnostic writes"),
  "publish-only": msg("Publish only"),
  "full-access": msg("Full access"),
};

/** A policy name this app does not know (from a newer server) shows as unsupported, never as another policy. */
const authorityLabel = (policy: string, resolve: MFunctionType) =>
  isAgentPersonaAuthorityPolicy(policy)
    ? resolve(AUTHORITY_LABELS[policy])
    : resolve(msg("{policy} (unsupported)", { policy }));

const unsupportedPolicyReason = (policy: string, resolve: MFunctionType) =>
  resolve(
    msg(
      'Runtime policy "{policy}" is not supported by this app version. Update the app to launch this persona.',
      { policy },
    ),
  );

export interface AgentPersonaCatalogRow {
  readonly personaId: AgentPersonaId;
  readonly imported: boolean;
  /** Removed source or bundled definitions stay listed with a Restore action. */
  readonly removed: boolean;
  readonly enabled: boolean;
  /** Everything the edit dialog needs except instructions, which it loads on open. */
  readonly edit: Omit<AgentPersonaEditInput, "instructions"> | null;
  /** Absent from older servers; present entries say where the definition in effect came from. */
  readonly origin: AgentPersonaOrigin | null;
  readonly originLabel: string | null;
  /** The folder file an imported copy overrides, for everyone on its server. */
  readonly overridesFolder: string | null;
  readonly displayName: string;
  readonly description: string;
  readonly acceptedInput: string | undefined;
  readonly authority: string;
  /** The persona can run unsandboxed, so library rows flag it wherever it comes from. */
  readonly unsandboxed: boolean;
  /** Unsupported: the default policy is one this app does not know, so it cannot be launched or edited here. */
  readonly availability: "available" | "blocked" | "disabled" | "removed" | "unsupported";
  readonly availabilityLabel: string;
  readonly route: string;
  /** One line per rejected route explaining a Blocked badge; empty unless blocked. */
  readonly blockedReasons: ReadonlyArray<string>;
}

export interface AgentPersonaAssignmentPresentation {
  readonly personaLabel: string;
  /** The model the worker runs on now. */
  readonly routeLabel: string;
  /** Present once a person switched the worker off the model it launched on. */
  readonly switchNote: string | null;
}

function providerLabel(driver: ProviderDriverKind): string {
  return PROVIDER_DISPLAY_NAMES[driver] ?? driver;
}

export function agentPersonaEntryLabel(
  target: {
    readonly driver?: ProviderDriverKind | undefined;
    readonly instanceId?: ModelSelection["instanceId"] | undefined;
    readonly reasoningEffort?: string | undefined;
    readonly options?: ModelSelection["options"];
  },
  providers: ReadonlyArray<ServerProvider>,
  resolve: MFunctionType = mFallback,
) {
  const provider = providers.find(({ instanceId }) => instanceId === target.instanceId);
  const label =
    target.driver !== undefined
      ? providerLabel(target.driver)
      : provider === undefined
        ? (target.instanceId ?? resolve(msg("Provider", { $context: "an agent runtime" })))
        : providers.filter(({ driver }) => driver === provider.driver).length > 1
          ? `${providerLabel(provider.driver)} · ${provider.instanceId}`
          : providerLabel(provider.driver);
  return {
    provider: label,
    reasoning:
      target.reasoningEffort ??
      target.options?.find(({ id }) => isAgentPersonaReasoningOptionId(id))?.value,
  };
}

export function presentAgentPersonaAssignment(
  assignment: OrchestrationV2AgentPersonaAssignment,
  resolve: MFunctionType = mFallback,
): AgentPersonaAssignmentPresentation {
  const name =
    assignment.displayName ??
    `${assignment.personaId[0]?.toUpperCase()}${assignment.personaId.slice(1)}`;
  const mode = !isAgentPersonaAuthorityPolicy(assignment.authorityPolicy)
    ? ` · ${authorityLabel(assignment.authorityPolicy, resolve)}`
    : assignment.authorityPolicy === "critic-fix"
      ? ` · ${resolve(msg("Fix", { $context: "noun, a critic persona's mode" }))}`
      : assignment.personaId === "critic"
        ? ` · ${resolve(msg("Review", { $context: "noun, a critic persona's mode" }))}`
        : "";
  const provider = providerLabel(assignment.resolvedDriver);
  const effort = assignment.resolvedModelSelection.options?.find(({ id }) =>
    isAgentPersonaReasoningOptionId(id),
  )?.value;

  return {
    personaLabel: `${name}${mode}`,
    routeLabel: [provider, assignment.resolvedModelSelection.model, effort]
      .filter((part) => part !== undefined)
      .join(" · "),
    switchNote:
      assignment.modelSwitchedBy === "person"
        ? resolve(msg("A person changed its model or reasoning since launch."))
        : null,
  };
}

export function presentAgentPersonaCatalog(
  catalog: OrchestrationV2AgentPersonaCatalog,
  providers: ReadonlyArray<ServerProvider> = [],
  resolve: MFunctionType = mFallback,
): ReadonlyArray<AgentPersonaCatalogRow> {
  return catalog.personas.map((persona) => {
    const available = persona.availability.status === "available";
    const disabled =
      persona.availability.status === "unavailable" && persona.availability.reason === "disabled";
    const removed =
      persona.availability.status === "unavailable" && persona.availability.reason === "removed";
    const policy = persona.access ?? persona.defaultAuthorityPolicy;
    const editable = persona.orderedEditable;
    const unsupported = !isAgentPersonaAuthorityPolicy(policy);
    return {
      personaId: persona.personaId,
      imported: persona.imported ?? false,
      removed,
      enabled: !disabled && !removed,
      edit:
        persona.imported && editable && persona.access !== undefined
          ? {
              personaId: persona.personaId,
              expectedDigest: editable.definitionDigest,
              displayName: persona.displayName,
              description: persona.description,
              access: persona.access,
              modelRoute: editable.modelRoute,
              providerOverrides: editable.providerOverrides,
              independentReviewer: persona.independentReviewer === true,
            }
          : null,
      origin: persona.origin ?? null,
      originLabel: persona.origin
        ? agentPersonaOriginLabel(persona.origin, persona.overridesFolder, resolve)
        : null,
      overridesFolder: persona.overridesFolder ?? null,
      displayName: persona.displayName,
      description: persona.description,
      acceptedInput: persona.acceptedInput,
      unsandboxed:
        persona.access === undefined
          ? persona.allowedAuthorityPolicies.includes("full-access")
          : persona.access === "full-access",
      authority: (persona.access === undefined
        ? persona.allowedAuthorityPolicies
        : [persona.access]
      )
        .map((policy) =>
          persona.access === undefined && policy === persona.defaultAuthorityPolicy
            ? resolve(msg("{policy} (default)", { policy: authorityLabel(policy, resolve) }))
            : authorityLabel(policy, resolve),
        )
        .join(", "),
      // Unsupported wins over Removed and Disabled: those states can be undone, and the row must
      // keep saying why it cannot be duplicated or launched once they are.
      availability: unsupported
        ? "unsupported"
        : removed
          ? "removed"
          : disabled
            ? "disabled"
            : available
              ? "available"
              : "blocked",
      availabilityLabel: unsupported
        ? resolve(msg("Unsupported", { $context: "persona availability" }))
        : removed
          ? resolve(msg("Removed", { $context: "persona availability" }))
          : disabled
            ? resolve(msg("Disabled", { $context: "persona availability" }))
            : available
              ? resolve(msg("Available", { $context: "persona availability" }))
              : resolve(msg("Blocked", { $context: "persona availability" })),
      blockedReasons: unsupported
        ? [unsupportedPolicyReason(persona.defaultAuthorityPolicy, resolve)]
        : disabled || removed
          ? []
          : persona.availability.status === "unavailable"
            ? agentPersonaBlockedReasons(
                persona.modelEntries === undefined
                  ? (persona.availability.attempts ?? [])
                  : persona.modelEntries.map(({ index, target, failures }) => ({
                      route: index === 0 ? "primary" : "fallback",
                      entryIndex: index,
                      ...target,
                      failures,
                    })),
                providers,
                resolve,
              )
            : [],
      route: available
        ? resolve(
            msg("{provider} · {model} · entry {entry}", {
              provider: providerLabel(persona.availability.resolvedDriver),
              model: persona.availability.resolvedModelSelection.model,
              entry:
                1 +
                (persona.availability.resolvedEntryIndex ??
                  (persona.availability.resolvedRoute === "primary" ? 0 : 1)),
            }),
          )
        : persona.availability.reason === "authority-not-enforceable"
          ? resolve(msg("Required authority is not yet enforceable"))
          : removed
            ? resolve(msg("Removed from this library"))
            : disabled
              ? resolve(msg("Disabled for new launches"))
              : resolve(msg("Ordered model entries unavailable")),
    };
  });
}

const ROUTE_FAILURE_TEXT: Readonly<Record<AgentPersonaRouteFailureCode, string>> = {
  "provider-not-configured": msg("provider is not configured on this environment"),
  "provider-unavailable": msg("provider is unavailable"),
  "provider-disabled": msg("provider is disabled"),
  "provider-not-installed": msg("provider is not installed"),
  "provider-error": msg("provider reported an error"),
  "provider-unauthenticated": msg("provider is not signed in"),
  "model-not-advertised": msg("model is not offered by the signed-in provider"),
  "reasoning-effort-not-advertised": msg("reasoning effort is not offered for this model"),
  "authority-not-enforceable": msg("access level is not enforceable on this provider yet"),
  "usage-limit": msg("provider is at its usage limit"),
  "option-not-advertised": msg("model options are not offered by this provider"),
  "model-not-eligible": msg("model or reasoning level is not checked in Models for custom members"),
  "access-above-caller": msg("broader access than the agent picking it runs with"),
};

/** "Primary · Codex gpt-5.6-terra: model is not offered…" for each rejected route. */
function agentPersonaBlockedReasons(
  attempts: ReadonlyArray<
    AgentPersonaRouteAttempt & { readonly options?: ModelSelection["options"] }
  >,
  providers: ReadonlyArray<ServerProvider>,
  resolve: MFunctionType,
): ReadonlyArray<string> {
  return attempts.map((attempt) => {
    const label =
      attempt.entryIndex === undefined
        ? attempt.route === "primary"
          ? resolve(msg("Primary", { $context: "a persona's first model route" }))
          : resolve(msg("Fallback", { $context: "a persona's second model route" }))
        : resolve(msg("Entry {number}", { number: attempt.entryIndex + 1 }));
    const reasons = attempt.failures.map((code) => resolve(ROUTE_FAILURE_TEXT[code])).join("; ");
    const entry = agentPersonaEntryLabel(attempt, providers, resolve);
    return `${label} · ${entry.provider} ${attempt.model}${entry.reasoning === undefined ? "" : ` (${entry.reasoning})`}: ${reasons === "" ? resolve(msg("unavailable", { $context: "a persona's model route" })) : reasons}`;
  });
}

/** Read only selected YAML files; paths are labels, never server filesystem destinations. */
export async function prepareAgentPersonaImport(
  files: ReadonlyArray<{
    readonly name: string;
    readonly size: number;
    readonly text: () => Promise<string>;
  }>,
  resolve: MFunctionType = mFallback,
) {
  const definitions = files.filter((file) => isAgentPersonaDefinitionFile(file.name));
  if (definitions.length === 0)
    throw new Error(resolve(msg("No YAML persona definitions found in the selection.")));
  if (definitions.length > AGENT_PERSONA_IMPORT_MAX_FILES)
    throw new Error(
      resolve(
        msg("Select at most {count} persona definitions at a time.", {
          count: AGENT_PERSONA_IMPORT_MAX_FILES,
        }),
      ),
    );
  const result: Array<{ name: string; content: string }> = [];
  for (const file of definitions) {
    if (file.size > AGENT_PERSONA_IMPORT_MAX_BYTES)
      throw new Error(resolve(msg("{file} exceeds 64 KiB.", { file: file.name })));
    result.push({ name: file.name, content: await file.text() });
  }
  return result;
}

/** Labels are `msg()` keys: resolve them where they render. */
export const AGENT_PERSONA_POLICY_OPTIONS = [
  { value: "read-only", label: msg("Read only") },
  { value: "workspace-write", label: msg("Workspace write") },
  { value: "full-access", label: msg("Full access (unsandboxed)") },
] as const satisfies ReadonlyArray<{ value: AgentPersonaAccess; label: string }>;

export const agentPersonaModelChoiceId = (target: AgentPersonaModelEntry) =>
  JSON.stringify([
    "driver" in target ? target.driver : target.instanceId,
    target.model,
    "driver" in target ? "legacy" : "instance",
  ]);

export const agentPersonaEntryReasoning = (target: AgentPersonaModelEntry) =>
  "driver" in target
    ? target.reasoningEffort
    : target.options?.find(({ id }) => isAgentPersonaReasoningOptionId(id))?.value;

export function withAgentPersonaReasoning(
  target: AgentPersonaModelEntry,
  effort: string,
  optionId?: string,
): AgentPersonaModelEntry {
  if ("driver" in target) return { ...target, reasoningEffort: effort };
  const id = optionId ?? target.options?.find(({ id }) => isAgentPersonaReasoningOptionId(id))?.id;
  if (id === undefined) return target;
  return {
    ...target,
    options: [
      ...(target.options ?? []).filter((option) => option.id !== id),
      { id, value: effort },
    ],
  };
}

export function agentPersonaModelGroups(choices: ReturnType<typeof agentPersonaModelChoices>) {
  const groups = new Map<string, { driver: string; label: string; models: typeof choices }>();
  for (const choice of choices) {
    if (!choice.available || choice.driver === undefined || "driver" in choice.target) continue;
    const key = choice.target.instanceId;
    const group = groups.get(key) ?? {
      driver: key,
      label: choice.instanceLabel,
      models: [],
    };
    group.models.push(choice);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function agentPersonaModelChoices(
  providers: ReadonlyArray<ServerProvider>,
  current: ReadonlyArray<AgentPersonaModelEntry>,
  resolve: MFunctionType = mFallback,
) {
  const choices = new Map<
    string,
    {
      id: string;
      label: string;
      modelLabel: string;
      instanceLabel: string;
      available: boolean;
      target: AgentPersonaModelEntry;
      driver: ProviderDriverKind | undefined;
      efforts: string[];
      reasoningOptionId?: string;
    }
  >();
  for (const provider of providers) {
    if (!provider.enabled || !provider.installed || provider.auth.status !== "authenticated")
      continue;
    const label = agentPersonaEntryLabel({ instanceId: provider.instanceId }, providers).provider;
    for (const model of provider.models) {
      const descriptor = agentPersonaReasoningDescriptor(model);
      const efforts = descriptor?.options.map(({ id }) => id) ?? [];
      const effort = efforts.includes("high") ? "high" : efforts[0];
      const target: AgentPersonaModelEntry = {
        instanceId: provider.instanceId,
        model: model.slug,
        ...(descriptor === undefined || effort === undefined
          ? {}
          : { options: [{ id: descriptor.id, value: effort }] }),
      };
      const id = agentPersonaModelChoiceId(target);
      choices.set(id, {
        id,
        label: `${label} · ${model.slug}`,
        instanceLabel: label,
        modelLabel: model.slug,
        available: true,
        target,
        driver: provider.driver,
        efforts,
        ...(descriptor === undefined ? {} : { reasoningOptionId: descriptor.id }),
      });
    }
  }
  for (const target of current) {
    const id = agentPersonaModelChoiceId(target);
    const previous = choices.get(id);
    if (previous) {
      const effort = agentPersonaEntryReasoning(target);
      if (!previous.available && typeof effort === "string") {
        previous.efforts = [...new Set([...previous.efforts, effort])];
        previous.target = target;
      }
      continue;
    }
    const provider = providers.find((provider) =>
      "driver" in target
        ? provider.driver === target.driver
        : provider.instanceId === target.instanceId,
    );
    const model = provider?.models.find((model) => model.slug === target.model);
    const descriptor = agentPersonaReasoningDescriptor(model);
    const configuredEffort = agentPersonaEntryReasoning(target);
    const efforts = [
      ...new Set([
        ...(descriptor?.options.map(({ id }) => id) ?? []),
        ...(typeof configuredEffort === "string" ? [configuredEffort] : []),
      ]),
    ];
    const entryLabel = agentPersonaEntryLabel(target, providers, resolve).provider;
    choices.set(id, {
      id,
      label: model
        ? `${entryLabel} · ${target.model}`
        : resolve(
            msg("{provider} · {model} (not advertised)", {
              provider: entryLabel,
              model: target.model,
            }),
          ),
      instanceLabel: entryLabel,
      modelLabel: target.model,
      available: false,
      target,
      driver: "driver" in target ? target.driver : provider?.driver,
      efforts,
      ...(descriptor === undefined ? {} : { reasoningOptionId: descriptor.id }),
    });
  }
  return [...choices.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export const nextAgentPersonaModelChoice = (
  choices: ReturnType<typeof agentPersonaModelChoices>,
  current: ReadonlyArray<AgentPersonaModelEntry>,
  enforcingDrivers: ReadonlyArray<ProviderDriverKind> | undefined,
) =>
  choices.find(
    (choice) =>
      choice.available &&
      choice.driver !== undefined &&
      enforcingDrivers?.includes(choice.driver) &&
      !current.some(
        (entry) =>
          entry.model === choice.target.model &&
          ("driver" in entry
            ? entry.driver === choice.driver
            : "instanceId" in choice.target && entry.instanceId === choice.target.instanceId),
      ),
  );

const isImportConflict = Schema.is(AgentPersonaImportConflictError);

/** Import new agents and approved replacements, retaining skipped IDs across confirmations. */
export async function importAgentPersonasWithConfirmation(
  files: AgentPersonaImportInput["files"],
  request: (
    input: AgentPersonaImportInput,
  ) => Promise<{ readonly importedIds: ReadonlyArray<string> }>,
  confirm: (
    error: AgentPersonaImportConflictError,
  ) => Promise<ReadonlyArray<AgentPersonaImportConflict> | null>,
) {
  let input: AgentPersonaImportInput = { files, replaceExisting: false };
  const skippedPersonaIds = new Set<string>();
  while (true) {
    try {
      return await request(input);
    } catch (error) {
      if (!isImportConflict(error)) throw error;
      const selected = await confirm(error);
      if (selected === null) return null;
      for (const conflict of error.conflicts) {
        if (!selected.some(({ personaId }) => personaId === conflict.personaId))
          skippedPersonaIds.add(conflict.personaId);
      }
      input = {
        files,
        replaceExisting: true,
        confirmedConflicts: selected,
        skippedPersonaIds: [...skippedPersonaIds],
      };
    }
  }
}

export const AGENT_PERSONA_IMPORT_CONFIRMATION_MESSAGE = msg(
  "Turn off agents you don’t want to replace.",
);

/** Removing a personal or imported persona deletes it, so both clients ask first. */
export function agentPersonaRemovalQuestion(
  displayName: string,
  resolve: MFunctionType = mFallback,
) {
  return {
    title: resolve(msg("Remove {name}?", { name: displayName })),
    message: resolve(
      msg("It's deleted from this environment and has to be imported again to come back."),
    ),
  } as const;
}

const AGENT_PERSONA_ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Suggest a stable ID from a display name: lowercase, hyphenated, starting with a letter. */
export function agentPersonaIdFromName(name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "" : /^[a-z]/.test(slug) ? slug : `agent-${slug}`;
}

/** Human-readable reason an ID cannot be used, or null when it is acceptable. */
export function agentPersonaIdError(id: string, resolve: MFunctionType = mFallback): string | null {
  if (id.trim() === "") return resolve(msg("Enter an ID."));
  if (!AGENT_PERSONA_ID_PATTERN.test(id))
    return resolve(
      msg("Use lowercase letters, digits, and single hyphens, starting with a letter."),
    );
  return null;
}

/**
 * First advertised model per harness, so a new agent starts with a launchable route. Drivers
 * the server says sandbox the chosen policy come first.
 */
export function defaultAgentPersonaModelRoute(
  providers: ReadonlyArray<ServerProvider>,
  enforcingDrivers: ReadonlyArray<ProviderDriverKind> = [],
): ReadonlyArray<AgentPersonaModelEntry> | null {
  const choices = agentPersonaModelChoices(providers, []).filter(({ available }) => available);
  const enforceable = choices.filter(
    ({ driver }) => driver !== undefined && enforcingDrivers.includes(driver),
  );
  const first = (enforceable.length > 0 ? enforceable : choices)[0];
  return first === undefined ? null : [first.target];
}

/** Drivers the server says sandbox `policy`; undefined when the server predates the field. */
export function agentPersonaPolicyDrivers(
  catalog: OrchestrationV2AgentPersonaCatalog | null | undefined,
  policy: AgentPersonaAuthorityPolicy,
): ReadonlyArray<ProviderDriverKind> | undefined {
  return catalog?.policyEnforcement?.find((entry) => entry.policy === policy)?.drivers;
}

export const agentPersonaEntryDriver = (
  target: AgentPersonaModelEntry,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver">>,
) =>
  "driver" in target
    ? target.driver
    : providers.find(({ instanceId }) => instanceId === target.instanceId)?.driver;

function listLabels(drivers: ReadonlyArray<ProviderDriverKind>, resolve: MFunctionType): string {
  const labels = drivers.map(providerLabel);
  return labels.length < 2
    ? labels.join("")
    : resolve(
        msg("{items} and {last}", {
          items: labels.slice(0, -1).join(", "),
          last: labels.at(-1)!,
          $context: "a list of provider names",
        }),
      );
}

/** The editor's line under Runtime policy: where it is sandboxed and which chosen routes won't launch. */
export function agentPersonaPolicyNote(
  drivers: ReadonlyArray<ProviderDriverKind> | undefined,
  modelRoute: ReadonlyArray<AgentPersonaModelEntry>,
  policy?: AgentPersonaAuthorityPolicy,
  providers: ReadonlyArray<ServerProvider> = [],
  resolve: MFunctionType = mFallback,
): string | null {
  if (drivers === undefined) return null;
  const unsandboxed = policy === "full-access";
  if (drivers.length === 0) {
    return unsandboxed
      ? resolve(msg("No provider supports this access level yet, so it won't launch."))
      : resolve(msg("No provider can sandbox this access level yet, so it won't launch."));
  }
  const outside = [
    ...new Set(
      modelRoute.flatMap((target) => {
        const driver = agentPersonaEntryDriver(target, providers);
        return driver === undefined ? [] : [driver];
      }),
    ),
  ].filter((driver) => !drivers.includes(driver));
  const providersList = listLabels(drivers, resolve);
  if (outside.length === 0)
    return unsandboxed
      ? resolve(
          msg("Unsandboxed: runs with full access on {providers}.", { providers: providersList }),
        )
      : resolve(msg("Sandboxed on {providers}.", { providers: providersList }));
  const outsideList = listLabels(outside, resolve);
  return unsandboxed
    ? resolve(
        msg(
          "Unsandboxed: runs with full access on {providers}. {outside} routes won't launch with this access level.",
          { providers: providersList, outside: outsideList },
        ),
      )
    : resolve(
        msg("Sandboxed on {providers}. {outside} routes won't launch with this access level.", {
          providers: providersList,
          outside: outsideList,
        }),
      );
}

const validOverrides = Schema.is(AgentPersonaProviderOverrides);
export const validPersonaCompaction = (overrides: AgentPersonaProviderOverrides | undefined) =>
  overrides === undefined || validOverrides(overrides);

export function personaCompactionFields(
  providers: ReadonlyArray<ServerProvider>,
  overrides: AgentPersonaProviderOverrides = {},
  resolve: MFunctionType = mFallback,
) {
  const instances = new Map(
    providers
      .filter((p) => p.driver === "claudeAgent")
      .map((p) => [p.instanceId, resolveProviderInstanceDisplayName(p)]),
  );
  // Keep a copied persona's other instances editable even when this machine doesn't have them.
  for (const key of Object.keys(overrides)) {
    const id = ProviderInstanceId.make(key);
    if (!providers.some((provider) => provider.instanceId === id)) instances.set(id, id);
  }
  const inherit = { id: "inherit", title: resolve(msg("Use provider setting")) };
  const modes = [
    inherit,
    { id: "default", title: resolve(msg("Use global default")) },
    ...IDLE_COMPACTION_MODES.map(({ value }) => ({
      id: value,
      title: idleCompactionModeLabel(value, resolve),
    })),
  ] as const;
  return Array.from(instances, ([instanceId, label]) => {
    const { autoCompactWindow, idleCompaction } = overrides[instanceId] ?? {};
    const update = (
      window: string | undefined,
      idle: AgentPersonaClaudeCompaction["idleCompaction"],
    ): AgentPersonaProviderOverrides => {
      const { [instanceId]: _previous, ...others } = overrides;
      if (window === undefined && idle === undefined) return others;
      return {
        ...others,
        [instanceId]: {
          ...(window === undefined ? {} : { autoCompactWindow: window }),
          ...(idle === undefined ? {} : { idleCompaction: idle }),
        },
      };
    };
    const windowOptions = [inherit, { id: "persona", title: resolve(msg("Set for this persona")) }];
    return {
      instanceId,
      label,
      autoCompactWindow,
      windowLabel: resolve(msg("Token limit")),
      placeholder: resolve(msg("Claude's default")),
      hint: resolve(msg("Enter 100,000 to 1,000,000 tokens or leave blank for Claude's default.")),
      invalid: !validPersonaCompaction({ [instanceId]: overrides[instanceId] ?? {} }),
      setWindow: (window: string) => update(window.trim(), idleCompaction),
      selects: [
        {
          label: resolve(msg("Auto-compact after")),
          options: windowOptions,
          selected: autoCompactWindow === undefined ? inherit : windowOptions[1]!,
          select: (id: string) =>
            update(id === "inherit" ? undefined : (autoCompactWindow ?? ""), idleCompaction),
        },
        {
          label: resolve(msg("Compact idle threads")),
          options: modes,
          selected: modes.find((option) => option.id === idleCompaction) ?? inherit,
          select: (id: string) =>
            update(
              autoCompactWindow,
              id === "default"
                ? "default"
                : IDLE_COMPACTION_MODES.find(({ value }) => value === id)?.value,
            ),
        },
      ],
    };
  });
}

export interface AgentPersonaCreateDraft {
  readonly displayName: string;
  readonly id: string;
  readonly description: string;
  readonly instructions: string;
  readonly access: AgentPersonaAccess;
  readonly modelRoute: ReadonlyArray<AgentPersonaModelEntry>;
  readonly independentReviewer: boolean;
  readonly providerOverrides?: AgentPersonaProviderOverrides | undefined;
}

/** Prefill the create dialog from any listed agent; the copy gets its own name and ID. */
export function agentPersonaDuplicateDraft(
  definition: AgentPersonaDefinitionView,
  resolve: MFunctionType = mFallback,
): AgentPersonaCreateDraft {
  const access = definition.access;
  if (access === undefined)
    throw new Error(
      resolve(msg("Update the environment to duplicate this persona with its access level.")),
    );
  return {
    // English: the name is saved into the server's persona library, which every client and agent reads.
    displayName: `${definition.displayName} copy`,
    id: agentPersonaIdFromName(`${definition.id}-copy`),
    description: definition.description,
    instructions: definition.instructions,
    access,
    modelRoute: definition.models ?? definition.modelRoute,
    providerOverrides: definition.providerOverrides,
    independentReviewer: definition.independentReviewer === true,
  };
}

export type AgentPersonaDrift = "current" | "changed" | "unknown";

/**
 * Compare a thread's launch snapshot with the library's current definition. Legacy
 * snapshots without a digest, snapshots edited at launch, and agents no longer listed, cannot be
 * compared.
 */
export function agentPersonaDrift(
  assignment: Pick<
    OrchestrationV2AgentPersonaAssignment,
    "personaId" | "definitionDigest" | "instructionsEdited"
  >,
  catalog: OrchestrationV2AgentPersonaCatalog | null | undefined,
): AgentPersonaDrift {
  // An edited snapshot differs from the library's definition by the person's own choice.
  if (assignment.instructionsEdited === true || assignment.definitionDigest === undefined)
    return "unknown";
  const current = catalog?.personas.find(({ personaId }) => personaId === assignment.personaId);
  if (current?.definitionDigest === undefined) return "unknown";
  return current.definitionDigest === assignment.definitionDigest ? "current" : "changed";
}

export const AGENT_PERSONA_DRIFT_MESSAGE = msg(
  "This persona's definition changed after this task launched. The task keeps the definition it started with; start a new task to use the current one.",
);

const parentFolder = (path: string) =>
  path
    .split(/[\\/]+/)
    .filter((segment) => segment !== "")
    .at(-2);

/**
 * Short origin for a catalog row; folder origins name the file's parent folder only. An imported
 * copy that overrides a folder persona names that folder instead of reading "Personal".
 */
export function agentPersonaOriginLabel(
  origin: AgentPersonaOrigin,
  overridesFolder?: string,
  resolve: MFunctionType = mFallback,
): string {
  switch (origin.kind) {
    case "bundled":
      return resolve(msg("Bundled example"));
    case "imported": {
      if (overridesFolder === undefined)
        return resolve(msg("Personal", { $context: "where a persona comes from" }));
      const folder = parentFolder(overridesFolder);
      return folder === undefined
        ? resolve(msg("Overrides folder", { $context: "where a persona comes from" }))
        : resolve(msg("Overrides {folder}", { folder }));
    }
    case "folder": {
      const folder = parentFolder(origin.path);
      return folder === undefined
        ? resolve(msg("Folder", { $context: "where a persona comes from" }))
        : resolve(msg("Folder · {folder}", { folder }));
    }
  }
}

/** What an override means, wherever its badge is explained. */
export const AGENT_PERSONA_OVERRIDE_NOTE = msg(
  "Hides the team version for everyone on this server. To get it back, Remove this persona, then Restore the team one.",
);

const compactCount = (value: number, locale: string): string => {
  // toFixed rounds as English always did; Intl only swaps the decimal separator.
  const scaled = new Intl.NumberFormat(locale, { maximumFractionDigits: 1, useGrouping: false });
  return value >= 1_000_000
    ? `${scaled.format(Number((value / 1_000_000).toFixed(1)))}M`
    : value >= 1_000
      ? `${scaled.format(Number((value / 1_000).toFixed(1)))}k`
      : String(value);
};

/** Whole-unit duration such as "45s", "2m 10s", or "1h 5m". */
export function formatAgentPersonaDuration(
  milliseconds: number,
  resolve: MFunctionType = mFallback,
): string {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return resolve(msg("{seconds}s", { seconds }));
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60)
    return resolve(msg("{minutes}m {seconds}s", { minutes, seconds: seconds % 60 }));
  return resolve(
    msg("{hours}h {minutes}m", { hours: Math.floor(minutes / 60), minutes: minutes % 60 }),
  );
}

export interface AgentPersonaUsageSummary {
  readonly line: string;
  readonly routes: ReadonlyArray<string>;
}

/** One dense line per agent; absent metrics are left out rather than shown as zero. */
export function presentAgentPersonaUsage(
  entry: AgentPersonaUsageEntry,
  resolve: MFunctionType = mFallback,
  /** The UI language, for the token counts' decimal separator. */
  locale = "en",
): AgentPersonaUsageSummary {
  const parts = [
    resolve(
      msg("{count, plural, one {{count} task} other {{count} tasks}}", { count: entry.threads }),
    ),
    resolve(msg("{count, plural, one {{count} run} other {{count} runs}}", { count: entry.runs })),
  ];
  if (entry.runs > 0)
    parts.push(
      resolve(msg("{count} completed", { count: entry.completedRuns, $context: "runs" })),
      resolve(msg("{count} failed", { count: entry.failedRuns, $context: "runs" })),
    );
  if (entry.averageRunDurationMs !== null)
    parts.push(
      resolve(
        msg("avg {duration}", {
          duration: formatAgentPersonaDuration(entry.averageRunDurationMs, resolve),
        }),
      ),
    );
  if (entry.inputTokens !== null && entry.outputTokens !== null)
    parts.push(
      resolve(
        msg("{input} in / {output} out", {
          input: compactCount(entry.inputTokens, locale),
          output: compactCount(entry.outputTokens, locale),
          $context: "tokens",
        }),
      ),
    );
  if (entry.lastLaunchedAt !== null)
    parts.push(
      resolve(
        msg("last {date}", { date: entry.lastLaunchedAt.slice(0, 10), $context: "last launched" }),
      ),
    );
  return {
    line: parts.join(" · "),
    routes: entry.routes.map((route) =>
      resolve(
        msg(
          "{count, plural, one {{provider} · {model} ({count} task)} other {{provider} · {model} ({count} tasks)}}",
          { provider: providerLabel(route.driver), model: route.model, count: route.threads },
        ),
      ),
    ),
  };
}

export function agentPersonaUsageById(
  usage: AgentPersonaUsage | null | undefined,
): ReadonlyMap<string, AgentPersonaUsageEntry> {
  return new Map((usage?.personas ?? []).map((entry) => [entry.personaId, entry]));
}

/** The only git prompts the roles spec allows: uncommitted work and a remote that moved on. */
export function agentPersonaFolderNudges(
  git: AgentPersonaFolderGitStatus | null,
  resolve: MFunctionType = mFallback,
): ReadonlyArray<string> {
  if (git === null) return [];
  const nudges: string[] = [];
  if (git.uncommittedChanges)
    nudges.push(resolve(msg("Uncommitted changes in this folder. Commit to share them.")));
  if (git.remoteAhead !== null && git.remoteAhead > 0)
    nudges.push(
      resolve(
        msg(
          "{count, plural, one {{count} new commit on the remote. Pull to update this library.} other {{count} new commits on the remote. Pull to update this library.}}",
          { count: git.remoteAhead },
        ),
      ),
    );
  return nudges;
}

/**
 * A missing folder is an error once the user configured it. An absent default folder
 * contributes no definitions; personal personas are stored separately.
 */
export function agentPersonaFolderStatusLabel(
  folder: AgentPersonaLibraryFolder,
  configured: boolean | undefined = true,
  resolve: MFunctionType = mFallback,
): string {
  if (!folder.exists)
    return configured
      ? resolve(msg("Missing", { $context: "a persona library folder" }))
      : resolve(msg("Default · not created"));
  return resolve(
    msg("{count, plural, one {{count} definition} other {{count} definitions}}", {
      count: folder.definitionCount,
    }),
  );
}

/**
 * What a draft launch will pin once the server resolves the agent: built from the catalog's
 * current route so the composer can show the same lock control before and after the first send.
 */
export function draftAgentAssignmentPreview(
  personaId: string,
  catalog: OrchestrationV2AgentPersonaCatalog | null | undefined,
): OrchestrationV2AgentPersonaAssignment | null {
  const persona = catalog?.personas.find((candidate) => candidate.personaId === personaId);
  if (
    persona === undefined ||
    persona.availability.status !== "available" ||
    !isAgentPersonaAuthorityPolicy(persona.defaultAuthorityPolicy)
  )
    return null;
  return {
    personaId: persona.personaId,
    definitionVersion: persona.definitionVersion,
    ...(persona.definitionDigest === undefined
      ? {}
      : { definitionDigest: persona.definitionDigest }),
    displayName: persona.displayName,
    authorityPolicy: persona.defaultAuthorityPolicy,
    resolvedRoute: persona.availability.resolvedRoute,
    ...(persona.availability.resolvedEntryIndex === undefined
      ? {}
      : { resolvedEntryIndex: persona.availability.resolvedEntryIndex }),
    resolvedDriver: persona.availability.resolvedDriver,
    resolvedModelSelection: persona.availability.resolvedModelSelection,
  };
}

/**
 * The model a composer presents and sends for a thread or draft: the persona's current model when
 * one is given, otherwise the composer's own pick. A remembered pick the person never made on a
 * persona thread would otherwise switch the worker on the next message.
 */
export const composerModelSelectionForThread = (
  assignment: OrchestrationV2AgentPersonaAssignment | null | undefined,
  fallback: ModelSelection,
): ModelSelection => assignment?.resolvedModelSelection ?? fallback;
