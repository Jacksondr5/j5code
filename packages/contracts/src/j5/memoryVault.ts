import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/rpc";

import { EnvironmentAuthorizationError } from "../auth.ts";
import { ProjectId, ThreadId, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { J5ActionError } from "./actionError.ts";

/** Maximum UTF-8 bytes returned by a single `j5_vault_read` or `j5_vault_search` call. */
export const MEMORY_VAULT_MCP_MAX_BYTES = 40_000;
/** Maximum files scanned in a single `j5_vault_list` or `j5_vault_search` traversal before truncating loudly. */
export const MEMORY_VAULT_MAX_FILES = 2_000;
/** Maximum bytes read per individual note during read/search/write. */
export const MEMORY_VAULT_MAX_NOTE_BYTES = 2 * 1024 * 1024;
/** Canonical vault slug format: lowercase words joined by hyphens. */
const MEMORY_VAULT_SLUG_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const MAX_SLUG_BASE_LENGTH = 56;

export function suggestMemoryVaultSlug(text: string): string | null {
  const slug = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) return null;
  const prefixed = /^[a-z]/.test(slug) ? slug : `vault-${slug}`;
  return prefixed.slice(0, MAX_SLUG_BASE_LENGTH).replace(/-+$/g, "") || "vault";
}

export const MemoryVaultId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
export type MemoryVaultId = typeof MemoryVaultId.Type;

export const MemoryVaultSlug = Schema.String.check(
  Schema.isPattern(MEMORY_VAULT_SLUG_PATTERN),
  Schema.isMaxLength(64),
);
export type MemoryVaultSlug = typeof MemoryVaultSlug.Type;

export const MemoryVaultDigest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
export type MemoryVaultDigest = typeof MemoryVaultDigest.Type;

export const MemoryVaultPreset = Schema.Literals(["para", "generic"]);
export type MemoryVaultPreset = typeof MemoryVaultPreset.Type;

export const MemoryVaultStarterKind = Schema.Literals(["para", "blank"]);
export type MemoryVaultStarterKind = typeof MemoryVaultStarterKind.Type;

export const MemoryVaultAttachMode = Schema.Literals(["as_is", "convert_to_para"]);
export type MemoryVaultAttachMode = typeof MemoryVaultAttachMode.Type;

export const MemoryVaultScopeKind = Schema.Literals(["server", "project", "thread"]);
export type MemoryVaultScopeKind = typeof MemoryVaultScopeKind.Type;

export const MemoryVaultAccessMode = Schema.Literals(["off", "read", "read_write"]);
export type MemoryVaultAccessMode = typeof MemoryVaultAccessMode.Type;

export const MemoryVaultBindingMode = Schema.Literals(["inherit", "off", "read", "read_write"]);
export type MemoryVaultBindingMode = typeof MemoryVaultBindingMode.Type;

export const MemoryVaultSearchMode = Schema.Literals([
  "recall",
  "find",
  "resume",
  "relationship",
  "current",
]);
export type MemoryVaultSearchMode = typeof MemoryVaultSearchMode.Type;

export const MemoryVaultProvenance = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("thread_override") }),
  Schema.Struct({
    kind: Schema.Literal("inherited_from_parent"),
    parentThreadId: Schema.optionalKey(ThreadId),
    parentTitle: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("inherited_from_project"),
    projectId: Schema.optionalKey(ProjectId),
  }),
  Schema.Struct({ kind: Schema.Literal("inherited_from_server") }),
  Schema.Struct({ kind: Schema.Literal("default_off") }),
  Schema.Struct({ kind: Schema.Literal("walk_truncated") }),
]);
export type MemoryVaultProvenance = typeof MemoryVaultProvenance.Type;

export const MemoryVaultDoctorIssue = Schema.Struct({
  check: Schema.String,
  file: Schema.String,
  message: Schema.String,
});
export type MemoryVaultDoctorIssue = typeof MemoryVaultDoctorIssue.Type;

export const MemoryVaultDoctorReport = Schema.Struct({
  ok: Schema.Boolean,
  ranAt: Schema.String,
  errors: Schema.Array(MemoryVaultDoctorIssue),
  warnings: Schema.Array(MemoryVaultDoctorIssue),
});
export type MemoryVaultDoctorReport = typeof MemoryVaultDoctorReport.Type;

export const MemoryVaultGitStatus = Schema.Struct({
  available: Schema.Boolean,
  uncommittedCount: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  branch: Schema.NullOr(Schema.String),
});
export type MemoryVaultGitStatus = typeof MemoryVaultGitStatus.Type;

/** Owner-visible registry record for one Memory Vault on this server. */
export const MemoryVaultRecord = Schema.Struct({
  vaultId: MemoryVaultId,
  slug: MemoryVaultSlug,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  rootPath: TrimmedNonEmptyString,
  preset: MemoryVaultPreset,
  setupThreadId: Schema.NullOr(ThreadId),
  createdByPersonId: Schema.String,
  lastDoctor: Schema.NullOr(MemoryVaultDoctorReport),
  lastDoctorAt: Schema.NullOr(Schema.String),
  missingOnDisk: Schema.Boolean,
  gitStatus: MemoryVaultGitStatus,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type MemoryVaultRecord = typeof MemoryVaultRecord.Type;

export const MemoryVaultBindingRecord = Schema.Struct({
  vaultId: MemoryVaultId,
  scopeKind: MemoryVaultScopeKind,
  scopeId: Schema.String,
  accessMode: MemoryVaultAccessMode,
  updatedByPersonId: Schema.String,
  updatedAt: Schema.String,
});
export type MemoryVaultBindingRecord = typeof MemoryVaultBindingRecord.Type;

/**
 * Effective vault entry resolved for one thread. Collaborator reads omit `off` vaults,
 * host `rootPath`, and unreachable ancestor details.
 */
export const MemoryVaultEffectiveEntry = Schema.Struct({
  vaultId: MemoryVaultId,
  slug: MemoryVaultSlug,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  preset: MemoryVaultPreset,
  effectiveAccess: MemoryVaultAccessMode,
  rawAccess: MemoryVaultAccessMode,
  clampedBySandbox: Schema.Boolean,
  explicitThreadMode: Schema.NullOr(MemoryVaultAccessMode),
  provenance: MemoryVaultProvenance,
  missingOnDisk: Schema.Boolean,
  setupInProgress: Schema.Boolean,
  setupThreadId: Schema.NullOr(ThreadId),
  lastDoctor: Schema.NullOr(MemoryVaultDoctorReport),
  lastDoctorAt: Schema.NullOr(Schema.String),
  gitStatus: MemoryVaultGitStatus,
  /** Present for Owners only; omitted for Collaborators. */
  rootPath: Schema.optionalKey(Schema.String),
});
export type MemoryVaultEffectiveEntry = typeof MemoryVaultEffectiveEntry.Type;

export const MemoryVaultReachPerson = Schema.Struct({
  personId: Schema.String,
  displayName: Schema.NullOr(Schema.String),
  level: Schema.Literals(["viewer", "collaborator", "owner"]),
  via: Schema.Literals(["scope", "descendant"]),
});
export type MemoryVaultReachPerson = typeof MemoryVaultReachPerson.Type;

export const MemoryVaultGrantReachPreview = Schema.Struct({
  affectedPeople: Schema.Array(MemoryVaultReachPerson),
  descendantCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type MemoryVaultGrantReachPreview = typeof MemoryVaultGrantReachPreview.Type;

export const J5_MEMORY_VAULT_WS_METHODS = {
  listVaults: "j5.vaults.list",
  readThreadVaults: "j5.vaults.readThread",
  createVault: "j5.vaults.create",
  attachVault: "j5.vaults.attach",
  detachVault: "j5.vaults.detach",
  updateVault: "j5.vaults.update",
  setBinding: "j5.vaults.setBinding",
  previewBindingReach: "j5.vaults.previewBindingReach",
  validateVault: "j5.vaults.validate",
  setSetupState: "j5.vaults.setSetupState",
  subscribeChanges: "j5.vaults.subscribeChanges",
} as const;

export const MemoryVaultListResponse = Schema.Struct({
  vaults: Schema.Array(MemoryVaultRecord),
  bindings: Schema.Array(MemoryVaultBindingRecord),
});
export type MemoryVaultListResponse = typeof MemoryVaultListResponse.Type;

export const MemoryVaultReadThreadRequest = Schema.Struct({
  threadId: ThreadId,
  /** Supplied for local drafts not yet persisted to the server so inherited defaults resolve server-side. */
  projectId: Schema.optionalKey(ProjectId),
});
export type MemoryVaultReadThreadRequest = typeof MemoryVaultReadThreadRequest.Type;

export const MemoryVaultReadThreadResponse = Schema.Struct({
  threadId: ThreadId,
  /** True when the thread is an observed provider-native Subagent that shares its parent's token. */
  followsParentSession: Schema.Boolean,
  vaults: Schema.Array(MemoryVaultEffectiveEntry),
});
export type MemoryVaultReadThreadResponse = typeof MemoryVaultReadThreadResponse.Type;

export const MemoryVaultCreateRequest = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  starter: MemoryVaultStarterKind,
  /** Target folder path on this server; defaults to `~/J5 Vaults/<slug>` when omitted. */
  rootPath: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(4096))),
  /** Optional thread to bind as `read_write` setup thread immediately upon creation. */
  setupThreadId: Schema.optionalKey(ThreadId),
});
export type MemoryVaultCreateRequest = typeof MemoryVaultCreateRequest.Type;

export const MemoryVaultAttachRequest = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  rootPath: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
  preset: MemoryVaultPreset,
  /** `as_is` attaches without modifying files; `convert_to_para` scaffolds missing PARA folders/templates non-destructively for an agent-led migration interview. */
  mode: Schema.optionalKey(MemoryVaultAttachMode),
  /** Optional setup/migration thread to bind `read_write` immediately on import. */
  setupThreadId: Schema.optionalKey(ThreadId),
});
export type MemoryVaultAttachRequest = typeof MemoryVaultAttachRequest.Type;

export const MemoryVaultDetachRequest = Schema.Struct({
  vaultId: MemoryVaultId,
});
export type MemoryVaultDetachRequest = typeof MemoryVaultDetachRequest.Type;

export const MemoryVaultUpdateRequest = Schema.Struct({
  vaultId: MemoryVaultId,
  name: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  preset: Schema.optionalKey(MemoryVaultPreset),
});
export type MemoryVaultUpdateRequest = typeof MemoryVaultUpdateRequest.Type;

export const MemoryVaultSetBindingRequest = Schema.Struct({
  vaultId: MemoryVaultId,
  scopeKind: MemoryVaultScopeKind,
  /** Server id (ignored/normalized for `server` scope), `ProjectId`, or `ThreadId`. */
  scopeId: Schema.String.check(Schema.isMaxLength(256)),
  mode: MemoryVaultBindingMode,
});
export type MemoryVaultSetBindingRequest = typeof MemoryVaultSetBindingRequest.Type;

export const MemoryVaultPreviewReachRequest = Schema.Struct({
  scopeKind: MemoryVaultScopeKind,
  scopeId: Schema.String.check(Schema.isMaxLength(256)),
});
export type MemoryVaultPreviewReachRequest = typeof MemoryVaultPreviewReachRequest.Type;

export const MemoryVaultValidateRequest = Schema.Struct({
  vaultId: MemoryVaultId,
});
export type MemoryVaultValidateRequest = typeof MemoryVaultValidateRequest.Type;

export const MemoryVaultSetSetupStateRequest = Schema.Struct({
  vaultId: MemoryVaultId,
  action: Schema.Literals(["finish", "dismiss", "assign"]),
  setupThreadId: Schema.optionalKey(ThreadId),
});
export type MemoryVaultSetSetupStateRequest = typeof MemoryVaultSetSetupStateRequest.Type;

export const MemoryVaultChangesEvent = Schema.Struct({
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type MemoryVaultChangesEvent = typeof MemoryVaultChangesEvent.Type;

const memoryVaultRpcError = Schema.Union([J5ActionError, EnvironmentAuthorizationError]);

export const J5MemoryVaultRpcGroup = RpcGroup.make(
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.listVaults, {
    payload: Schema.Struct({}),
    success: MemoryVaultListResponse,
    error: memoryVaultRpcError,
  }),
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.readThreadVaults, {
    payload: MemoryVaultReadThreadRequest,
    success: MemoryVaultReadThreadResponse,
    error: memoryVaultRpcError,
  }),
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.createVault, {
    payload: MemoryVaultCreateRequest,
    success: Schema.Struct({ vault: MemoryVaultRecord }),
    error: memoryVaultRpcError,
  }),
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.attachVault, {
    payload: MemoryVaultAttachRequest,
    success: Schema.Struct({ vault: MemoryVaultRecord }),
    error: memoryVaultRpcError,
  }),
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.detachVault, {
    payload: MemoryVaultDetachRequest,
    success: Schema.Struct({ detached: Schema.Literal(true) }),
    error: memoryVaultRpcError,
  }),
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.updateVault, {
    payload: MemoryVaultUpdateRequest,
    success: Schema.Struct({ vault: MemoryVaultRecord }),
    error: memoryVaultRpcError,
  }),
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.setBinding, {
    payload: MemoryVaultSetBindingRequest,
    success: Schema.Struct({
      binding: Schema.NullOr(MemoryVaultBindingRecord),
    }),
    error: memoryVaultRpcError,
  }),
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.previewBindingReach, {
    payload: MemoryVaultPreviewReachRequest,
    success: MemoryVaultGrantReachPreview,
    error: memoryVaultRpcError,
  }),
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.validateVault, {
    payload: MemoryVaultValidateRequest,
    success: Schema.Struct({ report: MemoryVaultDoctorReport }),
    error: memoryVaultRpcError,
  }),
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.setSetupState, {
    payload: MemoryVaultSetSetupStateRequest,
    success: Schema.Struct({ vault: MemoryVaultRecord }),
    error: memoryVaultRpcError,
  }),
  Rpc.make(J5_MEMORY_VAULT_WS_METHODS.subscribeChanges, {
    payload: Schema.Struct({}),
    success: MemoryVaultChangesEvent,
    error: EnvironmentAuthorizationError,
    stream: true,
  }),
);

export const MemoryVaultMcpFailureCode = Schema.Literals([
  "vault_not_found",
  "access_denied",
  "read_only",
  "immutable_note",
  "stale_digest",
  "already_exists",
  "destination_exists",
  "not_found",
  "invalid_path",
  "binary_file",
  "too_large",
  "vault_missing",
  "invalid_request",
  "operation_failed",
]);
export type MemoryVaultMcpFailureCode = typeof MemoryVaultMcpFailureCode.Type;

export class MemoryVaultMcpFailure extends Schema.TaggedError<MemoryVaultMcpFailure>()(
  "MemoryVaultMcpFailure",
  {
    code: MemoryVaultMcpFailureCode,
    message: Schema.String,
  },
) {}

export const MemoryVaultMcpListInput = Schema.Struct({
  vaultId: Schema.optional(
    MemoryVaultId.annotate({
      description:
        "Omit to list active Memory Vaults for this thread. Pass a vaultId to list files inside that vault.",
    }),
  ),
  prefix: Schema.optional(
    Schema.String.check(Schema.isMaxLength(1024)).annotate({
      description: "Optional vault-relative directory prefix when listing files.",
    }),
  ),
  glob: Schema.optional(
    Schema.String.check(Schema.isMaxLength(256)).annotate({
      description:
        "Optional simple glob filter (e.g. '*.md' or '01_Projects/**') when listing files.",
    }),
  ),
});
export type MemoryVaultMcpListInput = typeof MemoryVaultMcpListInput.Type;

export const MemoryVaultMcpActiveVault = Schema.Struct({
  vaultId: MemoryVaultId,
  slug: MemoryVaultSlug,
  name: Schema.String,
  description: Schema.String,
  access: Schema.Literals(["read", "read_write"]),
  preset: MemoryVaultPreset,
  entryFile: Schema.String,
  setupInProgress: Schema.Boolean,
  missingOnDisk: Schema.Boolean,
  healthSummary: Schema.NullOr(
    Schema.Struct({
      ok: Schema.Boolean,
      errorCount: Schema.Int,
      warningCount: Schema.Int,
      ranAt: Schema.String,
    }),
  ),
  /** Included only on local non-sandboxed `read_write` sessions. */
  rootPath: Schema.optionalKey(Schema.String),
});
export type MemoryVaultMcpActiveVault = typeof MemoryVaultMcpActiveVault.Type;

export const MemoryVaultMcpFileEntry = Schema.Struct({
  path: Schema.String,
  byteLength: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  modifiedAt: Schema.NullOr(Schema.String),
});
export type MemoryVaultMcpFileEntry = typeof MemoryVaultMcpFileEntry.Type;

export const MemoryVaultMcpListResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("vaults"),
    vaults: Schema.Array(MemoryVaultMcpActiveVault),
  }),
  Schema.Struct({
    kind: Schema.Literal("files"),
    vaultId: MemoryVaultId,
    files: Schema.Array(MemoryVaultMcpFileEntry),
    truncated: Schema.Boolean,
    warning: Schema.optionalKey(Schema.String),
  }),
]);
export type MemoryVaultMcpListResult = typeof MemoryVaultMcpListResult.Type;

export const MemoryVaultMcpSearchInput = Schema.Struct({
  query: TrimmedNonEmptyString.check(Schema.isMaxLength(1000)).annotate({
    description: "Search terms, phrases, ticket keys, PR numbers, or commit SHAs.",
  }),
  vaultId: Schema.optional(
    MemoryVaultId.annotate({
      description: "Optional vaultId to narrow search. Omit to search across all active vaults.",
    }),
  ),
  mode: Schema.optional(
    MemoryVaultSearchMode.annotate({
      description:
        "Intent mode for ranking (default 'find'): recall, find, resume, relationship, or current.",
    }),
  ),
  limit: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(50)).annotate({
      description: "Maximum results to return (1–50, default 12).",
    }),
  ),
});
export type MemoryVaultMcpSearchInput = typeof MemoryVaultMcpSearchInput.Type;

export const MemoryVaultMcpSearchHit = Schema.Struct({
  vaultId: MemoryVaultId,
  vaultName: Schema.String,
  relativePath: Schema.String,
  digest: MemoryVaultDigest,
  title: Schema.String,
  type: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  lastVerified: Schema.NullOr(Schema.String),
  modifiedAt: Schema.NullOr(Schema.String),
  score: Schema.Number,
  snippet: Schema.String,
});
export type MemoryVaultMcpSearchHit = typeof MemoryVaultMcpSearchHit.Type;

export const MemoryVaultMcpSearchResult = Schema.Struct({
  query: Schema.String,
  mode: MemoryVaultSearchMode,
  searchedAt: Schema.String,
  hits: Schema.Array(MemoryVaultMcpSearchHit),
  truncated: Schema.Boolean,
  warnings: Schema.Array(Schema.String),
});
export type MemoryVaultMcpSearchResult = typeof MemoryVaultMcpSearchResult.Type;

export const MemoryVaultMcpReadInput = Schema.Struct({
  vaultId: MemoryVaultId.annotate({ description: "Active vault id from j5_vault_list." }),
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(1024)).annotate({
    description:
      "Vault-relative file path (for example 'AGENTS.md' or '01_Projects/foo/README.md').",
  }),
  startLine: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
      description: "Optional 1-based starting line number.",
    }),
  ),
  maxLines: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(2000)).annotate({
      description: "Optional maximum number of lines to return.",
    }),
  ),
});
export type MemoryVaultMcpReadInput = typeof MemoryVaultMcpReadInput.Type;

export const MemoryVaultMcpReadResult = Schema.Struct({
  vaultId: MemoryVaultId,
  path: Schema.String,
  digest: MemoryVaultDigest,
  byteLength: Schema.Int,
  totalLines: Schema.Int,
  startLine: Schema.Int,
  endLine: Schema.Int,
  truncated: Schema.Boolean,
  content: Schema.String,
});
export type MemoryVaultMcpReadResult = typeof MemoryVaultMcpReadResult.Type;

export const MemoryVaultMcpWriteInput = Schema.Struct({
  vaultId: MemoryVaultId.annotate({
    description: "Active read_write vault id from j5_vault_list.",
  }),
  op: Schema.Literals(["write", "move", "delete"]).annotate({
    description:
      "Mutation operation: 'write' (create/update), 'move' (rename/triage), or 'delete'.",
  }),
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(1024)).annotate({
    description: "Vault-relative path of the target (or source for 'move').",
  }),
  content: Schema.optional(
    Schema.String.annotate({
      description: "Full UTF-8 file contents when op is 'write'.",
    }),
  ),
  destination: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(1024)).annotate({
      description: "Vault-relative destination path when op is 'move'. Must not already exist.",
    }),
  ),
  expectedDigest: Schema.NullOr(MemoryVaultDigest).annotate({
    description:
      "Compare-and-swap SHA-256 digest from j5_vault_read/search. Pass null only for create-only writes when the file must not exist yet.",
  }),
});
export type MemoryVaultMcpWriteInput = typeof MemoryVaultMcpWriteInput.Type;

export const MemoryVaultMcpWriteResult = Schema.Struct({
  vaultId: MemoryVaultId,
  op: Schema.Literals(["write", "move", "delete"]),
  path: Schema.String,
  destination: Schema.optionalKey(Schema.String),
  digest: Schema.NullOr(MemoryVaultDigest),
});
export type MemoryVaultMcpWriteResult = typeof MemoryVaultMcpWriteResult.Type;

export const MemoryVaultMcpValidateInput = Schema.Struct({
  vaultId: MemoryVaultId.annotate({ description: "Active vault id from j5_vault_list." }),
});
export type MemoryVaultMcpValidateInput = typeof MemoryVaultMcpValidateInput.Type;

export const MemoryVaultMcpValidateResult = Schema.Struct({
  vaultId: MemoryVaultId,
  preset: MemoryVaultPreset,
  report: MemoryVaultDoctorReport,
});
export type MemoryVaultMcpValidateResult = typeof MemoryVaultMcpValidateResult.Type;
