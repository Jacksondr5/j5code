// @effect-diagnostics nodeBuiltinImport:off - random UUIDs and OS homedir for vault defaults.
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";

import {
  MemoryVaultDoctorReport,
  suggestMemoryVaultSlug,
  type MemoryVaultAccessMode,
  type MemoryVaultAttachRequest,
  type MemoryVaultBindingRecord,
  type MemoryVaultCreateRequest,
  type MemoryVaultEffectiveEntry,
  type MemoryVaultGitStatus,
  type MemoryVaultGrantReachPreview,
  type MemoryVaultListResponse,
  type MemoryVaultMcpListInput,
  type MemoryVaultMcpListResult,
  type MemoryVaultMcpReadInput,
  type MemoryVaultMcpReadResult,
  type MemoryVaultMcpSearchInput,
  type MemoryVaultMcpSearchResult,
  type MemoryVaultMcpValidateInput,
  type MemoryVaultMcpValidateResult,
  type MemoryVaultMcpWriteInput,
  type MemoryVaultMcpWriteResult,
  type MemoryVaultPreset,
  type MemoryVaultProvenance,
  type MemoryVaultReadThreadResponse,
  type MemoryVaultRecord,
  type MemoryVaultScopeKind,
  type MemoryVaultSetBindingRequest,
  type MemoryVaultSetSetupStateRequest,
  type MemoryVaultUpdateRequest,
  type MemoryVaultChangesEvent,
  MemoryVaultMcpFailure,
} from "@t3tools/contracts/j5";
import type { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../config.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import type { ParticipantId } from "../a2a/contracts.ts";
import { isPathWithin } from "../persistence/pathJail.ts";
import { PersonAccess } from "../sharing/PersonAccess.ts";
import { listDescendantThreads, resolveThreadAncestry } from "../sharing/threadAncestry.ts";
import { validateVaultDirectory, type VaultGitLinesRunner } from "./vaultDoctor.ts";
import {
  assertSafeVaultPath,
  clearVaultCacheForVault,
  createVaultSearchCache,
  listVaultFiles,
  mutateVaultFile,
  readVaultFile,
} from "./vaultFs.ts";
import {
  resolveThreadVaultPolicyFromRow,
  type ThreadVaultPolicySnapshot,
} from "./vaultRuntimePolicy.ts";
import { searchVaults } from "./vaultSearch.ts";
import {
  buildMemoryVaultConversionBootstrapMd,
  buildMemoryVaultStarterFiles,
} from "./vaultStarter.ts";

export class MemoryVaultServiceError extends Schema.TaggedError<MemoryVaultServiceError>()(
  "MemoryVaultServiceError",
  {
    code: Schema.Literals([
      "not_found",
      "invalid_path",
      "protected_path",
      "overlapping_root",
      "invalid_request",
      "storage",
    ]),
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

const encodeDoctorReportJson = Schema.encodeSync(Schema.fromJsonString(MemoryVaultDoctorReport));

interface VaultRow {
  readonly vault_id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly root_path: string;
  readonly preset: MemoryVaultPreset;
  readonly setup_thread_id: string | null;
  readonly created_by_person_id: string;
  readonly last_doctor_json: string | null;
  readonly last_doctor_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface BindingRow {
  readonly vault_id: string;
  readonly scope_kind: MemoryVaultScopeKind;
  readonly scope_id: string;
  readonly access_mode: MemoryVaultAccessMode;
  readonly updated_by_person_id: string;
  readonly updated_at: string;
}

interface ThreadProjectionRow {
  readonly thread_id: string;
  readonly project_id: string | null;
  readonly payload_json: string | null;
}

export interface PureResolvedVaultEntry {
  readonly row: VaultRow;
  readonly effectiveAccess: MemoryVaultAccessMode;
  readonly rawAccess: MemoryVaultAccessMode;
  readonly clampedBySandbox: boolean;
  readonly explicitThreadMode: MemoryVaultAccessMode | null;
  readonly provenance: MemoryVaultProvenance;
}

export interface PureResolvedThreadVaults {
  readonly threadId: ThreadId;
  readonly isPersistedThread: boolean;
  readonly rootProjectId: ProjectId | null;
  readonly followsParentSession: boolean;
  readonly readOnlySandbox: boolean;
  readonly allowLocalRootPath: boolean;
  readonly entries: ReadonlyArray<PureResolvedVaultEntry>;
}

const UNAVAILABLE_GIT_STATUS: MemoryVaultGitStatus = {
  available: false,
  uncommittedCount: null,
  branch: null,
};

const serviceError = (
  code: MemoryVaultServiceError["code"],
  message: string,
  cause?: unknown,
): MemoryVaultServiceError => new MemoryVaultServiceError({ code, message, cause });

const mcpFail = (code: MemoryVaultMcpFailure["code"], message: string): MemoryVaultMcpFailure =>
  new MemoryVaultMcpFailure({ code, message });

function parseStoredDoctor(json: string | null): MemoryVaultDoctorReport | null {
  if (json === null) return null;
  try {
    const parsed = JSON.parse(json) as MemoryVaultDoctorReport;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof parsed.ok === "boolean" &&
      typeof parsed.ranAt === "string" &&
      Array.isArray(parsed.errors) &&
      Array.isArray(parsed.warnings)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function bindingFromRow(row: BindingRow): MemoryVaultBindingRecord {
  return {
    vaultId: row.vault_id,
    scopeKind: row.scope_kind,
    scopeId: row.scope_id,
    accessMode: row.access_mode,
    updatedByPersonId: row.updated_by_person_id,
    updatedAt: row.updated_at,
  };
}

function expandHomePath(path: Path.Path, rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return NodeOS.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(NodeOS.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function clampForSandbox(
  mode: MemoryVaultAccessMode,
  readOnlySandbox: boolean,
): { readonly effective: MemoryVaultAccessMode; readonly clamped: boolean } {
  if (readOnlySandbox && mode === "read_write") {
    return { effective: "read", clamped: true };
  }
  return { effective: mode, clamped: false };
}

/**
 * Pure SQLite single-source-of-truth resolver shared across MCP handlers, WebSocket RPCs,
 * and `VaultTurnContext`. Executes zero disk I/O and zero Git subprocesses, applies each
 * ancestor's sandbox clamp top-down so children never escalate past a clamped parent, and
 * resolves draft threads cleanly when `draftProjectId` is supplied.
 */
export const resolveEffectiveVaultsPure = Effect.fn("j5.vaults.resolveEffectiveVaultsPure")(
  function* (
    sql: SqlClient.SqlClient,
    input: {
      readonly threadId: ThreadId;
      readonly draftProjectId?: ProjectId | null | undefined;
      readonly ignoreThreadBindingsIfDraft?: boolean | undefined;
    },
  ): Effect.fn.Return<PureResolvedThreadVaults, SqlError> {
    const ancestry = yield* resolveThreadAncestry(sql, input.threadId);
    const chain = ancestry.chain.length > 0 ? ancestry.chain : [input.threadId];

    const projectionRows = yield* sql<ThreadProjectionRow>`
      SELECT thread_id, project_id, payload_json
      FROM orchestration_v2_projection_threads
      WHERE ${sql.in("thread_id", chain)}
    `;
    const rowByThread = new Map<string, ThreadProjectionRow>();
    for (const row of projectionRows) {
      rowByThread.set(row.thread_id, row);
    }

    const policyByThread = new Map<string, ThreadVaultPolicySnapshot>();
    for (const tid of chain) {
      const row = rowByThread.get(tid);
      policyByThread.set(
        tid,
        resolveThreadVaultPolicyFromRow({
          projectId: row?.project_id ?? null,
          payloadJson: row?.payload_json ?? null,
        }),
      );
    }

    const isPersistedThread = rowByThread.has(input.threadId);
    const ignoreDraftThreadBindings =
      !isPersistedThread && input.ignoreThreadBindingsIfDraft === true;
    const selfPolicy = policyByThread.get(input.threadId)!;
    const rootThreadId = chain[chain.length - 1]!;
    const rootPolicy = policyByThread.get(rootThreadId)!;
    const rootProjectId = rootPolicy.projectId ?? input.draftProjectId ?? null;

    const [vaultRows, bindingRows] = yield* Effect.all([
      sql<VaultRow>`SELECT * FROM j5_memory_vault ORDER BY name COLLATE NOCASE ASC`,
      sql<BindingRow>`SELECT * FROM j5_memory_vault_binding`,
    ]);

    const byVault = new Map<string, Array<BindingRow>>();
    for (const row of bindingRows) {
      const list = byVault.get(row.vault_id) ?? [];
      list.push(row);
      byVault.set(row.vault_id, list);
    }

    const entries: Array<PureResolvedVaultEntry> = [];
    for (const vault of vaultRows) {
      const vaultBindings = byVault.get(vault.vault_id) ?? [];
      const threadBindingMap = new Map<string, MemoryVaultAccessMode>();
      let projectMode: MemoryVaultAccessMode | undefined;
      let serverMode: MemoryVaultAccessMode | undefined;

      for (const b of vaultBindings) {
        if (b.scope_kind === "thread") {
          if (!ignoreDraftThreadBindings) {
            threadBindingMap.set(b.scope_id, b.access_mode);
          }
        } else if (
          b.scope_kind === "project" &&
          rootProjectId !== null &&
          b.scope_id === rootProjectId
        ) {
          projectMode = b.access_mode;
        } else if (b.scope_kind === "server") {
          serverMode = b.access_mode;
        }
      }

      if (ancestry.truncated) {
        entries.push({
          row: vault,
          effectiveAccess: "off",
          rawAccess: "off",
          clampedBySandbox: false,
          explicitThreadMode: null,
          provenance: { kind: "walk_truncated" },
        });
        continue;
      }

      // Walk top-down from root to self so every ancestor's sandbox clamp limits what descendants inherit.
      let currentEffective: MemoryVaultAccessMode = "off";
      let currentRaw: MemoryVaultAccessMode = "off";
      let currentClamped = false;
      let currentProvenance: MemoryVaultProvenance = { kind: "default_off" };

      for (let i = chain.length - 1; i >= 0; i -= 1) {
        const tid = chain[i]!;
        const policy = policyByThread.get(tid)!;
        const isRoot = i === chain.length - 1;
        const isSelf = i === 0;
        const explicitMode = threadBindingMap.get(tid);

        if (isRoot) {
          if (explicitMode !== undefined) {
            currentRaw = explicitMode;
            currentProvenance = isSelf
              ? { kind: "thread_override" }
              : { kind: "inherited_from_parent", parentThreadId: tid, parentTitle: policy.title };
          } else if (projectMode !== undefined && rootProjectId !== null) {
            currentRaw = projectMode;
            currentProvenance = { kind: "inherited_from_project", projectId: rootProjectId };
          } else if (serverMode !== undefined) {
            currentRaw = serverMode;
            currentProvenance = { kind: "inherited_from_server" };
          } else {
            currentRaw = "off";
            currentProvenance = { kind: "default_off" };
          }
          const clamped = clampForSandbox(currentRaw, policy.readOnlySandbox);
          currentEffective = clamped.effective;
          currentClamped = clamped.clamped;
        } else {
          const parentId = chain[i + 1]!;
          const parentTitle = policyByThread.get(parentId)?.title ?? null;

          if (policy.followsParentSession || explicitMode === undefined) {
            currentRaw = currentEffective;
            if (currentProvenance.kind !== "default_off") {
              currentProvenance = {
                kind: "inherited_from_parent",
                parentThreadId: parentId,
                parentTitle,
              };
            }
            const clamped = clampForSandbox(currentRaw, policy.readOnlySandbox);
            currentEffective = clamped.effective;
            currentClamped = clamped.clamped || currentClamped;
          } else {
            currentRaw = explicitMode;
            currentProvenance = isSelf
              ? { kind: "thread_override" }
              : { kind: "inherited_from_parent", parentThreadId: tid, parentTitle: policy.title };
            const clamped = clampForSandbox(currentRaw, policy.readOnlySandbox);
            currentEffective = clamped.effective;
            currentClamped = clamped.clamped;
          }
        }
      }

      entries.push({
        row: vault,
        effectiveAccess: currentEffective,
        rawAccess: currentRaw,
        clampedBySandbox: currentClamped,
        explicitThreadMode: selfPolicy.followsParentSession
          ? null
          : (threadBindingMap.get(input.threadId) ?? null),
        provenance: currentProvenance,
      });
    }

    return {
      threadId: input.threadId,
      isPersistedThread,
      rootProjectId,
      followsParentSession: selfPolicy.followsParentSession,
      readOnlySandbox: selfPolicy.readOnlySandbox,
      allowLocalRootPath: selfPolicy.allowLocalRootPath,
      entries,
    };
  },
);

function parsePorcelainWithBranch(stdout: string): MemoryVaultGitStatus {
  const rawLines = stdout.split(/\r?\n/);
  let branch: string | null = null;
  let uncommittedCount = 0;
  for (const line of rawLines) {
    if (line.length === 0) continue;
    if (line.startsWith("## ")) {
      const header = line.slice(3).trim();
      const withoutAhead = header.split("...")[0]!.trim();
      const cleaned = withoutAhead.replace(/^No commits yet on\s+/i, "").trim();
      if (cleaned.length > 0 && cleaned !== "HEAD (no branch)") {
        branch = cleaned;
      }
      continue;
    }
    uncommittedCount += 1;
  }
  return {
    available: true,
    uncommittedCount,
    branch,
  };
}

export class MemoryVaultService extends Context.Service<
  MemoryVaultService,
  {
    readonly changes: Stream.Stream<MemoryVaultChangesEvent>;
    readonly listAll: () => Effect.Effect<MemoryVaultListResponse, MemoryVaultServiceError>;
    readonly readForThread: (input: {
      readonly threadId: ThreadId;
      readonly draftProjectId?: ProjectId | null | undefined;
      readonly includeOffAndOwnerFields: boolean;
      readonly viewerPersonId?: ParticipantId | null | undefined;
    }) => Effect.Effect<MemoryVaultReadThreadResponse, MemoryVaultServiceError>;
    readonly create: (
      input: MemoryVaultCreateRequest,
      actorPersonId: string,
    ) => Effect.Effect<MemoryVaultRecord, MemoryVaultServiceError>;
    readonly attach: (
      input: MemoryVaultAttachRequest,
      actorPersonId: string,
    ) => Effect.Effect<MemoryVaultRecord, MemoryVaultServiceError>;
    readonly detach: (vaultId: string) => Effect.Effect<void, MemoryVaultServiceError>;
    readonly update: (
      input: MemoryVaultUpdateRequest,
    ) => Effect.Effect<MemoryVaultRecord, MemoryVaultServiceError>;
    readonly setBinding: (
      input: MemoryVaultSetBindingRequest,
      actorPersonId: string,
    ) => Effect.Effect<MemoryVaultBindingRecord | null, MemoryVaultServiceError>;
    readonly previewBindingReach: (input: {
      readonly scopeKind: MemoryVaultScopeKind;
      readonly scopeId: string;
    }) => Effect.Effect<MemoryVaultGrantReachPreview, MemoryVaultServiceError>;
    readonly validateVault: (
      vaultId: string,
    ) => Effect.Effect<MemoryVaultDoctorReport, MemoryVaultServiceError>;
    readonly setSetupState: (
      input: MemoryVaultSetSetupStateRequest,
      actorPersonId: string,
    ) => Effect.Effect<MemoryVaultRecord, MemoryVaultServiceError>;

    readonly mcpList: (
      threadId: ThreadId,
      input: MemoryVaultMcpListInput,
    ) => Effect.Effect<MemoryVaultMcpListResult, MemoryVaultMcpFailure>;
    readonly mcpSearch: (
      threadId: ThreadId,
      input: MemoryVaultMcpSearchInput,
    ) => Effect.Effect<MemoryVaultMcpSearchResult, MemoryVaultMcpFailure>;
    readonly mcpRead: (
      threadId: ThreadId,
      input: MemoryVaultMcpReadInput,
    ) => Effect.Effect<MemoryVaultMcpReadResult, MemoryVaultMcpFailure>;
    readonly mcpWrite: (
      threadId: ThreadId,
      input: MemoryVaultMcpWriteInput,
    ) => Effect.Effect<MemoryVaultMcpWriteResult, MemoryVaultMcpFailure>;
    readonly mcpValidate: (
      threadId: ThreadId,
      input: MemoryVaultMcpValidateInput,
    ) => Effect.Effect<MemoryVaultMcpValidateResult, MemoryVaultMcpFailure>;
  }
>()("t3/j5/vaults/MemoryVaultService") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const personAccess = yield* Effect.serviceOption(PersonAccess);
  const gitDriver = yield* Effect.serviceOption(GitVcsDriver.GitVcsDriver);

  const searchCache = createVaultSearchCache();
  const vaultWriteLocks = new Map<string, Semaphore.Semaphore>();
  const registryWriteLock = Semaphore.makeUnsafe(1);
  const revisionRef = yield* Ref.make(0);
  const changesPubSub = yield* PubSub.unbounded<MemoryVaultChangesEvent>();

  const bumpRevision = Ref.updateAndGet(revisionRef, (n) => n + 1).pipe(
    Effect.flatMap((revision) => PubSub.publish(changesPubSub, { revision })),
    Effect.asVoid,
  );

  const withVaultWriteLock = <A, E, R>(
    vaultId: string,
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> => {
    let lock = vaultWriteLocks.get(vaultId);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      vaultWriteLocks.set(vaultId, lock);
    }
    return lock.withPermits(1)(effect);
  };

  const nowIso = (): Effect.Effect<string> =>
    Clock.currentTimeMillis.pipe(Effect.map((ms) => DateTime.formatIso(DateTime.makeUnsafe(ms))));

  // Disable repository-configured fsmonitor and hooks before inspecting attached vault folders.
  const SAFE_GIT_FLAGS = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"] as const;
  // Reject any section or key in `.git/config` that can load external config or execute commands.
  const UNSAFE_GIT_CONFIG_RE =
    /\[\s*(?:include|includeif|filter|diff|credential|extensions)\b|(?:^|\]|\s)(?:clean|smudge|process|textconv|fsmonitor|sshcommand|external|hookspath|worktreeconfig)\s*=/im;

  /**
   * Fail closed unless `cwd` has its own local `.git` directory (never discovering a parent repo,
   * commondir, or worktreeConfig) whose `.git/config` contains no includes, filters, or commands.
   */
  const hasUnsafeLocalGitConfig = Effect.fn("j5.vaults.hasUnsafeLocalGitConfig")(
    function* (cwd: string) {
      const dotGitPath = path.join(cwd, ".git");
      const dotGitReal = yield* Effect.result(fileSystem.realPath(dotGitPath));
      if (Result.isFailure(dotGitReal) || dotGitReal.success !== dotGitPath) return true;
      const dotGitStat = yield* Effect.result(fileSystem.stat(dotGitPath));
      if (Result.isFailure(dotGitStat) || dotGitStat.success.type !== "Directory") return true;
      const [hasCommonDir, hasWorktreeConfig] = yield* Effect.all([
        fileSystem.exists(path.join(dotGitPath, "commondir")),
        fileSystem.exists(path.join(dotGitPath, "config.worktree")),
      ]);
      if (hasCommonDir || hasWorktreeConfig) return true;
      const cfgPath = path.join(dotGitPath, "config");
      const cfgReal = yield* Effect.result(fileSystem.realPath(cfgPath));
      if (Result.isFailure(cfgReal) || cfgReal.success !== cfgPath) return true;
      const cfgResult = yield* Effect.result(fileSystem.readFileString(cfgPath));
      if (Result.isFailure(cfgResult)) return true;
      return UNSAFE_GIT_CONFIG_RE.test(cfgResult.success);
    },
    Effect.orElseSucceed(() => true),
  );

  const safeGitArgsFor = (cwd: string, args: ReadonlyArray<string>): ReadonlyArray<string> => [
    `--git-dir=${path.join(cwd, ".git")}`,
    `--work-tree=${cwd}`,
    ...SAFE_GIT_FLAGS,
    ...args,
  ];

  const runGitLines: VaultGitLinesRunner = (cwd, args) => {
    if (Option.isNone(gitDriver)) return Effect.succeed(null);
    return hasUnsafeLocalGitConfig(cwd).pipe(
      Effect.flatMap((unsafe) =>
        unsafe
          ? Effect.succeed(null)
          : gitDriver.value
              .execute({
                operation: "j5-vault-git",
                cwd,
                args: safeGitArgsFor(cwd, args),
                allowNonZeroExit: true,
                timeoutMs: 5_000,
              })
              .pipe(
                Effect.map((res) =>
                  res.exitCode === 0
                    ? res.stdout
                        .split(/\r?\n/)
                        .map((line) => line.trim())
                        .filter(Boolean)
                    : null,
                ),
                Effect.orElseSucceed(() => null),
              ),
      ),
    );
  };

  const readGitStatus = (cwd: string): Effect.Effect<MemoryVaultGitStatus> => {
    if (Option.isNone(gitDriver)) return Effect.succeed(UNAVAILABLE_GIT_STATUS);
    return hasUnsafeLocalGitConfig(cwd).pipe(
      Effect.flatMap((unsafe) =>
        unsafe
          ? Effect.succeed(UNAVAILABLE_GIT_STATUS)
          : gitDriver.value
              .execute({
                operation: "j5-vault-git-status",
                cwd,
                args: safeGitArgsFor(cwd, [
                  "status",
                  "--porcelain=v1",
                  "-b",
                  "--ignore-submodules=all",
                ]),
                allowNonZeroExit: true,
                timeoutMs: 5_000,
              })
              .pipe(
                Effect.map((res) =>
                  res.exitCode === 0
                    ? parsePorcelainWithBranch(res.stdout)
                    : UNAVAILABLE_GIT_STATUS,
                ),
                Effect.orElseSucceed(() => UNAVAILABLE_GIT_STATUS),
              ),
      ),
    );
  };

  const protectedRoots = (): ReadonlyArray<string> => {
    const home = NodeOS.homedir();
    const candidates = [
      path.parse(home).root,
      config.baseDir,
      config.stateDir,
      path.join(home, ".j5code"),
      path.join(home, ".t3"),
      path.join(home, ".ssh"),
      path.join(home, ".gnupg"),
      path.join(home, ".aws"),
    ];
    return Array.from(new Set(candidates.map((p) => path.resolve(p))));
  };

  const canonicalizeExistingPrefix = Effect.fn("j5.vaults.canonicalizeExistingPrefix")(function* (
    targetPath: string,
  ): Effect.fn.Return<string, MemoryVaultServiceError> {
    const resolved = path.resolve(targetPath);
    const exists = yield* fileSystem.exists(resolved).pipe(Effect.orElseSucceed(() => false));
    if (exists) {
      return yield* fileSystem
        .realPath(resolved)
        .pipe(
          Effect.mapError((cause) =>
            serviceError("invalid_path", `Could not resolve path: ${resolved}`, cause),
          ),
        );
    }
    const pending: Array<string> = [];
    let cursor = resolved;
    while (true) {
      const parent = path.dirname(cursor);
      if (parent === cursor) return resolved;
      pending.unshift(path.basename(cursor));
      cursor = parent;
      const parentExists = yield* fileSystem.exists(cursor).pipe(Effect.orElseSucceed(() => false));
      if (parentExists) {
        const realParent = yield* fileSystem
          .realPath(cursor)
          .pipe(
            Effect.mapError((cause) =>
              serviceError("invalid_path", `Could not resolve parent directory: ${cursor}`, cause),
            ),
          );
        return path.join(realParent, ...pending);
      }
    }
  });

  const validateCandidateRoot = Effect.fn("j5.vaults.validateCandidateRoot")(function* (
    rawRootPath: string,
    mustExist: boolean,
  ): Effect.fn.Return<string, MemoryVaultServiceError> {
    const expanded = expandHomePath(path, rawRootPath);
    if (!path.isAbsolute(expanded)) {
      return yield* serviceError(
        "invalid_path",
        "Memory Vault folder path must be an absolute path (or start with ~/ ).",
      );
    }
    const exists = yield* fileSystem.exists(expanded).pipe(Effect.orElseSucceed(() => false));
    if (mustExist && !exists) {
      return yield* serviceError("invalid_path", `Directory does not exist: ${expanded}`);
    }
    if (exists) {
      const stat = yield* fileSystem
        .stat(expanded)
        .pipe(
          Effect.mapError((cause) =>
            serviceError("invalid_path", `Could not inspect path: ${expanded}`, cause),
          ),
        );
      if (stat.type !== "Directory") {
        return yield* serviceError("invalid_path", `Path is not a directory: ${expanded}`);
      }
    }

    const canonical = yield* canonicalizeExistingPrefix(expanded);
    const fsRoot = path.parse(canonical).root;
    if (canonical === fsRoot) {
      return yield* serviceError(
        "protected_path",
        "Cannot register the filesystem root as a Memory Vault.",
      );
    }

    const home = path.resolve(NodeOS.homedir());
    if (canonical === home) {
      return yield* serviceError(
        "protected_path",
        "Cannot register your home directory directly as a Memory Vault; choose a dedicated folder.",
      );
    }

    for (const prot of protectedRoots()) {
      if (prot === fsRoot) continue;
      const canonicalProt = yield* canonicalizeExistingPrefix(prot).pipe(
        Effect.orElseSucceed(() => prot),
      );
      if (
        isPathWithin(path, canonicalProt, canonical) ||
        isPathWithin(path, canonical, canonicalProt)
      ) {
        return yield* serviceError(
          "protected_path",
          `Cannot register a Memory Vault inside or enclosing protected directory '${canonicalProt}'.`,
        );
      }
    }

    const existingRows = yield* sql<{ readonly name: string; readonly root_path: string }>`
      SELECT name, root_path FROM j5_memory_vault
    `.pipe(
      Effect.mapError((cause) =>
        serviceError("storage", "Could not check existing vaults.", cause),
      ),
    );
    for (const row of existingRows) {
      if (
        isPathWithin(path, row.root_path, canonical) ||
        isPathWithin(path, canonical, row.root_path)
      ) {
        return yield* serviceError(
          "overlapping_root",
          `Folder overlaps with existing Memory Vault '${row.name}' (${row.root_path}).`,
        );
      }
    }

    return canonical;
  });

  const allocateUniqueSlug = Effect.fn("j5.vaults.allocateUniqueSlug")(function* (
    name: string,
  ): Effect.fn.Return<string, MemoryVaultServiceError> {
    const base = suggestMemoryVaultSlug(name) ?? "vault";
    const rows = yield* sql<{ readonly slug: string }>`SELECT slug FROM j5_memory_vault`.pipe(
      Effect.mapError((cause) => serviceError("storage", "Could not query vault slugs.", cause)),
    );
    const taken = new Set(rows.map((r) => r.slug));
    if (!taken.has(base)) return base;
    for (let suffix = 2; suffix < 10_000; suffix += 1) {
      const candidate = `${base}-${suffix}`;
      if (!taken.has(candidate)) return candidate;
    }
    return `${base.slice(0, 48)}-${NodeCrypto.randomBytes(3).toString("hex")}`;
  });

  const hydrateVaultRecord = Effect.fn("j5.vaults.hydrateVaultRecord")(function* (
    row: VaultRow,
  ): Effect.fn.Return<MemoryVaultRecord, MemoryVaultServiceError> {
    const exists = yield* fileSystem.exists(row.root_path).pipe(Effect.orElseSucceed(() => false));
    const gitStatus = exists ? yield* readGitStatus(row.root_path) : UNAVAILABLE_GIT_STATUS;
    return {
      vaultId: row.vault_id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      rootPath: row.root_path,
      preset: row.preset,
      setupThreadId: row.setup_thread_id === null ? null : (row.setup_thread_id as ThreadId),
      createdByPersonId: row.created_by_person_id,
      lastDoctor: parseStoredDoctor(row.last_doctor_json),
      lastDoctorAt: row.last_doctor_at,
      missingOnDisk: !exists,
      gitStatus,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  const persistNewVault = Effect.fn("j5.vaults.persistNewVault")(function* (input: {
    readonly vaultId: string;
    readonly slug: string;
    readonly name: string;
    readonly description: string;
    readonly rootPath: string;
    readonly preset: MemoryVaultPreset;
    readonly setupThreadId: ThreadId | null;
    readonly actorPersonId: string;
    readonly now: string;
  }): Effect.fn.Return<MemoryVaultRecord, MemoryVaultServiceError> {
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`
            INSERT INTO j5_memory_vault (
              vault_id, slug, name, description, root_path, preset,
              setup_thread_id, created_by_person_id, last_doctor_json, last_doctor_at,
              created_at, updated_at
            ) VALUES (
              ${input.vaultId}, ${input.slug}, ${input.name}, ${input.description}, ${input.rootPath}, ${input.preset},
              ${input.setupThreadId}, ${input.actorPersonId}, NULL, NULL,
              ${input.now}, ${input.now}
            )
          `;
          if (input.setupThreadId !== null) {
            yield* sql`
              INSERT INTO j5_memory_vault_binding (
                vault_id, scope_kind, scope_id, access_mode, updated_by_person_id, updated_at
              ) VALUES (
                ${input.vaultId}, 'thread', ${input.setupThreadId}, 'read_write', ${input.actorPersonId}, ${input.now}
              )
              ON CONFLICT(vault_id, scope_kind, scope_id) DO UPDATE SET
                access_mode = excluded.access_mode,
                updated_by_person_id = excluded.updated_by_person_id,
                updated_at = excluded.updated_at
            `;
          }
        }),
      )
      .pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not persist Memory Vault.", cause),
        ),
      );

    yield* bumpRevision;
    const rows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
    `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not reload vault.", cause)));
    return yield* hydrateVaultRecord(rows[0]!);
  });

  const listAll: MemoryVaultService["Service"]["listAll"] = Effect.fn("j5.vaults.listAll")(
    function* () {
      const [vaultRows, bindingRows] = yield* Effect.all([
        sql<VaultRow>`SELECT * FROM j5_memory_vault ORDER BY name COLLATE NOCASE ASC`,
        sql<BindingRow>`SELECT * FROM j5_memory_vault_binding`,
      ]).pipe(
        Effect.mapError((cause) => serviceError("storage", "Could not list Memory Vaults.", cause)),
      );

      const vaults = yield* Effect.forEach(vaultRows, hydrateVaultRecord, { concurrency: 6 });
      return {
        vaults,
        bindings: bindingRows.map(bindingFromRow),
      };
    },
  );

  const redactProvenanceForCollaborator = Effect.fn("j5.vaults.redactProvenance")(function* (
    provenance: MemoryVaultProvenance,
    viewerPersonId: ParticipantId | null | undefined,
  ): Effect.fn.Return<MemoryVaultProvenance> {
    if (provenance.kind === "inherited_from_project") {
      return { kind: "inherited_from_project" };
    }
    if (provenance.kind === "inherited_from_parent") {
      let visibleParentTitle: string | null = null;
      if (
        provenance.parentThreadId !== undefined &&
        provenance.parentTitle !== null &&
        viewerPersonId !== undefined &&
        viewerPersonId !== null &&
        Option.isSome(personAccess)
      ) {
        const level = yield* personAccess.value
          .threadLevel(viewerPersonId, provenance.parentThreadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (level !== null) {
          visibleParentTitle = provenance.parentTitle;
        }
      }
      return {
        kind: "inherited_from_parent",
        parentTitle: visibleParentTitle,
      };
    }
    return provenance;
  });

  const readForThread: MemoryVaultService["Service"]["readForThread"] = Effect.fn(
    "j5.vaults.readForThread",
  )(function* (input) {
    const resolved = yield* resolveEffectiveVaultsPure(sql, {
      threadId: input.threadId,
      draftProjectId: input.draftProjectId,
      ignoreThreadBindingsIfDraft: !input.includeOffAndOwnerFields,
    }).pipe(
      Effect.mapError((cause) =>
        serviceError("storage", "Could not resolve Memory Vault access.", cause),
      ),
    );
    if (
      resolved.isPersistedThread &&
      input.draftProjectId !== undefined &&
      input.draftProjectId !== null &&
      resolved.rootProjectId !== input.draftProjectId
    ) {
      return yield* serviceError(
        "invalid_request",
        "draftProjectId does not match the persisted thread's project.",
      );
    }

    // Filter out off vaults for Collaborators BEFORE touching disk or Git.
    const visible = input.includeOffAndOwnerFields
      ? resolved.entries
      : resolved.entries.filter((entry) => entry.effectiveAccess !== "off");

    const vaults = yield* Effect.forEach(
      visible,
      (entry) =>
        Effect.gen(function* () {
          const exists = yield* fileSystem
            .exists(entry.row.root_path)
            .pipe(Effect.orElseSucceed(() => false));
          const gitStatus = exists
            ? yield* readGitStatus(entry.row.root_path)
            : UNAVAILABLE_GIT_STATUS;
          const lastDoctor = parseStoredDoctor(entry.row.last_doctor_json);

          if (input.includeOffAndOwnerFields) {
            return {
              vaultId: entry.row.vault_id,
              slug: entry.row.slug,
              name: entry.row.name,
              description: entry.row.description,
              preset: entry.row.preset,
              effectiveAccess: entry.effectiveAccess,
              rawAccess: entry.rawAccess,
              clampedBySandbox: entry.clampedBySandbox,
              explicitThreadMode: entry.explicitThreadMode,
              provenance: entry.provenance,
              missingOnDisk: !exists,
              setupInProgress: entry.row.setup_thread_id !== null,
              setupThreadId:
                entry.row.setup_thread_id === null ? null : (entry.row.setup_thread_id as ThreadId),
              lastDoctor,
              lastDoctorAt: entry.row.last_doctor_at,
              gitStatus,
              rootPath: entry.row.root_path,
            } satisfies MemoryVaultEffectiveEntry;
          }

          const safeProvenance = yield* redactProvenanceForCollaborator(
            entry.provenance,
            input.viewerPersonId,
          );
          return {
            vaultId: entry.row.vault_id,
            slug: entry.row.slug,
            name: entry.row.name,
            description: entry.row.description,
            preset: entry.row.preset,
            effectiveAccess: entry.effectiveAccess,
            rawAccess: entry.rawAccess,
            clampedBySandbox: entry.clampedBySandbox,
            explicitThreadMode: null,
            provenance: safeProvenance,
            missingOnDisk: !exists,
            setupInProgress: entry.row.setup_thread_id !== null,
            setupThreadId: null,
            lastDoctor: null,
            lastDoctorAt: entry.row.last_doctor_at,
            gitStatus: {
              available: gitStatus.available,
              uncommittedCount: gitStatus.uncommittedCount,
              branch: null,
            },
          } satisfies MemoryVaultEffectiveEntry;
        }),
      { concurrency: 6 },
    );

    return {
      threadId: input.threadId,
      followsParentSession: resolved.followsParentSession,
      vaults,
    };
  });

  const create: MemoryVaultService["Service"]["create"] = Effect.fn("j5.vaults.create")(
    function* (input, actorPersonId) {
      return yield* registryWriteLock.withPermits(1)(
        Effect.gen(function* () {
          const slug = yield* allocateUniqueSlug(input.name);
          const defaultRoot = path.join(NodeOS.homedir(), "J5 Vaults", slug);
          const requestedRoot = input.rootPath ?? defaultRoot;
          const canonicalRoot = yield* validateCandidateRoot(requestedRoot, false);

          const alreadyExists = yield* fileSystem
            .exists(canonicalRoot)
            .pipe(Effect.orElseSucceed(() => false));
          if (alreadyExists) {
            const entries = yield* fileSystem
              .readDirectory(canonicalRoot)
              .pipe(
                Effect.mapError((cause) =>
                  serviceError("invalid_path", `Could not inspect ${canonicalRoot}.`, cause),
                ),
              );
            if (entries.length > 0) {
              return yield* serviceError(
                "invalid_path",
                `Folder '${canonicalRoot}' is not empty. Use Import Existing Folder to attach it instead.`,
              );
            }
          } else {
            yield* fileSystem
              .makeDirectory(canonicalRoot, { recursive: true })
              .pipe(
                Effect.mapError((cause) =>
                  serviceError("invalid_path", `Could not create folder ${canonicalRoot}.`, cause),
                ),
              );
          }

          const realRoot = yield* fileSystem
            .realPath(canonicalRoot)
            .pipe(
              Effect.mapError((cause) =>
                serviceError("invalid_path", `Could not resolve ${canonicalRoot}.`, cause),
              ),
            );

          const starterFiles = buildMemoryVaultStarterFiles({
            name: input.name,
            starter: input.starter,
          });
          for (const file of starterFiles) {
            const checked = yield* assertSafeVaultPath({
              path,
              registeredRoot: realRoot,
              relativePath: file.relativePath,
            }).pipe(Effect.mapError((err) => serviceError("invalid_path", err.message, err)));
            yield* fileSystem
              .makeDirectory(path.dirname(checked.resolvedPath), { recursive: true })
              .pipe(
                Effect.mapError((cause) =>
                  serviceError(
                    "storage",
                    `Could not create folder for ${file.relativePath}.`,
                    cause,
                  ),
                ),
              );
            yield* fileSystem
              .writeFileString(checked.resolvedPath, file.content)
              .pipe(
                Effect.mapError((cause) =>
                  serviceError(
                    "storage",
                    `Could not write starter file ${file.relativePath}.`,
                    cause,
                  ),
                ),
              );
          }

          if (Option.isSome(gitDriver)) {
            yield* gitDriver.value.initRepo({ cwd: realRoot }).pipe(Effect.ignore);
          }

          return yield* persistNewVault({
            vaultId: `vault:${NodeCrypto.randomUUID()}`,
            slug,
            name: input.name,
            description: input.description ?? "",
            rootPath: realRoot,
            preset: input.starter === "para" ? "para" : "generic",
            setupThreadId: input.setupThreadId ?? null,
            actorPersonId,
            now: yield* nowIso(),
          });
        }),
      );
    },
  );

  const attach: MemoryVaultService["Service"]["attach"] = Effect.fn("j5.vaults.attach")(
    function* (input, actorPersonId) {
      return yield* registryWriteLock.withPermits(1)(
        Effect.gen(function* () {
          const canonicalRoot = yield* validateCandidateRoot(input.rootPath, true);
          const slug = yield* allocateUniqueSlug(input.name);
          const convertToPara = input.mode === "convert_to_para";
          const preset: MemoryVaultPreset = convertToPara ? "para" : input.preset;

          if (convertToPara) {
            const starterFiles = buildMemoryVaultStarterFiles({
              name: input.name,
              starter: "para",
            });
            for (const file of starterFiles) {
              // Enforce registered-root symlink boundary on every scaffolded conversion path (Sol #1).
              const checked = yield* assertSafeVaultPath({
                path,
                registeredRoot: canonicalRoot,
                relativePath: file.relativePath,
              }).pipe(Effect.mapError((err) => serviceError("invalid_path", err.message, err)));
              if (checked.exists) continue;
              yield* fileSystem
                .makeDirectory(path.dirname(checked.resolvedPath), { recursive: true })
                .pipe(
                  Effect.mapError((cause) =>
                    serviceError(
                      "storage",
                      `Could not create folder for ${file.relativePath}.`,
                      cause,
                    ),
                  ),
                );
              const content =
                file.relativePath === "BOOTSTRAP.md"
                  ? buildMemoryVaultConversionBootstrapMd(input.name)
                  : file.content;
              yield* fileSystem
                .writeFileString(checked.resolvedPath, content)
                .pipe(
                  Effect.mapError((cause) =>
                    serviceError(
                      "storage",
                      `Could not write starter file ${file.relativePath}.`,
                      cause,
                    ),
                  ),
                );
            }
          }

          return yield* persistNewVault({
            vaultId: `vault:${NodeCrypto.randomUUID()}`,
            slug,
            name: input.name,
            description: input.description ?? "",
            rootPath: canonicalRoot,
            preset,
            setupThreadId: input.setupThreadId ?? null,
            actorPersonId,
            now: yield* nowIso(),
          });
        }),
      );
    },
  );

  const detach: MemoryVaultService["Service"]["detach"] = Effect.fn("j5.vaults.detach")(
    function* (vaultId) {
      const rows = yield* sql<{ readonly vault_id: string }>`
        SELECT vault_id FROM j5_memory_vault WHERE vault_id = ${vaultId}
      `.pipe(
        Effect.mapError((cause) => serviceError("storage", "Could not inspect vault.", cause)),
      );
      if (rows.length === 0) {
        return yield* serviceError("not_found", `Memory Vault '${vaultId}' was not found.`);
      }
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* sql`DELETE FROM j5_memory_vault_binding WHERE vault_id = ${vaultId}`;
            yield* sql`DELETE FROM j5_memory_vault WHERE vault_id = ${vaultId}`;
          }),
        )
        .pipe(
          Effect.mapError((cause) => serviceError("storage", "Could not detach vault.", cause)),
        );
      clearVaultCacheForVault(searchCache, vaultId);
      vaultWriteLocks.delete(vaultId);
      yield* bumpRevision;
    },
  );

  const update: MemoryVaultService["Service"]["update"] = Effect.fn("j5.vaults.update")(
    function* (input) {
      const rows = yield* sql<VaultRow>`
        SELECT * FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
      `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not load vault.", cause)));
      const existing = rows[0];
      if (existing === undefined) {
        return yield* serviceError("not_found", `Memory Vault '${input.vaultId}' was not found.`);
      }
      const nextName = input.name ?? existing.name;
      const nextDescription = input.description ?? existing.description;
      const nextPreset = input.preset ?? existing.preset;
      const now = yield* nowIso();
      yield* sql`
        UPDATE j5_memory_vault
        SET name = ${nextName}, description = ${nextDescription}, preset = ${nextPreset}, updated_at = ${now}
        WHERE vault_id = ${input.vaultId}
      `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not update vault.", cause)));
      yield* bumpRevision;
      const updatedRows = yield* sql<VaultRow>`
        SELECT * FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
      `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not reload vault.", cause)));
      return yield* hydrateVaultRecord(updatedRows[0]!);
    },
  );

  const setBinding: MemoryVaultService["Service"]["setBinding"] = Effect.fn("j5.vaults.setBinding")(
    function* (input, actorPersonId) {
      const vaultRows = yield* sql<{ readonly vault_id: string }>`
        SELECT vault_id FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
      `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not check vault.", cause)));
      if (vaultRows.length === 0) {
        return yield* serviceError("not_found", `Memory Vault '${input.vaultId}' was not found.`);
      }
      const scopeId = input.scopeKind === "server" ? "server" : input.scopeId.trim();
      if (scopeId.length === 0) {
        return yield* serviceError("invalid_request", "scopeId must be non-empty.");
      }
      if (input.mode === "inherit") {
        yield* sql`
          DELETE FROM j5_memory_vault_binding
          WHERE vault_id = ${input.vaultId}
            AND scope_kind = ${input.scopeKind}
            AND scope_id = ${scopeId}
        `.pipe(
          Effect.mapError((cause) =>
            serviceError("storage", "Could not remove vault binding.", cause),
          ),
        );
        yield* bumpRevision;
        return null;
      }

      const now = yield* nowIso();
      yield* sql`
        INSERT INTO j5_memory_vault_binding (
          vault_id, scope_kind, scope_id, access_mode, updated_by_person_id, updated_at
        ) VALUES (
          ${input.vaultId}, ${input.scopeKind}, ${scopeId}, ${input.mode}, ${actorPersonId}, ${now}
        )
        ON CONFLICT(vault_id, scope_kind, scope_id) DO UPDATE SET
          access_mode = excluded.access_mode,
          updated_by_person_id = excluded.updated_by_person_id,
          updated_at = excluded.updated_at
      `.pipe(
        Effect.mapError((cause) => serviceError("storage", "Could not save vault binding.", cause)),
      );
      yield* bumpRevision;
      return {
        vaultId: input.vaultId,
        scopeKind: input.scopeKind,
        scopeId,
        accessMode: input.mode,
        updatedByPersonId: actorPersonId,
        updatedAt: now,
      };
    },
  );

  const previewBindingReach: MemoryVaultService["Service"]["previewBindingReach"] = Effect.fn(
    "j5.vaults.previewBindingReach",
  )(function* (input) {
    if (Option.isNone(personAccess)) {
      return {
        affectedPeople: [],
        descendantCount: 0,
      };
    }

    const access = personAccess.value;
    const people = yield* access.listPeople.pipe(
      Effect.mapError((cause) => serviceError("storage", "Could not list people.", cause)),
    );

    if (input.scopeKind === "server") {
      const affectedPeople: Array<{
        readonly personId: string;
        readonly displayName: string | null;
        readonly level: "owner" | "collaborator" | "viewer";
        readonly via: "scope" | "descendant";
      }> = [];
      for (const entry of people) {
        let best: "owner" | "collaborator" | "viewer" | null = null;
        for (const held of entry.levels) {
          if (held.level === "owner") best = "owner";
          else if (held.level === "collaborator" && best !== "owner") best = "collaborator";
          else if (held.level === "viewer" && best === null) best = "viewer";
        }
        if (best !== null) {
          affectedPeople.push({
            personId: entry.person.personId,
            displayName: entry.person.displayName,
            level: best,
            via: "scope",
          });
        }
      }
      return {
        affectedPeople,
        descendantCount: 0,
      };
    }

    let rootThreads: Array<ThreadId> = [];
    if (input.scopeKind === "thread") {
      rootThreads = [input.scopeId as ThreadId];
    } else {
      const rows = yield* sql<{ readonly thread_id: string }>`
        SELECT thread_id FROM orchestration_v2_projection_threads
        WHERE project_id = ${input.scopeId}
          AND deleted_at IS NULL
      `.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not list threads in project.", cause),
        ),
      );
      rootThreads = rows.map((r) => r.thread_id as ThreadId);
    }

    const descendants = yield* listDescendantThreads(sql, rootThreads).pipe(
      Effect.mapError((cause) =>
        serviceError("storage", "Could not walk descendant threads.", cause),
      ),
    );

    // Collect every project reached by any live descendant plus every thread/ancestor in scope,
    // then resolve all matching `j5_a2a_person_level` rows in one fail-closed query (no N+1).
    const allThreads = [...rootThreads, ...descendants];
    const descendantSet = new Set<string>(descendants);
    const descendantProjectIds = new Set<string>();
    const directProjectIds = new Set<string>();
    if (input.scopeKind === "project") {
      directProjectIds.add(input.scopeId);
    }

    const ancestorThreadIds = new Set<string>();
    if (input.scopeKind === "thread") {
      const ancestry = yield* resolveThreadAncestry(sql, input.scopeId as ThreadId).pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not walk thread ancestry for reach preview.", cause),
        ),
      );
      for (const tid of ancestry.chain) ancestorThreadIds.add(tid);
    }

    if (allThreads.length > 0) {
      const threadRows = yield* sql<{
        readonly thread_id: string;
        readonly project_id: string | null;
      }>`
        SELECT thread_id, project_id
        FROM orchestration_v2_projection_threads
        WHERE ${sql.in("thread_id", allThreads)}
      `.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not inspect thread projects for reach preview.", cause),
        ),
      );
      for (const row of threadRows) {
        if (row.project_id === null || row.project_id.length === 0) continue;
        if (descendantSet.has(row.thread_id)) {
          descendantProjectIds.add(row.project_id);
        } else {
          directProjectIds.add(row.project_id);
        }
      }
    }

    const levelRank = (level: "viewer" | "collaborator" | "owner"): number =>
      level === "owner" ? 3 : level === "collaborator" ? 2 : 1;

    const affectedPeople: Array<{
      readonly personId: string;
      readonly displayName: string | null;
      readonly level: "owner" | "collaborator" | "viewer";
      readonly via: "scope" | "descendant";
    }> = [];

    for (const entry of people) {
      let bestLevel: "owner" | "collaborator" | "viewer" | null = null;
      let via: "scope" | "descendant" = "scope";

      for (const held of entry.levels) {
        let matchVia: "scope" | "descendant" | null = null;
        if (held.scope.kind === "server") {
          matchVia = "scope";
        } else if (held.scope.kind === "project") {
          if (directProjectIds.has(held.scope.projectId)) {
            matchVia = "scope";
          } else if (descendantProjectIds.has(held.scope.projectId)) {
            matchVia = "descendant";
          }
        } else if (held.scope.kind === "thread") {
          if (
            (input.scopeKind === "thread" && ancestorThreadIds.has(held.scope.threadId)) ||
            rootThreads.includes(held.scope.threadId)
          ) {
            matchVia = "scope";
          } else if (descendantSet.has(held.scope.threadId)) {
            matchVia = "descendant";
          }
        }

        if (matchVia === null) continue;
        if (bestLevel === null) {
          bestLevel = held.level;
          via = matchVia;
        } else {
          if (levelRank(held.level) > levelRank(bestLevel)) {
            bestLevel = held.level;
          }
          if (matchVia === "scope") {
            via = "scope";
          }
        }
      }

      if (bestLevel !== null) {
        affectedPeople.push({
          personId: entry.person.personId,
          displayName: entry.person.displayName,
          level: bestLevel,
          via,
        });
      }
    }

    return {
      affectedPeople,
      descendantCount: descendants.length,
    };
  });

  const persistDoctorReport = Effect.fn("j5.vaults.persistDoctorReport")(function* (
    vaultId: string,
    report: MemoryVaultDoctorReport,
  ) {
    yield* sql`
      UPDATE j5_memory_vault
      SET last_doctor_json = ${encodeDoctorReportJson(report)}, last_doctor_at = ${report.ranAt}, updated_at = ${report.ranAt}
      WHERE vault_id = ${vaultId}
    `.pipe(
      Effect.mapError((cause) =>
        serviceError("storage", "Could not save validation report.", cause),
      ),
    );
    yield* bumpRevision;
  });

  const validateVault: MemoryVaultService["Service"]["validateVault"] = Effect.fn(
    "j5.vaults.validateVault",
  )(function* (vaultId) {
    const rows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault WHERE vault_id = ${vaultId}
    `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not load vault.", cause)));
    const vault = rows[0];
    if (vault === undefined) {
      return yield* serviceError("not_found", `Memory Vault '${vaultId}' was not found.`);
    }
    const now = yield* nowIso();
    const report = yield* validateVaultDirectory({
      fileSystem,
      path,
      registeredRoot: vault.root_path,
      preset: vault.preset,
      nowIso: now,
      runGitLines,
    }).pipe(Effect.mapError((failure) => serviceError("invalid_path", failure.message, failure)));
    yield* persistDoctorReport(vaultId, report);
    return report;
  });

  const setSetupState: MemoryVaultService["Service"]["setSetupState"] = Effect.fn(
    "j5.vaults.setSetupState",
  )(function* (input, actorPersonId) {
    const nextSetupThreadId = input.action === "assign" ? (input.setupThreadId ?? null) : null;
    if (input.action === "assign" && nextSetupThreadId === null) {
      return yield* serviceError(
        "invalid_request",
        "setupThreadId is required when action is 'assign'.",
      );
    }
    const now = yield* nowIso();
    const updatedRow = yield* registryWriteLock.withPermits(1)(
      sql
        .withTransaction(
          Effect.gen(function* () {
            // Read the current setup_thread_id inside the transaction so concurrent calls cannot orphan grants.
            const rows = yield* sql<VaultRow>`
              SELECT * FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
            `;
            const existing = rows[0];
            if (existing === undefined) {
              return null;
            }
            yield* sql`
              UPDATE j5_memory_vault
              SET setup_thread_id = ${nextSetupThreadId}, updated_at = ${now}
              WHERE vault_id = ${input.vaultId}
            `;
            if (
              existing.setup_thread_id !== null &&
              existing.setup_thread_id !== nextSetupThreadId
            ) {
              yield* sql`
                DELETE FROM j5_memory_vault_binding
                WHERE vault_id = ${input.vaultId}
                  AND scope_kind = 'thread'
                  AND scope_id = ${existing.setup_thread_id}
              `;
            }
            if (nextSetupThreadId !== null) {
              yield* sql`
                INSERT INTO j5_memory_vault_binding (
                  vault_id, scope_kind, scope_id, access_mode, updated_by_person_id, updated_at
                ) VALUES (
                  ${input.vaultId}, 'thread', ${nextSetupThreadId}, 'read_write', ${actorPersonId}, ${now}
                )
                ON CONFLICT(vault_id, scope_kind, scope_id) DO UPDATE SET
                  access_mode = excluded.access_mode,
                  updated_by_person_id = excluded.updated_by_person_id,
                  updated_at = excluded.updated_at
              `;
            }
            const reloaded = yield* sql<VaultRow>`
              SELECT * FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
            `;
            return reloaded[0] ?? null;
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            serviceError("storage", "Could not update setup state.", cause),
          ),
        ),
    );
    if (updatedRow === null) {
      return yield* serviceError("not_found", `Memory Vault '${input.vaultId}' was not found.`);
    }
    yield* bumpRevision;
    return yield* hydrateVaultRecord(updatedRow);
  });

  const resolveActiveForMcp = (threadId: ThreadId) =>
    resolveEffectiveVaultsPure(sql, { threadId }).pipe(
      Effect.mapError(() => mcpFail("operation_failed", "Could not resolve active Memory Vaults.")),
      Effect.map((resolved) => ({
        allowLocalRootPath: resolved.allowLocalRootPath,
        active: resolved.entries.filter((entry) => entry.effectiveAccess !== "off"),
      })),
    );

  const requireActiveVault = Effect.fn("j5.vaults.requireActiveVault")(function* (
    threadId: ThreadId,
    vaultId: string,
    requiresWrite: boolean,
  ) {
    const { active } = yield* resolveActiveForMcp(threadId);
    const match = active.find((entry) => entry.row.vault_id === vaultId);
    if (match === undefined) {
      return yield* mcpFail(
        "access_denied",
        `Memory Vault '${vaultId}' is not active on this thread.`,
      );
    }
    if (requiresWrite && match.effectiveAccess !== "read_write") {
      return yield* mcpFail(
        "read_only",
        match.clampedBySandbox
          ? `Memory Vault '${match.row.name}' is clamped to read-only by this thread's sandbox or plan mode.`
          : `Memory Vault '${match.row.name}' is mounted read-only on this thread.`,
      );
    }
    return match;
  });

  const mcpList: MemoryVaultService["Service"]["mcpList"] = Effect.fn("j5.vaults.mcpList")(
    function* (threadId, input) {
      const { active, allowLocalRootPath } = yield* resolveActiveForMcp(threadId);
      if (input.vaultId === undefined) {
        const summaries = yield* Effect.forEach(
          active,
          (entry) =>
            Effect.gen(function* () {
              const exists = yield* fileSystem
                .exists(entry.row.root_path)
                .pipe(Effect.orElseSucceed(() => false));
              const doctor = parseStoredDoctor(entry.row.last_doctor_json);
              return {
                vaultId: entry.row.vault_id,
                slug: entry.row.slug,
                name: entry.row.name,
                description: entry.row.description,
                access:
                  entry.effectiveAccess === "read_write"
                    ? ("read_write" as const)
                    : ("read" as const),
                preset: entry.row.preset,
                entryFile: "AGENTS.md",
                setupInProgress: entry.row.setup_thread_id !== null,
                missingOnDisk: !exists,
                healthSummary:
                  doctor === null
                    ? null
                    : {
                        ok: doctor.ok,
                        errorCount: doctor.errors.length,
                        warningCount: doctor.warnings.length,
                        ranAt: doctor.ranAt,
                      },
                ...(allowLocalRootPath && entry.effectiveAccess === "read_write"
                  ? { rootPath: entry.row.root_path }
                  : {}),
              };
            }),
          { concurrency: 6 },
        );
        return { kind: "vaults" as const, vaults: summaries };
      }
      const target = yield* requireActiveVault(threadId, input.vaultId, false);
      const listed = yield* listVaultFiles({
        fileSystem,
        path,
        registeredRoot: target.row.root_path,
        prefix: input.prefix,
        glob: input.glob,
      });
      return {
        kind: "files" as const,
        vaultId: target.row.vault_id,
        files: listed.files,
        truncated: listed.truncated,
        ...(listed.warning !== undefined ? { warning: listed.warning } : {}),
      };
    },
  );

  const mcpSearch: MemoryVaultService["Service"]["mcpSearch"] = Effect.fn("j5.vaults.mcpSearch")(
    function* (threadId, input) {
      const { active } = yield* resolveActiveForMcp(threadId);
      const targets =
        input.vaultId !== undefined
          ? [yield* requireActiveVault(threadId, input.vaultId, false)]
          : active;
      const now = yield* nowIso();

      if (targets.length === 0) {
        return {
          query: input.query.trim(),
          mode: input.mode ?? "find",
          searchedAt: now,
          hits: [],
          truncated: false,
          warnings: [],
        };
      }

      return yield* searchVaults({
        fileSystem,
        path,
        vaults: targets.map((t) => ({
          vaultId: t.row.vault_id,
          name: t.row.name,
          rootPath: t.row.root_path,
          preset: t.row.preset,
        })),
        query: input.query,
        mode: input.mode ?? "find",
        nowIso: now,
        limit: input.limit,
        cache: searchCache,
      });
    },
  );

  const mcpRead: MemoryVaultService["Service"]["mcpRead"] = Effect.fn("j5.vaults.mcpRead")(
    function* (threadId, input) {
      const target = yield* requireActiveVault(threadId, input.vaultId, false);
      return yield* readVaultFile({
        fileSystem,
        path,
        vaultId: target.row.vault_id,
        registeredRoot: target.row.root_path,
        relativePath: input.path,
        startLine: input.startLine,
        maxLines: input.maxLines,
      });
    },
  );

  const mcpWrite: MemoryVaultService["Service"]["mcpWrite"] = Effect.fn("j5.vaults.mcpWrite")(
    function* (threadId, input) {
      const target = yield* requireActiveVault(threadId, input.vaultId, true);
      return yield* withVaultWriteLock(
        target.row.vault_id,
        mutateVaultFile({
          fileSystem,
          path,
          vaultId: target.row.vault_id,
          registeredRoot: target.row.root_path,
          preset: target.row.preset,
          op: input.op,
          relativePath: input.path,
          expectedDigest: input.expectedDigest,
          content: input.content,
          destinationRelativePath: input.destination,
          cache: searchCache,
        }),
      );
    },
  );

  const mcpValidate: MemoryVaultService["Service"]["mcpValidate"] = Effect.fn(
    "j5.vaults.mcpValidate",
  )(function* (threadId, input) {
    const target = yield* requireActiveVault(threadId, input.vaultId, false);
    const now = yield* nowIso();
    const report = yield* validateVaultDirectory({
      fileSystem,
      path,
      registeredRoot: target.row.root_path,
      preset: target.row.preset,
      nowIso: now,
      runGitLines,
    });
    const saveResult = yield* Effect.result(persistDoctorReport(target.row.vault_id, report));
    if (Result.isFailure(saveResult)) {
      return yield* mcpFail("operation_failed", "Could not save Memory Vault validation report.");
    }
    return { vaultId: target.row.vault_id, preset: target.row.preset, report };
  });

  return MemoryVaultService.of({
    changes: Stream.fromPubSub(changesPubSub),
    listAll,
    readForThread,
    create,
    attach,
    detach,
    update,
    setBinding,
    previewBindingReach,
    validateVault,
    setSetupState,
    mcpList,
    mcpSearch,
    mcpRead,
    mcpWrite,
    mcpValidate,
  });
});

export const layer: Layer.Layer<
  MemoryVaultService,
  never,
  SqlClient.SqlClient | FileSystem.FileSystem | Path.Path | ServerConfig.ServerConfig
> = Layer.effect(MemoryVaultService, make);
