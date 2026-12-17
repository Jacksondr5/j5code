import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { EnvironmentAuthorizationError } from "../auth.ts";
import {
  EnvironmentId,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "../baseSchemas.ts";
import { ProviderOptionSelections } from "../model.ts";
import { ModelSelection } from "../modelSelection.ts";
import { RuntimeMode } from "../providerPolicy.ts";
import { ProviderDriverKind, ProviderInstanceId } from "../providerInstance.ts";
import { ClaudeSettings, globalIdleCompaction, resolveIdleCompaction } from "../settings.ts";

/**
 * J5-owned agent persona wire schemas. Upstream orchestration structs reference only
 * `OrchestrationV2AgentPersonaAssignment` and `OrchestrationV2AgentPersonaRequest`
 * through additive-optional fields; everything else stays here.
 */
export const BUILT_IN_AGENT_PERSONA_IDS = [
  "scout",
  "navigator",
  "advocate",
  "skeptic",
  "builder",
  "critic",
  "sentry",
  "publisher",
  "investigator",
  "prosecutor",
  "herald",
] as const;

export const AgentPersonaId = TrimmedNonEmptyString.check(
  Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
);
export type AgentPersonaId = typeof AgentPersonaId.Type;

export const BuiltInAgentPersonaId = Schema.Literals(BUILT_IN_AGENT_PERSONA_IDS);
export type BuiltInAgentPersonaId = typeof BuiltInAgentPersonaId.Type;

export const AgentPersonaAccess = Schema.Literals(["read-only", "workspace-write", "full-access"]);
export type AgentPersonaAccess = typeof AgentPersonaAccess.Type;

export const AgentPersonaAuthorityPolicy = Schema.Literals([
  "read-only",
  "workspace-write",
  "critic-review",
  "critic-fix",
  "diagnostic",
  "publish-only",
  "full-access",
]);
export type AgentPersonaAuthorityPolicy = typeof AgentPersonaAuthorityPolicy.Type;
export const isAgentPersonaAuthorityPolicy = Schema.is(AgentPersonaAuthorityPolicy);

/**
 * A policy as the server reports it. Read models accept any name so a policy added by a newer
 * server costs one unsupported row instead of the whole payload; what clients send and what the
 * server validates stay on the closed `AgentPersonaAuthorityPolicy`.
 */
export const AgentPersonaReportedAuthorityPolicy = Schema.String;
export type AgentPersonaReportedAuthorityPolicy = typeof AgentPersonaReportedAuthorityPolicy.Type;

/** A limit on agent-picked personas that an "Allow this once" exception can waive. */
export const AgentPersonaPickConstraint = Schema.Literals([
  "model-not-eligible",
  "access-above-caller",
]);
export type AgentPersonaPickConstraint = typeof AgentPersonaPickConstraint.Type;

/** Why a persona launch was refused, the same on every launch path. */
export const AgentPersonaBlockCode = Schema.Literals([
  "library_empty",
  "persona_not_found",
  "persona_disabled",
  "persona_invalid",
  "models_exhausted",
  "library_unreadable",
]);
export type AgentPersonaBlockCode = typeof AgentPersonaBlockCode.Type;

/**
 * A refused persona launch, as an ask to the person shows it. `waivable` is the one limit that
 * "Allow this once" would lift for one launch; null when no single waiver lets it run.
 */
export const AgentPersonaEscalationView = Schema.Struct({
  escalationId: Schema.String,
  personaId: Schema.String,
  waivable: Schema.NullOr(AgentPersonaPickConstraint),
  status: Schema.Literals(["open", "granted", "used"]),
  /** J5's own account of the block, shown apart from the agent's words so they can't alter it. */
  summary: Schema.String,
});
export type AgentPersonaEscalationView = typeof AgentPersonaEscalationView.Type;

/** A block another machine holds, as an ask here carries it. The person's client reads it there. */
export const AgentPersonaEscalationElsewhere = Schema.Struct({
  escalationId: Schema.String,
  personaId: Schema.String,
  environmentId: EnvironmentId,
  /** That machine's name, as this server knows it. */
  environmentLabel: Schema.String,
  status: Schema.Literals(["open", "granted", "used"]),
});
export type AgentPersonaEscalationElsewhere = typeof AgentPersonaEscalationElsewhere.Type;

/**
 * A persona create or edit an agent drafted, as an ask to the person shows it. "Save persona"
 * writes it to the library while it is open; a saved draft is never saved again.
 */
export const AgentPersonaDraftView = Schema.Struct({
  draftId: Schema.String,
  personaId: Schema.String,
  mode: Schema.Literals(["create", "edit"]),
  /** An edit of a folder persona, which saves as an environment override. */
  overridesFolder: Schema.Boolean,
  status: Schema.Literals(["open", "saved"]),
  /** J5's own account of the draft, shown apart from the agent's words. */
  summary: Schema.String,
});
export type AgentPersonaDraftView = typeof AgentPersonaDraftView.Type;

/**
 * Who picked the persona, which sets its limits: a person's pick runs on its own models with its
 * saved access; an agent's is held to Models for custom members and the caller's access.
 */
export const AgentPersonaPickSource = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("person") }),
  Schema.Struct({ kind: Schema.Literal("agent") }),
  Schema.Struct({ kind: Schema.Literal("allow-once"), waived: AgentPersonaPickConstraint }),
]);
export type AgentPersonaPickSource = typeof AgentPersonaPickSource.Type;

/**
 * How an independent reviewer's model relates to the authors of the work it reviews, decided once
 * at creation. `same-model-as-author` wins over `unknown-authors`; neither is an independent review.
 */
export const AgentPersonaReviewIndependence = Schema.Struct({
  outcome: Schema.Literals(["different-model", "same-model-as-author", "unknown-authors"]),
  /** Model ids (slugs) the authors ran on. */
  authorModels: Schema.Array(TrimmedNonEmptyString),
  authorThreadIds: Schema.Array(ThreadId),
  /** Some work was done where J5 cannot see the model, such as a provider-native subagent. */
  partlyUnknown: Schema.Boolean,
  /** The server reorders away from the authors; a model a person or an agent chose is kept. */
  modelChosenBy: Schema.Literals(["server", "person", "agent"]),
});
export type AgentPersonaReviewIndependence = typeof AgentPersonaReviewIndependence.Type;

// Reuse the provider constraints without its decoding defaults. Absence means inherit.
const ClaudeCompactionFields = Schema.Struct({
  autoCompactWindow: Schema.optionalKey(
    TrimmedString.pipe(Schema.decodeTo(Schema.toType(ClaudeSettings.fields.autoCompactWindow))),
  ),
  idleCompaction: Schema.optionalKey(Schema.toType(ClaudeSettings.fields.idleCompaction)),
});
export const AgentPersonaClaudeCompaction = Schema.Record(Schema.String, Schema.String)
  .check(
    Schema.makeFilter((fields) =>
      Object.keys(fields).every((key) => Object.hasOwn(ClaudeCompactionFields.fields, key)),
    ),
  )
  .pipe(Schema.decodeTo(ClaudeCompactionFields));
export type AgentPersonaClaudeCompaction = typeof AgentPersonaClaudeCompaction.Type;
export const AgentPersonaProviderOverrides = Schema.Record(
  ProviderInstanceId,
  AgentPersonaClaudeCompaction,
);
export type AgentPersonaProviderOverrides = typeof AgentPersonaProviderOverrides.Type;

/**
 * Launch-time provenance; definitionDigest references an environment-owned snapshot. The model
 * fields and active compaction settings follow a person's model switch.
 */
export const OrchestrationV2AgentPersonaAssignment = Schema.Struct({
  personaId: AgentPersonaId,
  definitionVersion: PositiveInt,
  definitionDigest: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
  displayName: Schema.optional(TrimmedNonEmptyString),
  authorityPolicy: AgentPersonaReportedAuthorityPolicy,
  resolvedRoute: Schema.Literals(["primary", "fallback", "override"]),
  resolvedEntryIndex: Schema.optional(NonNegativeInt),
  resolvedDriver: ProviderDriverKind,
  resolvedModelSelection: ModelSelection,
  /** Only the active Claude instance's settings from the launch snapshot. */
  claudeCompaction: Schema.optional(AgentPersonaClaudeCompaction),
  /** Human-approved crew access, independent of the persona behavior instructions. */
  runtimeModeOverride: Schema.optional(RuntimeMode),
  /** The snapshot carries instructions the person edited at launch, so it never matches the library's. */
  instructionsEdited: Schema.optional(Schema.Boolean),
  /** Absent on assignments made before pick sources were recorded. */
  pickSource: Schema.optional(AgentPersonaPickSource),
  /** Present only for a persona flagged as an independent reviewer. */
  reviewIndependence: Schema.optional(AgentPersonaReviewIndependence),
  /** Present once a person switched the worker off its launch model. */
  modelSwitchedBy: Schema.optional(Schema.Literal("person")),
});
export type OrchestrationV2AgentPersonaAssignment =
  typeof OrchestrationV2AgentPersonaAssignment.Type;

export function resolvePersonaIdleCompaction(
  settings: Parameters<typeof resolveIdleCompaction>[0],
  instanceId: ProviderInstanceId,
  assignment: OrchestrationV2AgentPersonaAssignment | undefined,
) {
  const mode =
    assignment?.resolvedModelSelection.instanceId === instanceId
      ? assignment.claudeCompaction?.idleCompaction
      : undefined;
  return mode === "default"
    ? globalIdleCompaction(settings)
    : (mode ?? resolveIdleCompaction(settings, instanceId));
}

/** The assignment as the server issues it in commands, where only known policies are valid. */
export const OrchestrationV2AgentPersonaCommandAssignment = Schema.Struct({
  ...OrchestrationV2AgentPersonaAssignment.fields,
  authorityPolicy: AgentPersonaAuthorityPolicy,
});
export type OrchestrationV2AgentPersonaCommandAssignment =
  typeof OrchestrationV2AgentPersonaCommandAssignment.Type;

/** Why one route of a definition could not be used in this environment. */
export const AgentPersonaRouteFailureCode = Schema.Literals([
  "provider-not-configured",
  "provider-unavailable",
  "provider-disabled",
  "provider-not-installed",
  "provider-error",
  "provider-unauthenticated",
  "model-not-advertised",
  "reasoning-effort-not-advertised",
  "authority-not-enforceable",
  "usage-limit",
  "option-not-advertised",
  /** Outside Models for custom members; only an agent's pick reports it, never the catalog. */
  "model-not-eligible",
  /** Broader access on this driver than the agent picking it runs with; only an agent's pick. */
  "access-above-caller",
]);
export type AgentPersonaRouteFailureCode = typeof AgentPersonaRouteFailureCode.Type;

/** One rejected route with the reasons every candidate provider gave. */
export const AgentPersonaRouteAttempt = Schema.Struct({
  route: Schema.Literals(["primary", "fallback"]),
  entryIndex: Schema.optional(NonNegativeInt),
  instanceId: Schema.optional(ProviderInstanceId),
  driver: Schema.optional(ProviderDriverKind),
  model: TrimmedNonEmptyString,
  reasoningEffort: Schema.optional(TrimmedNonEmptyString),
  failures: Schema.Array(AgentPersonaRouteFailureCode),
});
export type AgentPersonaRouteAttempt = typeof AgentPersonaRouteAttempt.Type;

export const OrchestrationV2AgentPersonaAvailability = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("available"),
    resolvedRoute: Schema.Literals(["primary", "fallback"]),
    resolvedEntryIndex: Schema.optional(NonNegativeInt),
    resolvedDriver: ProviderDriverKind,
    resolvedModelSelection: ModelSelection,
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: Schema.Literals([
      "routes-unavailable",
      "authority-not-enforceable",
      "disabled",
      "removed",
    ]),
    /** Per-route detail behind a blocked reason; absent for disabled and removed entries. */
    attempts: Schema.optional(Schema.Array(AgentPersonaRouteAttempt)),
  }),
]);
export type OrchestrationV2AgentPersonaAvailability =
  typeof OrchestrationV2AgentPersonaAvailability.Type;

/** The legacy target with its level, as agents write it; a model without one uses an instance entry. */
export const AgentPersonaLeveledModelTarget = Schema.Struct({
  driver: ProviderDriverKind,
  model: TrimmedNonEmptyString,
  reasoningEffort: TrimmedNonEmptyString,
});
/** Any provider driver; launch checks whether a signed-in instance advertises the model. */
export const AgentPersonaModelTarget = Schema.Struct({
  ...AgentPersonaLeveledModelTarget.fields,
  /** Omitted only for a model that advertises no reasoning option. */
  reasoningEffort: Schema.optionalKey(TrimmedNonEmptyString),
});
export type AgentPersonaModelTarget = typeof AgentPersonaModelTarget.Type;

const AgentPersonaInstanceModelEntry = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.optionalKey(ProviderOptionSelections),
  reasoningEffort: Schema.optionalKey(Schema.Never),
}).check(
  Schema.makeFilter((selection) => {
    const ids = (selection.options ?? []).map(({ id }) => id);
    return new Set(ids).size === ids.length;
  }),
);

/** Legacy targets stay intact so immutable snapshot digests do not change. */
export const AgentPersonaModelEntry = Schema.Union([
  AgentPersonaModelTarget,
  AgentPersonaInstanceModelEntry,
]);
export type AgentPersonaModelEntry = typeof AgentPersonaModelEntry.Type;
export const AgentPersonaLeveledModelEntry = Schema.Union([
  AgentPersonaLeveledModelTarget,
  AgentPersonaInstanceModelEntry,
]);
export const AgentPersonaModelRoute = Schema.Array(AgentPersonaModelEntry).check(
  Schema.isMinLength(1),
);

/** A persona as a library stores and snapshots it, and as a linked machine sends it. */
export const AgentPersonaDefinition = Schema.Struct({
  id: AgentPersonaId,
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  displayName: TrimmedNonEmptyString,
  description: TrimmedNonEmptyString,
  acceptedInput: Schema.optional(TrimmedNonEmptyString),
  // Retained only for stored-definition identity; their values never affect behavior.
  artifacts: Schema.optional(Schema.Unknown),
  inputArtifacts: Schema.optional(Schema.Unknown),
  outputArtifact: Schema.optional(Schema.Unknown),
  authority: Schema.optional(
    Schema.Struct({
      defaultPolicy: AgentPersonaAuthorityPolicy,
      allowedPolicies: Schema.Array(AgentPersonaAuthorityPolicy),
    }),
  ),
  access: Schema.optional(AgentPersonaAccess),
  modelRoute: Schema.NonEmptyArray(AgentPersonaModelEntry),
  instructions: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32768)),
  // Absent unless set, so a definition saved before the flag keeps its digest.
  independentReviewer: Schema.optional(Schema.Boolean),
  providerOverrides: Schema.optional(AgentPersonaProviderOverrides),
});
export type AgentPersonaDefinition = typeof AgentPersonaDefinition.Type;

/**
 * What a linked J5 machine sends with a persona it delegates: its definition (opaque, so the launch
 * tool's schema stays small; decoded where it is picked), who picked it and the caller's access.
 * `linkLevel` is set here from the link's approved access, never taken from the wire.
 */
export const OrchestrationV2DelegatedPersonaPick = Schema.Struct({
  definition: Schema.optional(Schema.Unknown),
  pickSource: Schema.Literals(["person", "agent"]),
  callerAccess: Schema.Struct({
    runtimeMode: RuntimeMode,
    sandbox: Schema.optional(Schema.Literals(["readOnly", "workspaceWrite"])),
  }),
  authorModels: Schema.Array(Schema.String),
  authorsPartlyUnknown: Schema.Boolean,
  linkLevel: Schema.optional(RuntimeMode),
  /** The id a refusal is recorded under and the agent it is for; `allowOnce` retries a granted one. */
  escalation: Schema.optional(
    Schema.Struct({
      id: Schema.String,
      callerParticipantId: Schema.String,
      allowOnce: Schema.optional(Schema.String),
    }),
  ),
});
export type OrchestrationV2DelegatedPersonaPick = typeof OrchestrationV2DelegatedPersonaPick.Type;

export const OrchestrationV2AgentPersonaRequest = Schema.Struct({
  personaId: AgentPersonaId,
  authorityPolicy: Schema.optional(AgentPersonaAuthorityPolicy),
  delegated: Schema.optional(OrchestrationV2DelegatedPersonaPick),
});
export type OrchestrationV2AgentPersonaRequest = typeof OrchestrationV2AgentPersonaRequest.Type;

export const AgentPersonaModelEntryStatus = Schema.Struct({
  index: NonNegativeInt,
  target: AgentPersonaModelEntry,
  modelSelection: Schema.optional(ModelSelection),
  failures: Schema.Array(AgentPersonaRouteFailureCode),
});
export type AgentPersonaModelEntryStatus = typeof AgentPersonaModelEntryStatus.Type;

export * from "./agentPersonaReasoning.ts";

export const AgentPersonaEditableDetails = Schema.Struct({
  providerOverrides: Schema.optional(AgentPersonaProviderOverrides),
  definitionDigest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  modelRoute: AgentPersonaModelRoute,
});
export const AGENT_PERSONA_INSTRUCTIONS_MAX_LENGTH = 32768;
const AgentPersonaInstructions = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(AGENT_PERSONA_INSTRUCTIONS_MAX_LENGTH),
);
export const AgentPersonaEditInput = Schema.Struct({
  personaId: AgentPersonaId,
  expectedDigest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  displayName: TrimmedNonEmptyString.check(Schema.isMaxLength(65536)),
  description: TrimmedNonEmptyString.check(Schema.isMaxLength(65536)),
  instructions: AgentPersonaInstructions,
  access: AgentPersonaAccess,
  modelRoute: AgentPersonaModelRoute,
  /** Omitted keeps the stored flag, so an older client cannot clear it. */
  independentReviewer: Schema.optional(Schema.Boolean),
  providerOverrides: Schema.optional(AgentPersonaProviderOverrides),
});
export type AgentPersonaEditInput = typeof AgentPersonaEditInput.Type;

/** Read view with a legacy two-model summary; `models` retains the complete ordered list. */
export const AgentPersonaDefinitionView = Schema.Struct({
  id: AgentPersonaId,
  version: PositiveInt,
  displayName: TrimmedNonEmptyString,
  description: TrimmedNonEmptyString,
  instructions: AgentPersonaInstructions,
  acceptedInput: Schema.optional(TrimmedNonEmptyString),
  authority: Schema.Struct({
    defaultPolicy: AgentPersonaReportedAuthorityPolicy,
    allowedPolicies: Schema.Array(AgentPersonaReportedAuthorityPolicy),
  }),
  modelRoute: Schema.Tuple([AgentPersonaLeveledModelTarget, AgentPersonaLeveledModelTarget]),
  models: Schema.optional(Schema.NonEmptyArray(AgentPersonaModelEntry)),
  access: Schema.optional(AgentPersonaAccess),
  independentReviewer: Schema.optional(Schema.Boolean),
  providerOverrides: Schema.optional(AgentPersonaProviderOverrides),
});
export type AgentPersonaDefinitionView = typeof AgentPersonaDefinitionView.Type;

/** A personal agent authored in Settings; the server fills the remaining definition fields. */
export const AgentPersonaCreateInput = Schema.Struct({
  id: AgentPersonaId,
  displayName: TrimmedNonEmptyString.check(Schema.isMaxLength(65536)),
  description: TrimmedNonEmptyString.check(Schema.isMaxLength(65536)),
  instructions: AgentPersonaInstructions,
  access: AgentPersonaAccess,
  modelRoute: AgentPersonaModelRoute,
  independentReviewer: Schema.optional(Schema.Boolean),
  providerOverrides: Schema.optional(AgentPersonaProviderOverrides),
});
export type AgentPersonaCreateInput = typeof AgentPersonaCreateInput.Type;

/** Where the definition in effect came from; folder paths are server paths shown for orientation only. */
export const AgentPersonaOrigin = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("bundled") }),
  Schema.Struct({ kind: Schema.Literal("imported") }),
  Schema.Struct({ kind: Schema.Literal("folder"), path: TrimmedNonEmptyString }),
]);
export type AgentPersonaOrigin = typeof AgentPersonaOrigin.Type;

/** Environment-specific, presentation-safe view of one library persona. */
export const OrchestrationV2AgentPersonaCatalogEntry = Schema.Struct({
  modelEntries: Schema.optional(Schema.Array(AgentPersonaModelEntryStatus)),
  personaId: AgentPersonaId,
  imported: Schema.optional(Schema.Boolean),
  origin: Schema.optional(AgentPersonaOrigin),
  /** An imported copy that overrides a folder persona: that folder definition's file. */
  overridesFolder: Schema.optional(TrimmedNonEmptyString),
  /** A source or bundled definition the user removed; it stays listed so it can be restored. */
  removed: Schema.optional(Schema.Boolean),
  /** Content digest of the current definition; compared with launch snapshots to show drift. */
  definitionDigest: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
  orderedEditable: Schema.optional(AgentPersonaEditableDetails),
  definitionVersion: PositiveInt,
  displayName: TrimmedNonEmptyString,
  description: TrimmedNonEmptyString,
  acceptedInput: Schema.optional(TrimmedNonEmptyString),
  access: Schema.optional(AgentPersonaAccess),
  models: Schema.optional(Schema.NonEmptyArray(AgentPersonaModelEntry)),
  /** Reviewers prefer a model that didn't write the work they review; never a block. */
  independentReviewer: Schema.optional(Schema.Boolean),
  defaultAuthorityPolicy: AgentPersonaReportedAuthorityPolicy,
  allowedAuthorityPolicies: Schema.Array(AgentPersonaReportedAuthorityPolicy),
  availability: OrchestrationV2AgentPersonaAvailability,
});
export type OrchestrationV2AgentPersonaCatalogEntry =
  typeof OrchestrationV2AgentPersonaCatalogEntry.Type;

export class AgentPersonaCatalogError extends Schema.TaggedError<AgentPersonaCatalogError>()(
  "AgentPersonaCatalogError",
  { message: Schema.String },
) {}

/** The provider drivers whose sandbox enforces one runtime policy; the editor shows these. */
export const AgentPersonaPolicyEnforcement = Schema.Struct({
  policy: AgentPersonaReportedAuthorityPolicy,
  drivers: Schema.Array(ProviderDriverKind),
});
export type AgentPersonaPolicyEnforcement = typeof AgentPersonaPolicyEnforcement.Type;

export const OrchestrationV2AgentPersonaCatalog = Schema.Struct({
  /** Invalid source files excluded from this catalog. Optional for older servers. */
  diagnostics: Schema.optional(
    Schema.Array(Schema.Struct({ path: Schema.String, message: Schema.String })),
  ),
  personas: Schema.Array(OrchestrationV2AgentPersonaCatalogEntry),
  /** Absent from servers that predate it. */
  policyEnforcement: Schema.optional(Schema.Array(AgentPersonaPolicyEnforcement)),
});
export type OrchestrationV2AgentPersonaCatalog = typeof OrchestrationV2AgentPersonaCatalog.Type;

/** User-authored definitions are YAML only; internal stores and snapshots stay JSON. */
export const isAgentPersonaDefinitionFile = (name: string): boolean => /\.ya?ml$/i.test(name);

export const AGENT_PERSONA_IMPORT_MAX_FILES = 50;
export const AGENT_PERSONA_IMPORT_MAX_BYTES = 65536;
export const AgentPersonaImportConflict = Schema.Struct({
  personaId: AgentPersonaId,
  displayName: TrimmedNonEmptyString,
  definitionDigest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export type AgentPersonaImportConflict = typeof AgentPersonaImportConflict.Type;
export class AgentPersonaImportConflictError extends Schema.TaggedError<AgentPersonaImportConflictError>()(
  "AgentPersonaImportConflictError",
  { message: Schema.String, conflicts: Schema.Array(AgentPersonaImportConflict) },
) {}

export const AgentPersonaImportFile = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(1024)),
  content: Schema.String.check(Schema.isMaxLength(AGENT_PERSONA_IMPORT_MAX_BYTES)),
});
export type AgentPersonaImportFile = typeof AgentPersonaImportFile.Type;

export const AgentPersonaImportInput = Schema.Struct({
  files: Schema.Array(AgentPersonaImportFile).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(AGENT_PERSONA_IMPORT_MAX_FILES),
  ),
  replaceExisting: Schema.Boolean,
  skippedPersonaIds: Schema.optional(
    Schema.Array(AgentPersonaId).check(Schema.isMaxLength(AGENT_PERSONA_IMPORT_MAX_FILES)),
  ),
  confirmedConflicts: Schema.optional(
    Schema.Array(AgentPersonaImportConflict).check(
      Schema.isMaxLength(AGENT_PERSONA_IMPORT_MAX_FILES),
    ),
  ),
});
export type AgentPersonaImportInput = typeof AgentPersonaImportInput.Type;

/**
 * Per-agent usage aggregated from the environment's thread, run, and provider-turn
 * projections at request time; nothing new is persisted. Token totals sum the
 * per-turn figures providers report and are absent when none were reported.
 */
export const AgentPersonaUsageEntry = Schema.Struct({
  personaId: AgentPersonaId,
  threads: NonNegativeInt,
  runs: NonNegativeInt,
  completedRuns: NonNegativeInt,
  failedRuns: NonNegativeInt,
  /** Mean wall-clock time of completed runs in milliseconds. */
  averageRunDurationMs: Schema.NullOr(NonNegativeInt),
  lastLaunchedAt: Schema.NullOr(Schema.String),
  inputTokens: Schema.NullOr(NonNegativeInt),
  outputTokens: Schema.NullOr(NonNegativeInt),
  /** Which pinned routes tasks actually resolved to, most used first. */
  routes: Schema.Array(
    Schema.Struct({
      driver: ProviderDriverKind,
      model: TrimmedNonEmptyString,
      threads: NonNegativeInt,
    }),
  ),
});
export type AgentPersonaUsageEntry = typeof AgentPersonaUsageEntry.Type;
export const AgentPersonaUsage = Schema.Struct({ personas: Schema.Array(AgentPersonaUsageEntry) });
export type AgentPersonaUsage = typeof AgentPersonaUsage.Type;

/** Read-only git signals for a source folder; the server never fetches, pulls, or commits. */
export const AgentPersonaFolderGitStatus = Schema.Struct({
  repositoryRoot: TrimmedNonEmptyString,
  /** Uncommitted changes within this folder. */
  uncommittedChanges: Schema.Boolean,
  /** Commits on the tracked remote branch not yet pulled; null without an upstream. */
  remoteAhead: Schema.NullOr(NonNegativeInt),
});
export type AgentPersonaFolderGitStatus = typeof AgentPersonaFolderGitStatus.Type;
export const AgentPersonaLibraryFolder = Schema.Struct({
  /** The entry as written in agent-personas.json (relative paths resolve from the state directory). */
  configuredPath: TrimmedNonEmptyString,
  path: TrimmedNonEmptyString,
  exists: Schema.Boolean,
  definitionCount: NonNegativeInt,
  git: Schema.NullOr(AgentPersonaFolderGitStatus),
});
export type AgentPersonaLibraryFolder = typeof AgentPersonaLibraryFolder.Type;
export const AgentPersonaLibrarySources = Schema.Struct({
  configPath: TrimmedNonEmptyString,
  /** False while the default folder applies and bundled examples fill in for a missing one. */
  configured: Schema.Boolean,
  folders: Schema.Array(AgentPersonaLibraryFolder),
});
export type AgentPersonaLibrarySources = typeof AgentPersonaLibrarySources.Type;
const AGENT_PERSONA_LIBRARY_MAX_FOLDERS = 32;
export const AgentPersonaLibraryFoldersInput = Schema.Struct({
  folders: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(4096))).check(
    Schema.isMaxLength(AGENT_PERSONA_LIBRARY_MAX_FOLDERS),
  ),
});
export type AgentPersonaLibraryFoldersInput = typeof AgentPersonaLibraryFoldersInput.Type;

// Library management RPCs. These ride the upstream WebSocket RPC transport through
// `J5RpcGroup` so environment scoping, remote connections, and
// mobile keep working without a second wire path, while every definition stays here.

export const J5_AGENT_PERSONA_WS_METHODS = {
  getAgentPersonaCatalog: "j5.agentPersonas.getCatalog",
  importAgentPersonas: "j5.agentPersonas.import",
  listAgentPersonaImportFiles: "j5.agentPersonas.listImportFiles",
  readAgentPersonaImportFiles: "j5.agentPersonas.readImportFiles",
  editImportedAgentPersona: "j5.agentPersonas.editImported",
  setImportedAgentPersonaEnabled: "j5.agentPersonas.setImportedEnabled",
  removeImportedAgentPersona: "j5.agentPersonas.removeImported",
  removeSourceAgentPersona: "j5.agentPersonas.removeSource",
  removeAgentPersona: "j5.agentPersonas.remove",
  restoreSourceAgentPersona: "j5.agentPersonas.restoreSource",
  createAgentPersona: "j5.agentPersonas.create",
  readAgentPersona: "j5.agentPersonas.read",
  getAgentPersonaUsage: "j5.agentPersonas.getUsage",
  getAgentPersonaLibrarySources: "j5.agentPersonas.getLibrarySources",
  setAgentPersonaLibraryFolders: "j5.agentPersonas.setLibraryFolders",
  setAgentPersonaEnabled: "j5.agentPersonas.setEnabled",
} as const;

export const J5AgentPersonaRpcSchemas = {
  getAgentPersonaCatalog: {
    input: Schema.Struct({}),
    output: OrchestrationV2AgentPersonaCatalog,
  },
  importAgentPersonas: {
    input: AgentPersonaImportInput,
    output: Schema.Struct({ importedIds: Schema.Array(AgentPersonaId) }),
  },
  /** YAML files directly inside a folder on the environment's machine, for the import picker. */
  listAgentPersonaImportFiles: {
    input: Schema.Struct({ directory: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)) }),
    output: Schema.Struct({
      files: Schema.Array(
        Schema.Struct({ name: TrimmedNonEmptyString, fullPath: TrimmedNonEmptyString }),
      ),
    }),
  },
  /**
   * Reads one YAML file, or every YAML file under a folder, from the environment's machine so
   * the result can go through `importAgentPersonas` and its conflict confirmation unchanged.
   */
  readAgentPersonaImportFiles: {
    input: Schema.Struct({ path: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)) }),
    output: Schema.Struct({
      files: Schema.Array(AgentPersonaImportFile).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(AGENT_PERSONA_IMPORT_MAX_FILES),
      ),
    }),
  },
  editImportedAgentPersona: {
    input: AgentPersonaEditInput,
    output: Schema.Void,
  },
  setImportedAgentPersonaEnabled: {
    input: Schema.Struct({ personaId: AgentPersonaId, enabled: Schema.Boolean }),
    output: Schema.Void,
  },
  removeImportedAgentPersona: {
    input: Schema.Struct({ personaId: AgentPersonaId }),
    output: Schema.Void,
  },
  removeSourceAgentPersona: {
    input: Schema.Struct({ personaId: AgentPersonaId }),
    output: Schema.Void,
  },
  removeAgentPersona: {
    input: Schema.Struct({ personaId: AgentPersonaId }),
    output: Schema.Void,
  },
  restoreSourceAgentPersona: {
    input: Schema.Struct({ personaId: AgentPersonaId }),
    output: Schema.Void,
  },
  createAgentPersona: {
    input: AgentPersonaCreateInput,
    output: Schema.Struct({ personaId: AgentPersonaId }),
  },
  readAgentPersona: {
    input: Schema.Struct({ personaId: AgentPersonaId }),
    output: Schema.Struct({
      definition: AgentPersonaDefinitionView,
      fileName: TrimmedNonEmptyString,
      yaml: Schema.String,
    }),
  },
  getAgentPersonaUsage: {
    input: Schema.Struct({}),
    output: AgentPersonaUsage,
  },
  getAgentPersonaLibrarySources: {
    input: Schema.Struct({}),
    output: AgentPersonaLibrarySources,
  },
  setAgentPersonaLibraryFolders: {
    input: AgentPersonaLibraryFoldersInput,
    output: Schema.Void,
  },
  /** On/off for any listed agent: imported copies keep their flag, source and bundled ids join a disabled list. */
  setAgentPersonaEnabled: {
    input: Schema.Struct({ personaId: AgentPersonaId, enabled: Schema.Boolean }),
    output: Schema.Void,
  },
} as const;

const catalogErrors = Schema.Union([EnvironmentAuthorizationError, AgentPersonaCatalogError]);

const WsJ5GetAgentPersonaCatalogRpc = Rpc.make(J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaCatalog, {
  payload: J5AgentPersonaRpcSchemas.getAgentPersonaCatalog.input,
  success: J5AgentPersonaRpcSchemas.getAgentPersonaCatalog.output,
  error: catalogErrors,
});
const WsJ5ImportAgentPersonasRpc = Rpc.make(J5_AGENT_PERSONA_WS_METHODS.importAgentPersonas, {
  payload: J5AgentPersonaRpcSchemas.importAgentPersonas.input,
  success: J5AgentPersonaRpcSchemas.importAgentPersonas.output,
  error: Schema.Union([
    EnvironmentAuthorizationError,
    AgentPersonaCatalogError,
    AgentPersonaImportConflictError,
  ]),
});
const WsJ5ListAgentPersonaImportFilesRpc = Rpc.make(
  J5_AGENT_PERSONA_WS_METHODS.listAgentPersonaImportFiles,
  {
    payload: J5AgentPersonaRpcSchemas.listAgentPersonaImportFiles.input,
    success: J5AgentPersonaRpcSchemas.listAgentPersonaImportFiles.output,
    error: catalogErrors,
  },
);
const WsJ5ReadAgentPersonaImportFilesRpc = Rpc.make(
  J5_AGENT_PERSONA_WS_METHODS.readAgentPersonaImportFiles,
  {
    payload: J5AgentPersonaRpcSchemas.readAgentPersonaImportFiles.input,
    success: J5AgentPersonaRpcSchemas.readAgentPersonaImportFiles.output,
    error: catalogErrors,
  },
);
const WsJ5EditImportedAgentPersonaRpc = Rpc.make(
  J5_AGENT_PERSONA_WS_METHODS.editImportedAgentPersona,
  {
    payload: J5AgentPersonaRpcSchemas.editImportedAgentPersona.input,
    success: J5AgentPersonaRpcSchemas.editImportedAgentPersona.output,
    error: catalogErrors,
  },
);
const WsJ5SetImportedAgentPersonaEnabledRpc = Rpc.make(
  J5_AGENT_PERSONA_WS_METHODS.setImportedAgentPersonaEnabled,
  {
    payload: J5AgentPersonaRpcSchemas.setImportedAgentPersonaEnabled.input,
    success: J5AgentPersonaRpcSchemas.setImportedAgentPersonaEnabled.output,
    error: catalogErrors,
  },
);
const WsJ5RemoveImportedAgentPersonaRpc = Rpc.make(
  J5_AGENT_PERSONA_WS_METHODS.removeImportedAgentPersona,
  {
    payload: J5AgentPersonaRpcSchemas.removeImportedAgentPersona.input,
    success: J5AgentPersonaRpcSchemas.removeImportedAgentPersona.output,
    error: catalogErrors,
  },
);
const WsJ5RemoveSourceAgentPersonaRpc = Rpc.make(
  J5_AGENT_PERSONA_WS_METHODS.removeSourceAgentPersona,
  {
    payload: J5AgentPersonaRpcSchemas.removeSourceAgentPersona.input,
    success: J5AgentPersonaRpcSchemas.removeSourceAgentPersona.output,
    error: catalogErrors,
  },
);
const WsJ5RemoveAgentPersonaRpc = Rpc.make(J5_AGENT_PERSONA_WS_METHODS.removeAgentPersona, {
  payload: J5AgentPersonaRpcSchemas.removeAgentPersona.input,
  success: J5AgentPersonaRpcSchemas.removeAgentPersona.output,
  error: catalogErrors,
});
const WsJ5RestoreSourceAgentPersonaRpc = Rpc.make(
  J5_AGENT_PERSONA_WS_METHODS.restoreSourceAgentPersona,
  {
    payload: J5AgentPersonaRpcSchemas.restoreSourceAgentPersona.input,
    success: J5AgentPersonaRpcSchemas.restoreSourceAgentPersona.output,
    error: catalogErrors,
  },
);

const WsJ5CreateAgentPersonaRpc = Rpc.make(J5_AGENT_PERSONA_WS_METHODS.createAgentPersona, {
  payload: J5AgentPersonaRpcSchemas.createAgentPersona.input,
  success: J5AgentPersonaRpcSchemas.createAgentPersona.output,
  error: catalogErrors,
});

const WsJ5ReadAgentPersonaRpc = Rpc.make(J5_AGENT_PERSONA_WS_METHODS.readAgentPersona, {
  payload: J5AgentPersonaRpcSchemas.readAgentPersona.input,
  success: J5AgentPersonaRpcSchemas.readAgentPersona.output,
  error: catalogErrors,
});

const WsJ5GetAgentPersonaUsageRpc = Rpc.make(J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaUsage, {
  payload: J5AgentPersonaRpcSchemas.getAgentPersonaUsage.input,
  success: J5AgentPersonaRpcSchemas.getAgentPersonaUsage.output,
  error: catalogErrors,
});

const WsJ5GetAgentPersonaLibrarySourcesRpc = Rpc.make(
  J5_AGENT_PERSONA_WS_METHODS.getAgentPersonaLibrarySources,
  {
    payload: J5AgentPersonaRpcSchemas.getAgentPersonaLibrarySources.input,
    success: J5AgentPersonaRpcSchemas.getAgentPersonaLibrarySources.output,
    error: catalogErrors,
  },
);

const WsJ5SetAgentPersonaLibraryFoldersRpc = Rpc.make(
  J5_AGENT_PERSONA_WS_METHODS.setAgentPersonaLibraryFolders,
  {
    payload: J5AgentPersonaRpcSchemas.setAgentPersonaLibraryFolders.input,
    success: J5AgentPersonaRpcSchemas.setAgentPersonaLibraryFolders.output,
    error: catalogErrors,
  },
);

const WsJ5SetAgentPersonaEnabledRpc = Rpc.make(J5_AGENT_PERSONA_WS_METHODS.setAgentPersonaEnabled, {
  payload: J5AgentPersonaRpcSchemas.setAgentPersonaEnabled.input,
  success: J5AgentPersonaRpcSchemas.setAgentPersonaEnabled.output,
  error: catalogErrors,
});

/** Joins `J5RpcGroup`; no other upstream registration exists. */
export const J5AgentPersonaRpcGroup = RpcGroup.make(
  WsJ5GetAgentPersonaCatalogRpc,
  WsJ5ImportAgentPersonasRpc,
  WsJ5ListAgentPersonaImportFilesRpc,
  WsJ5ReadAgentPersonaImportFilesRpc,
  WsJ5EditImportedAgentPersonaRpc,
  WsJ5SetImportedAgentPersonaEnabledRpc,
  WsJ5RemoveImportedAgentPersonaRpc,
  WsJ5RemoveSourceAgentPersonaRpc,
  WsJ5RemoveAgentPersonaRpc,
  WsJ5RestoreSourceAgentPersonaRpc,
  WsJ5CreateAgentPersonaRpc,
  WsJ5ReadAgentPersonaRpc,
  WsJ5GetAgentPersonaUsageRpc,
  WsJ5GetAgentPersonaLibrarySourcesRpc,
  WsJ5SetAgentPersonaLibraryFoldersRpc,
  WsJ5SetAgentPersonaEnabledRpc,
);
