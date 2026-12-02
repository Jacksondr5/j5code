// @effect-diagnostics nodeBuiltinImport:off - os.homedir and git init operate on the local server's filesystem.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";

import type { ProjectId, ThreadId } from "@t3tools/contracts";
import {
  MemoryVaultMcpFailure,
  suggestMemoryVaultSlug,
  type MemoryVaultAccessMode,
  type MemoryVaultAttachRequest,
  type MemoryVaultBindingRecord,
  type MemoryVaultChangesEvent,
  type MemoryVaultCreateRequest,
  type MemoryVaultDoctorReport,
  type MemoryVaultEffectiveEntry,
  type MemoryVaultGrantReachPreview,
  type MemoryVaultListResponse,
  type MemoryVaultMcpListInput,
  type MemoryVaultMcpListResult,
  type MemoryVaultMcpReadInput,
  type MemoryVaultMcpReadResult,
  type MemoryVaultMcpSearchInput,
  type MemoryVaultMcpSearchResult,
  type MemoryVaultMcpValidateResult,
  type MemoryVaultMcpWriteInput,
  type MemoryVaultMcpWriteResult,
  type MemoryVaultPreset,
  type MemoryVaultProvenance,
  type MemoryVaultReachPerson,
  type MemoryVaultReadThreadResponse,
  type MemoryVaultRecord,
  type MemoryVaultScopeKind,
  type MemoryVaultSetBindingRequest,
  type MemoryVaultSetSetupStateRequest,
  type MemoryVaultUpdateRequest,
} from "@t3tools/contracts/j5";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { ServerConfig } from "../../config.ts";
import { isPathWithin } from "../persistence/pathJail.ts";
import { PersonAccess } from "../sharing/PersonAccess.ts";
import { listDescendantThreads, resolveThreadAncestry } from "../sharing/threadAncestry.ts";
import {
  createVaultSearchCache,
  listVaultFiles,
  mutateVaultFile,
  readVaultFile,
  readVaultGitStatus,
  searchVaultFiles,
  validateVaultDirectory,
} from "./vaultEngine.ts";
import {
  buildMemoryVaultConversionBootstrapMd,
  buildMemoryVaultStarterFiles,
} from "./vaultStarter.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

const SERVER_SCOPE_ID = "server";

export class MemoryVaultServiceError extends Schema.TaggedError<MemoryVaultServiceError>()(
  "MemoryVaultServiceError",
  {
    code: Schema.Literals([
      "not_found",
      "invalid_path",
      "overlapping_root",
      "duplicate_slug",
      "invalid_request",
      "storage",
    ]),
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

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

interface ThreadMetaRow {
  readonly thread_id: string;
  readonly project_id: string;
  readonly title: string | null;
  readonly creation_source: string | null;
  readonly relationship_to_parent: string | null;
}

const DoctorReportJson = Schema.fromJsonString(
  Schema.Struct({
    ok: Schema.Boolean,
    ranAt: Schema.String,
    errors: Schema.Array(
      Schema.Struct({ check: Schema.String, file: Schema.String, message: Schema.String }),
    ),
    warnings: Schema.Array(
      Schema.Struct({ check: Schema.String, file: Schema.String, message: Schema.String }),
    ),
  }),
);
const decodeDoctorReport = Schema.decodeUnknownOption(DoctorReportJson);
const encodeDoctorReport = Schema.encodeEffect(DoctorReportJson);

const bindingFromRow = (row: BindingRow): MemoryVaultBindingRecord => ({
  vaultId: row.vault_id,
  scopeKind: row.scope_kind,
  scopeId: row.scope_id,
  accessMode: row.access_mode,
  updatedByPersonId: row.updated_by_person_id,
  updatedAt: row.updated_at,
});

export interface MemoryVaultCallerPolicy {
  readonly threadId: ThreadId;
  /** True when the thread's platform RuntimePolicyV2 has a `readOnly` sandbox or plan mode. */
  readonly readOnlySandbox: boolean;
  /** True only for local non-sandboxed `read_write` sessions (allows returning `rootPath` in `j5_vault_list`). */
  readonly allowLocalRootPath: boolean;
}

export interface MemoryVaultServiceShape {
  readonly changes: Stream.Stream<MemoryVaultChangesEvent>;
  readonly listAll: () => Effect.Effect<MemoryVaultListResponse, MemoryVaultServiceError>;
  readonly readForThread: (input: {
    readonly threadId: ThreadId;
    readonly readOnlySandbox: boolean;
    readonly includeOffAndOwnerFields: boolean;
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
    readonly scopeKind: "project" | "thread";
    readonly scopeId: string;
  }) => Effect.Effect<MemoryVaultGrantReachPreview, MemoryVaultServiceError>;
  readonly validateVault: (
    vaultId: string,
  ) => Effect.Effect<MemoryVaultDoctorReport, MemoryVaultServiceError>;
  readonly setSetupState: (
    input: MemoryVaultSetSetupStateRequest,
    actorPersonId?: string,
  ) => Effect.Effect<MemoryVaultRecord, MemoryVaultServiceError>;

  // MCP tool operations (enforce `min(liveBinding, effectiveSandboxPolicy)` on every call)
  readonly mcpList: (
    caller: MemoryVaultCallerPolicy,
    input: MemoryVaultMcpListInput,
  ) => Effect.Effect<MemoryVaultMcpListResult, MemoryVaultMcpFailure>;
  readonly mcpSearch: (
    caller: MemoryVaultCallerPolicy,
    input: MemoryVaultMcpSearchInput,
  ) => Effect.Effect<MemoryVaultMcpSearchResult, MemoryVaultMcpFailure>;
  readonly mcpRead: (
    caller: MemoryVaultCallerPolicy,
    input: MemoryVaultMcpReadInput,
  ) => Effect.Effect<MemoryVaultMcpReadResult, MemoryVaultMcpFailure>;
  readonly mcpWrite: (
    caller: MemoryVaultCallerPolicy,
    input: MemoryVaultMcpWriteInput,
  ) => Effect.Effect<MemoryVaultMcpWriteResult, MemoryVaultMcpFailure>;
  readonly mcpValidate: (
    caller: MemoryVaultCallerPolicy,
    vaultId: string,
  ) => Effect.Effect<MemoryVaultMcpValidateResult, MemoryVaultMcpFailure>;
}

export class MemoryVaultService extends Context.Service<
  MemoryVaultService,
  MemoryVaultServiceShape
>()("t3/j5/vaults/MemoryVaultService") {}

const serviceError = (code: MemoryVaultServiceError["code"], message: string, cause?: unknown) =>
  new MemoryVaultServiceError({ code, message, ...(cause === undefined ? {} : { cause }) });

const mcpFail = (code: MemoryVaultMcpFailure["code"], message: string) =>
  new MemoryVaultMcpFailure({ code, message });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const serverConfig = yield* Effect.serviceOption(ServerConfig);
  const peopleOption = yield* Effect.serviceOption(PersonAccess);

  const revisionRef = yield* SubscriptionRef.make(0);
  const bumpRevision = SubscriptionRef.update(revisionRef, (n) => n + 1);
  const searchCache = createVaultSearchCache();
  const writeLocks = new Map<string, Semaphore.Semaphore>();

  const withVaultWriteLock = <A, E, R>(
    vaultId: string,
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      let lock = writeLocks.get(vaultId);
      if (lock === undefined) {
        lock = Semaphore.makeUnsafe(1);
        writeLocks.set(vaultId, lock);
      }
      return lock.withPermits(1)(effect);
    });

  const nowIso = () => Effect.map(DateTime.now, DateTime.formatIso);

  const canonicalProtectedRoots = Effect.gen(function* () {
    const home = NodeOS.homedir();
    const candidates = [
      path.parse(home).root || "/",
      path.join(home, ".j5code"),
      path.join(home, ".ssh"),
      ...(Option.isSome(serverConfig)
        ? [serverConfig.value.stateDir, serverConfig.value.baseDir]
        : []),
    ];
    const resolved: Array<string> = [];
    for (const candidate of candidates) {
      const normalized = path.resolve(candidate);
      const real = yield* fileSystem
        .realPath(normalized)
        .pipe(Effect.orElseSucceed(() => normalized));
      resolved.push(real);
    }
    return [...new Set(resolved)];
  });

  const expandHome = (rawPath: string): string => {
    const trimmed = rawPath.trim();
    if (trimmed === "~") return NodeOS.homedir();
    if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
      return path.join(NodeOS.homedir(), trimmed.slice(2));
    }
    return trimmed;
  };

  /** Canonicalize a candidate root path and enforce AC2 protected-root and overlap rules. */
  const canonicalizeAndCheckRoot = Effect.fn("j5.vaults.canonicalizeAndCheckRoot")(function* (
    rawPath: string,
    requireExists: boolean,
  ) {
    const expanded = path.resolve(expandHome(rawPath));
    if (expanded.includes("\0")) {
      return yield* serviceError("invalid_path", "Vault path contains invalid characters.");
    }

    let canonical: string;
    const exists = yield* fileSystem
      .exists(expanded)
      .pipe(
        Effect.mapError((cause) => serviceError("storage", "Could not inspect vault path.", cause)),
      );
    if (requireExists) {
      if (!exists) {
        return yield* serviceError("invalid_path", `Directory does not exist: ${expanded}`);
      }
      canonical = yield* fileSystem
        .realPath(expanded)
        .pipe(
          Effect.mapError((cause) =>
            serviceError("invalid_path", `Could not resolve vault path: ${expanded}`, cause),
          ),
        );
      const stat = yield* fileSystem
        .stat(canonical)
        .pipe(
          Effect.mapError((cause) =>
            serviceError("invalid_path", `Could not stat vault path: ${canonical}`, cause),
          ),
        );
      if (stat.type !== "Directory") {
        return yield* serviceError("invalid_path", `Vault path is not a directory: ${canonical}`);
      }
    } else if (exists) {
      canonical = yield* fileSystem
        .realPath(expanded)
        .pipe(
          Effect.mapError((cause) =>
            serviceError("invalid_path", `Could not resolve vault path: ${expanded}`, cause),
          ),
        );
      const stat = yield* fileSystem
        .stat(canonical)
        .pipe(
          Effect.mapError((cause) =>
            serviceError("invalid_path", `Could not stat vault path: ${canonical}`, cause),
          ),
        );
      if (stat.type !== "Directory") {
        return yield* serviceError(
          "invalid_path",
          `Vault path exists and is not a directory: ${canonical}`,
        );
      }
      const entries = yield* fileSystem
        .readDirectory(canonical)
        .pipe(
          Effect.mapError((cause) =>
            serviceError("storage", `Could not read target directory: ${canonical}`, cause),
          ),
        );
      if (entries.length > 0) {
        return yield* serviceError(
          "invalid_path",
          `Target directory is not empty: ${canonical}. Use Attach Existing Folder instead.`,
        );
      }
    } else {
      // Resolve nearest existing ancestor so symlinks above a new directory are canonicalized.
      let cursor = expanded;
      const suffix: Array<string> = [];
      while (
        !(yield* fileSystem
          .exists(cursor)
          .pipe(
            Effect.mapError((cause) =>
              serviceError("storage", "Could not inspect parent directory.", cause),
            ),
          ))
      ) {
        const parent = path.dirname(cursor);
        if (parent === cursor) break;
        suffix.unshift(path.basename(cursor));
        cursor = parent;
      }
      const realAncestor = yield* fileSystem
        .realPath(cursor)
        .pipe(Effect.orElseSucceed(() => cursor));
      canonical = path.join(realAncestor, ...suffix);
    }

    const protectedRoots = yield* canonicalProtectedRoots;
    for (const protectedRoot of protectedRoots) {
      const fsRoot = path.parse(protectedRoot).root || "/";
      if (canonical === fsRoot) {
        return yield* serviceError(
          "invalid_path",
          "Refusing to register the filesystem root as a Memory Vault.",
        );
      }
      if (protectedRoot === fsRoot) continue;
      if (
        isPathWithin(path, protectedRoot, canonical) ||
        isPathWithin(path, canonical, protectedRoot)
      ) {
        return yield* serviceError(
          "invalid_path",
          `Vault path '${canonical}' cannot sit inside or enclose protected directory '${protectedRoot}'.`,
        );
      }
    }

    const existingRows = yield* sql<{
      readonly vault_id: string;
      readonly name: string;
      readonly root_path: string;
    }>`
        SELECT vault_id, name, root_path FROM j5_memory_vault
      `.pipe(
      Effect.mapError((cause) => serviceError("storage", "Could not read existing vaults.", cause)),
    );
    for (const existing of existingRows) {
      const realExisting = yield* fileSystem
        .realPath(existing.root_path)
        .pipe(Effect.orElseSucceed(() => path.resolve(existing.root_path)));
      if (
        isPathWithin(path, realExisting, canonical) ||
        isPathWithin(path, canonical, realExisting)
      ) {
        return yield* serviceError(
          "overlapping_root",
          `Vault path '${canonical}' overlaps existing Memory Vault '${existing.name}' (${realExisting}).`,
        );
      }
    }

    return canonical;
  });

  const hydrateVaultRecord = Effect.fn("j5.vaults.hydrateVaultRecord")(function* (
    row: VaultRow,
  ): Effect.fn.Return<MemoryVaultRecord> {
    const exists = yield* fileSystem.exists(row.root_path).pipe(Effect.orElseSucceed(() => false));
    const gitStatus = exists
      ? yield* readVaultGitStatus(row.root_path)
      : { available: false, uncommittedCount: null, branch: null };
    const parsedDoctor =
      row.last_doctor_json !== null
        ? Option.getOrNull(decodeDoctorReport(row.last_doctor_json))
        : null;
    return {
      vaultId: row.vault_id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      rootPath: row.root_path,
      preset: row.preset,
      setupThreadId: row.setup_thread_id as ThreadId | null,
      createdByPersonId: row.created_by_person_id,
      lastDoctor: parsedDoctor,
      lastDoctorAt: row.last_doctor_at,
      missingOnDisk: !exists,
      gitStatus,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  const allocateUniqueSlug = Effect.fn("j5.vaults.allocateUniqueSlug")(function* (name: string) {
    const base = suggestMemoryVaultSlug(name) ?? "vault";
    const existing = yield* sql<{ readonly slug: string }>`
        SELECT slug FROM j5_memory_vault
      `.pipe(
      Effect.mapError((cause) => serviceError("storage", "Could not read vault slugs.", cause)),
    );
    const used = new Set(existing.map((row) => row.slug));
    if (!used.has(base)) return base;
    for (let i = 2; i < 1000; i += 1) {
      const candidate = `${base}-${i}`;
      if (!used.has(candidate)) return candidate;
    }
    return `${base}-${NodeCrypto.randomBytes(3).toString("hex")}`;
  });

  const listAll: MemoryVaultServiceShape["listAll"] = Effect.fn("j5.vaults.listAll")(function* () {
    const vaultRows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault ORDER BY created_at ASC, name ASC
    `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not list vaults.", cause)));
    const bindingRows = yield* sql<BindingRow>`
      SELECT * FROM j5_memory_vault_binding ORDER BY vault_id, scope_kind, scope_id
    `.pipe(
      Effect.mapError((cause) => serviceError("storage", "Could not list vault bindings.", cause)),
    );
    const vaults = yield* Effect.forEach(vaultRows, hydrateVaultRecord, { concurrency: 8 });
    return {
      vaults,
      bindings: bindingRows.map(bindingFromRow),
    };
  });

  const readThreadMeta = Effect.fn("j5.vaults.readThreadMeta")(function* (
    threadIds: ReadonlyArray<ThreadId>,
  ) {
    if (threadIds.length === 0) return new Map<string, ThreadMetaRow>();
    const rows = yield* sql<ThreadMetaRow>`
        SELECT
          thread_id,
          project_id,
          COALESCE(title, json_extract(payload_json, '$.title')) AS title,
          json_extract(payload_json, '$.creationSource') AS creation_source,
          json_extract(payload_json, '$.lineage.relationshipToParent') AS relationship_to_parent
        FROM orchestration_v2_projection_threads
        WHERE thread_id IN ${sql.in(threadIds)}
      `.pipe(
      Effect.mapError((cause) => serviceError("storage", "Could not read thread metadata.", cause)),
    );
    return new Map(rows.map((row) => [row.thread_id, row]));
  });

  /** Resolve effective vault access recursively across Server, Project, and Thread scopes (AC6–AC11). */
  const resolveForThreadInternal = Effect.fn("j5.vaults.resolveForThreadInternal")(
    function* (input: {
      readonly threadId: ThreadId;
      readonly readOnlySandbox: boolean;
      readonly includeOffAndOwnerFields: boolean;
    }) {
      const vaultRows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault ORDER BY created_at ASC, name ASC
    `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not list vaults.", cause)));

      const ancestry = yield* resolveThreadAncestry(sql, input.threadId).pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not resolve thread ancestry.", cause),
        ),
      );
      const metaById = yield* readThreadMeta(ancestry.chain);
      const currentMeta = metaById.get(input.threadId);
      const followsParentSession =
        currentMeta?.creation_source === "provider" &&
        currentMeta?.relationship_to_parent === "subagent";

      if (vaultRows.length === 0) {
        return {
          threadId: input.threadId,
          followsParentSession,
          vaults: [] as ReadonlyArray<MemoryVaultEffectiveEntry>,
        };
      }

      const rootThreadId = ancestry.chain[ancestry.chain.length - 1]!;
      const rootProjectId = metaById.get(rootThreadId)?.project_id ?? null;

      const bindingRows = yield* sql<BindingRow>`
      SELECT * FROM j5_memory_vault_binding
      WHERE scope_kind = 'server'
        OR (scope_kind = 'project' AND scope_id = ${rootProjectId ?? ""})
        OR (scope_kind = 'thread' AND scope_id IN ${sql.in(ancestry.chain)})
    `.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not read vault bindings.", cause),
        ),
      );

      const byVault = new Map<string, Array<MemoryVaultBindingRecord>>();
      for (const row of bindingRows) {
        const binding = bindingFromRow(row);
        const list = byVault.get(binding.vaultId) ?? [];
        list.push(binding);
        byVault.set(binding.vaultId, list);
      }

      const hydrated = yield* Effect.forEach(vaultRows, hydrateVaultRecord, { concurrency: 8 });
      const entries: Array<MemoryVaultEffectiveEntry> = [];

      for (const vault of hydrated) {
        const vaultBindings = byVault.get(vault.vaultId) ?? [];
        const threadBindingMap = new Map<string, MemoryVaultAccessMode>();
        let projectMode: MemoryVaultAccessMode | undefined;
        let serverMode: MemoryVaultAccessMode | undefined;
        for (const b of vaultBindings) {
          if (b.scopeKind === "thread") threadBindingMap.set(b.scopeId, b.accessMode);
          else if (
            b.scopeKind === "project" &&
            rootProjectId !== null &&
            b.scopeId === rootProjectId
          ) {
            projectMode = b.accessMode;
          } else if (b.scopeKind === "server") {
            serverMode = b.accessMode;
          }
        }

        const explicitThreadMode = threadBindingMap.get(input.threadId) ?? null;

        let rawAccess: MemoryVaultAccessMode;
        let provenance: MemoryVaultProvenance;

        if (ancestry.truncated) {
          // AC8: fail closed on cyclic or truncated ancestry walk.
          rawAccess = "off";
          provenance = { kind: "walk_truncated" };
        } else {
          // Evaluate root first: thread > project > server > off.
          const rootThreadMode = threadBindingMap.get(rootThreadId);
          let currentAccess: MemoryVaultAccessMode;
          let currentProvenance: MemoryVaultProvenance;

          if (rootThreadMode !== undefined) {
            currentAccess = rootThreadMode;
            currentProvenance = { kind: "thread_override" };
          } else if (projectMode !== undefined && rootProjectId !== null) {
            currentAccess = projectMode;
            currentProvenance = {
              kind: "inherited_from_project",
              projectId: rootProjectId as ProjectId,
            };
          } else if (serverMode !== undefined) {
            currentAccess = serverMode;
            currentProvenance = { kind: "inherited_from_server" };
          } else {
            currentAccess = "off";
            currentProvenance = { kind: "default_off" };
          }

          // Walk recursively from root down to `input.threadId` (chain is child-first).
          for (let idx = ancestry.chain.length - 2; idx >= 0; idx -= 1) {
            const childId = ancestry.chain[idx]!;
            const parentId = ancestry.chain[idx + 1]!;
            const childExplicit = threadBindingMap.get(childId);
            if (childExplicit !== undefined) {
              currentAccess = childExplicit;
              currentProvenance = { kind: "thread_override" };
            } else {
              const parentTitle = input.includeOffAndOwnerFields
                ? (metaById.get(parentId)?.title ?? null)
                : null;
              currentProvenance = {
                kind: "inherited_from_parent",
                parentThreadId: parentId,
                parentTitle,
              };
            }
          }

          rawAccess = currentAccess;
          provenance = currentProvenance;
        }

        const clampedBySandbox = input.readOnlySandbox && rawAccess === "read_write";
        const effectiveAccess: MemoryVaultAccessMode = clampedBySandbox ? "read" : rawAccess;

        if (!input.includeOffAndOwnerFields && effectiveAccess === "off") {
          continue;
        }

        entries.push({
          vaultId: vault.vaultId,
          slug: vault.slug,
          name: vault.name,
          description: vault.description,
          preset: vault.preset,
          effectiveAccess,
          rawAccess,
          clampedBySandbox,
          explicitThreadMode,
          provenance:
            !input.includeOffAndOwnerFields && provenance.kind === "inherited_from_parent"
              ? {
                  kind: "inherited_from_parent",
                  parentThreadId: provenance.parentThreadId,
                  parentTitle: null,
                }
              : provenance,
          missingOnDisk: vault.missingOnDisk,
          setupInProgress: vault.setupThreadId !== null,
          setupThreadId: input.includeOffAndOwnerFields ? vault.setupThreadId : null,
          lastDoctor: input.includeOffAndOwnerFields ? vault.lastDoctor : null,
          lastDoctorAt: vault.lastDoctorAt,
          gitStatus: vault.gitStatus,
          ...(input.includeOffAndOwnerFields ? { rootPath: vault.rootPath } : {}),
        });
      }

      return {
        threadId: input.threadId,
        followsParentSession,
        vaults: entries,
      };
    },
  );

  const readForThread: MemoryVaultServiceShape["readForThread"] = (input) =>
    resolveForThreadInternal(input);

  const create: MemoryVaultServiceShape["create"] = Effect.fn("j5.vaults.create")(
    function* (input, actorPersonId) {
      const slug = yield* allocateUniqueSlug(input.name);
      const defaultRoot = path.join(NodeOS.homedir(), "J5 Vaults", slug);
      const canonicalRoot = yield* canonicalizeAndCheckRoot(input.rootPath ?? defaultRoot, false);

      yield* fileSystem
        .makeDirectory(canonicalRoot, { recursive: true })
        .pipe(
          Effect.mapError((cause) =>
            serviceError("storage", `Could not create vault directory: ${canonicalRoot}`, cause),
          ),
        );

      const starterFiles = buildMemoryVaultStarterFiles({
        name: input.name,
        starter: input.starter,
      });
      for (const file of starterFiles) {
        const target = path.join(canonicalRoot, file.relativePath);
        yield* fileSystem
          .makeDirectory(path.dirname(target), { recursive: true })
          .pipe(
            Effect.mapError((cause) =>
              serviceError("storage", `Could not scaffold folder for ${file.relativePath}.`, cause),
            ),
          );
        yield* fileSystem
          .writeFileString(target, file.content)
          .pipe(
            Effect.mapError((cause) =>
              serviceError("storage", `Could not scaffold file ${file.relativePath}.`, cause),
            ),
          );
      }

      // Best-effort fresh `git init` so Git status works from day 1 without pushing or configuring remotes.
      yield* Effect.tryPromise({
        try: () => execFileAsync("git", ["init"], { cwd: canonicalRoot, timeout: 10_000 }),
        catch: () => undefined,
      }).pipe(Effect.ignore);

      const vaultId = `vault:${NodeCrypto.randomUUID()}`;
      const preset: MemoryVaultPreset = input.starter === "para" ? "para" : "generic";
      const now = yield* nowIso();

      yield* sql`
      INSERT INTO j5_memory_vault (
        vault_id, slug, name, description, root_path, preset,
        setup_thread_id, created_by_person_id, last_doctor_json, last_doctor_at,
        created_at, updated_at
      ) VALUES (
        ${vaultId}, ${slug}, ${input.name}, ${input.description ?? ""}, ${canonicalRoot}, ${preset},
        ${input.setupThreadId ?? null}, ${actorPersonId}, NULL, NULL,
        ${now}, ${now}
      )
    `.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not persist Memory Vault.", cause),
        ),
      );

      if (input.setupThreadId !== undefined) {
        yield* sql`
        INSERT INTO j5_memory_vault_binding (
          vault_id, scope_kind, scope_id, access_mode, updated_by_person_id, updated_at
        ) VALUES (
          ${vaultId}, 'thread', ${input.setupThreadId}, 'read_write', ${actorPersonId}, ${now}
        )
        ON CONFLICT(vault_id, scope_kind, scope_id) DO UPDATE SET
          access_mode = excluded.access_mode,
          updated_by_person_id = excluded.updated_by_person_id,
          updated_at = excluded.updated_at
      `.pipe(
          Effect.mapError((cause) =>
            serviceError("storage", "Could not bind setup thread to Memory Vault.", cause),
          ),
        );
      }

      yield* bumpRevision;
      const rows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault WHERE vault_id = ${vaultId}
    `.pipe(
        Effect.mapError((cause) => serviceError("storage", "Could not load created vault.", cause)),
      );
      return yield* hydrateVaultRecord(rows[0]!);
    },
  );

  const attach: MemoryVaultServiceShape["attach"] = Effect.fn("j5.vaults.attach")(
    function* (input, actorPersonId) {
      const canonicalRoot = yield* canonicalizeAndCheckRoot(input.rootPath, true);
      const slug = yield* allocateUniqueSlug(input.name);
      const vaultId = `vault:${NodeCrypto.randomUUID()}`;
      const now = yield* nowIso();
      const convertToPara = input.mode === "convert_to_para";
      const preset: MemoryVaultPreset = convertToPara ? "para" : input.preset;

      if (convertToPara) {
        const starterFiles = buildMemoryVaultStarterFiles({
          name: input.name,
          starter: "para",
        });
        for (const file of starterFiles) {
          const target = path.join(canonicalRoot, file.relativePath);
          const alreadyExists = yield* fileSystem
            .exists(target)
            .pipe(
              Effect.mapError((cause) =>
                serviceError("storage", `Could not inspect ${file.relativePath}.`, cause),
              ),
            );
          if (alreadyExists) continue;
          yield* fileSystem
            .makeDirectory(path.dirname(target), { recursive: true })
            .pipe(
              Effect.mapError((cause) =>
                serviceError("storage", `Could not create folder for ${file.relativePath}.`, cause),
              ),
            );
          const content =
            file.relativePath === "BOOTSTRAP.md"
              ? buildMemoryVaultConversionBootstrapMd(input.name)
              : file.content;
          yield* fileSystem
            .writeFileString(target, content)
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

      yield* sql`
      INSERT INTO j5_memory_vault (
        vault_id, slug, name, description, root_path, preset,
        setup_thread_id, created_by_person_id, last_doctor_json, last_doctor_at,
        created_at, updated_at
      ) VALUES (
        ${vaultId}, ${slug}, ${input.name}, ${input.description ?? ""}, ${canonicalRoot}, ${preset},
        ${input.setupThreadId ?? null}, ${actorPersonId}, NULL, NULL,
        ${now}, ${now}
      )
    `.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not attach Memory Vault.", cause),
        ),
      );

      if (input.setupThreadId !== undefined) {
        yield* sql`
          INSERT INTO j5_memory_vault_binding (
            vault_id, scope_kind, scope_id, access_mode, updated_by_person_id, updated_at
          ) VALUES (
            ${vaultId}, 'thread', ${input.setupThreadId}, 'read_write', ${actorPersonId}, ${now}
          )
          ON CONFLICT(vault_id, scope_kind, scope_id) DO UPDATE SET
            access_mode = excluded.access_mode,
            updated_by_person_id = excluded.updated_by_person_id,
            updated_at = excluded.updated_at
        `.pipe(
          Effect.mapError((cause) =>
            serviceError("storage", "Could not bind setup thread to imported Memory Vault.", cause),
          ),
        );
      }

      yield* bumpRevision;
      const rows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault WHERE vault_id = ${vaultId}
    `.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not load attached vault.", cause),
        ),
      );
      return yield* hydrateVaultRecord(rows[0]!);
    },
  );

  const detach: MemoryVaultServiceShape["detach"] = Effect.fn("j5.vaults.detach")(
    function* (vaultId) {
      const existing = yield* sql<{ readonly vault_id: string }>`
      SELECT vault_id FROM j5_memory_vault WHERE vault_id = ${vaultId}
    `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not inspect vault.", cause)));
      if (existing.length === 0) {
        return yield* serviceError("not_found", `Memory Vault '${vaultId}' was not found.`);
      }
      yield* sql`DELETE FROM j5_memory_vault_binding WHERE vault_id = ${vaultId}`.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not delete vault bindings.", cause),
        ),
      );
      yield* sql`DELETE FROM j5_memory_vault WHERE vault_id = ${vaultId}`.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not detach Memory Vault.", cause),
        ),
      );
      writeLocks.delete(vaultId);
      for (const key of searchCache.entries.keys()) {
        if (key.startsWith(`${vaultId}\0`)) searchCache.entries.delete(key);
      }
      yield* bumpRevision;
    },
  );

  const update: MemoryVaultServiceShape["update"] = Effect.fn("j5.vaults.update")(
    function* (input) {
      const existingRows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
    `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not read vault.", cause)));
      const existing = existingRows[0];
      if (existing === undefined) {
        return yield* serviceError("not_found", `Memory Vault '${input.vaultId}' was not found.`);
      }
      const now = yield* nowIso();
      yield* sql`
      UPDATE j5_memory_vault
      SET
        name = ${input.name ?? existing.name},
        description = ${input.description ?? existing.description},
        preset = ${input.preset ?? existing.preset},
        updated_at = ${now}
      WHERE vault_id = ${input.vaultId}
    `.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not update Memory Vault.", cause),
        ),
      );
      yield* bumpRevision;
      const updatedRows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
    `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not reload vault.", cause)));
      return yield* hydrateVaultRecord(updatedRows[0]!);
    },
  );

  const setBinding: MemoryVaultServiceShape["setBinding"] = Effect.fn("j5.vaults.setBinding")(
    function* (input, actorPersonId) {
      const existing = yield* sql<{ readonly vault_id: string }>`
        SELECT vault_id FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
      `.pipe(
        Effect.mapError((cause) => serviceError("storage", "Could not inspect vault.", cause)),
      );
      if (existing.length === 0) {
        return yield* serviceError("not_found", `Memory Vault '${input.vaultId}' was not found.`);
      }
      const scopeId = input.scopeKind === "server" ? SERVER_SCOPE_ID : input.scopeId.trim();
      if (scopeId.length === 0) {
        return yield* serviceError(
          "invalid_request",
          `scopeId is required for ${input.scopeKind} scope.`,
        );
      }
      if (input.mode === "inherit") {
        yield* sql`
          DELETE FROM j5_memory_vault_binding
          WHERE vault_id = ${input.vaultId}
            AND scope_kind = ${input.scopeKind}
            AND scope_id = ${scopeId}
        `.pipe(
          Effect.mapError((cause) =>
            serviceError("storage", "Could not clear vault binding.", cause),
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

  const previewBindingReach: MemoryVaultServiceShape["previewBindingReach"] = Effect.fn(
    "j5.vaults.previewBindingReach",
  )(function* (input) {
    if (Option.isNone(peopleOption)) {
      return { affectedPeople: [], descendantCount: 0 };
    }
    const people = peopleOption.value;
    const allPeople = yield* people.listPeople.pipe(
      Effect.mapError((cause) => serviceError("storage", "Could not list people.", cause)),
    );

    let rootThreads: ReadonlyArray<ThreadId>;
    if (input.scopeKind === "thread") {
      rootThreads = [input.scopeId as ThreadId];
    } else {
      const projectThreads = yield* sql<{ readonly thread_id: string }>`
        SELECT thread_id FROM orchestration_v2_projection_threads
        WHERE project_id = ${input.scopeId} AND deleted_at IS NULL
      `.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not list project threads.", cause),
        ),
      );
      rootThreads = projectThreads.map((row) => row.thread_id as ThreadId);
    }

    const descendants = yield* listDescendantThreads(sql, rootThreads).pipe(
      Effect.mapError((cause) =>
        serviceError("storage", "Could not list descendant threads.", cause),
      ),
    );

    const affected: Array<MemoryVaultReachPerson> = [];
    for (const record of allPeople) {
      const personId = record.person.personId;
      const directLevel =
        input.scopeKind === "thread"
          ? yield* people
              .threadLevel(personId, input.scopeId as ThreadId)
              .pipe(
                Effect.mapError((cause) =>
                  serviceError("storage", "Could not evaluate thread reach.", cause),
                ),
              )
          : yield* people
              .projectLevel(personId, input.scopeId as ProjectId)
              .pipe(
                Effect.mapError((cause) =>
                  serviceError("storage", "Could not evaluate project reach.", cause),
                ),
              );

      if (directLevel !== null) {
        affected.push({
          personId,
          displayName: record.person.displayName,
          level: directLevel,
          via: "scope",
        });
        continue;
      }

      // Check whether this person reaches any live descendant thread (e.g. a Peer Agent in another project).
      let highestDescendant: "viewer" | "collaborator" | "owner" | null = null;
      for (const descendantId of descendants) {
        const level = yield* people
          .threadLevel(personId, descendantId)
          .pipe(
            Effect.mapError((cause) =>
              serviceError("storage", "Could not evaluate descendant reach.", cause),
            ),
          );
        if (level === "owner") {
          highestDescendant = "owner";
          break;
        }
        if (level === "collaborator") highestDescendant = "collaborator";
        else if (level === "viewer" && highestDescendant === null) highestDescendant = "viewer";
      }
      if (highestDescendant !== null) {
        affected.push({
          personId,
          displayName: record.person.displayName,
          level: highestDescendant,
          via: "descendant",
        });
      }
    }

    return {
      affectedPeople: affected,
      descendantCount: descendants.length,
    };
  });

  const runAndPersistValidation = Effect.fn("j5.vaults.runAndPersistValidation")(function* (
    vault: VaultRow,
  ) {
    const now = yield* nowIso();
    const report = yield* validateVaultDirectory({
      fileSystem,
      path,
      rootPath: vault.root_path,
      preset: vault.preset,
      nowIso: now,
    });
    const encoded = yield* encodeDoctorReport(report).pipe(Effect.orElseSucceed(() => null));
    if (encoded !== null) {
      yield* sql`
        UPDATE j5_memory_vault
        SET last_doctor_json = ${encoded},
            last_doctor_at = ${report.ranAt},
            updated_at = ${now}
        WHERE vault_id = ${vault.vault_id}
      `.pipe(Effect.ignore);
    }
    yield* bumpRevision;
    return report;
  });

  const validateVault: MemoryVaultServiceShape["validateVault"] = Effect.fn(
    "j5.vaults.validateVault",
  )(function* (vaultId) {
    const rows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault WHERE vault_id = ${vaultId}
    `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not read vault.", cause)));
    const vault = rows[0];
    if (vault === undefined) {
      return yield* serviceError("not_found", `Memory Vault '${vaultId}' was not found.`);
    }
    return yield* runAndPersistValidation(vault).pipe(
      Effect.mapError((failure) => serviceError("invalid_path", failure.message, failure)),
    );
  });

  const setSetupState: MemoryVaultServiceShape["setSetupState"] = Effect.fn(
    "j5.vaults.setSetupState",
  )(function* (input, actorPersonId = "owner") {
    const rows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
    `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not read vault.", cause)));
    if (rows.length === 0) {
      return yield* serviceError("not_found", `Memory Vault '${input.vaultId}' was not found.`);
    }
    const nextSetupThreadId = input.action === "assign" ? (input.setupThreadId ?? null) : null;
    if (input.action === "assign" && nextSetupThreadId === null) {
      return yield* serviceError(
        "invalid_request",
        "setupThreadId is required when action is 'assign'.",
      );
    }
    const now = yield* nowIso();
    yield* sql`
      UPDATE j5_memory_vault
      SET setup_thread_id = ${nextSetupThreadId}, updated_at = ${now}
      WHERE vault_id = ${input.vaultId}
    `.pipe(
      Effect.mapError((cause) => serviceError("storage", "Could not update setup state.", cause)),
    );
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
      `.pipe(
        Effect.mapError((cause) =>
          serviceError("storage", "Could not bind setup thread to Memory Vault.", cause),
        ),
      );
    }
    yield* bumpRevision;
    const updatedRows = yield* sql<VaultRow>`
      SELECT * FROM j5_memory_vault WHERE vault_id = ${input.vaultId}
    `.pipe(Effect.mapError((cause) => serviceError("storage", "Could not reload vault.", cause)));
    return yield* hydrateVaultRecord(updatedRows[0]!);
  });

  const resolveActiveVaultsForCaller = (caller: MemoryVaultCallerPolicy) =>
    resolveForThreadInternal({
      threadId: caller.threadId,
      readOnlySandbox: caller.readOnlySandbox,
      includeOffAndOwnerFields: true,
    }).pipe(
      Effect.mapError((error) => mcpFail("operation_failed", error.message)),
      Effect.map((res) => res.vaults.filter((entry) => entry.effectiveAccess !== "off")),
    );

  const requireActiveVault = Effect.fn("j5.vaults.requireActiveVault")(function* (
    caller: MemoryVaultCallerPolicy,
    vaultId: string,
    requiresWrite: boolean,
  ) {
    const active = yield* resolveActiveVaultsForCaller(caller);
    const match = active.find((entry) => entry.vaultId === vaultId);
    if (match === undefined) {
      return yield* mcpFail(
        "access_denied",
        `Memory Vault '${vaultId}' is not active on this thread. Call j5_vault_list to see active vaults.`,
      );
    }
    if (requiresWrite && match.effectiveAccess !== "read_write") {
      return yield* mcpFail(
        "read_only",
        match.clampedBySandbox
          ? `Memory Vault '${match.name}' is clamped to read-only by this thread's sandbox policy.`
          : `Memory Vault '${match.name}' is bound read-only on this thread.`,
      );
    }
    return match;
  });

  const mcpList: MemoryVaultServiceShape["mcpList"] = Effect.fn("j5.vaults.mcpList")(
    function* (caller, input) {
      if (input.vaultId === undefined) {
        const active = yield* resolveActiveVaultsForCaller(caller);
        return {
          kind: "vaults" as const,
          vaults: active.map((entry) => ({
            vaultId: entry.vaultId,
            slug: entry.slug,
            name: entry.name,
            description: entry.description,
            access:
              entry.effectiveAccess === "read_write" ? ("read_write" as const) : ("read" as const),
            preset: entry.preset,
            entryFile: "AGENTS.md",
            setupInProgress: entry.setupInProgress,
            missingOnDisk: entry.missingOnDisk,
            healthSummary:
              entry.lastDoctor !== null
                ? {
                    ok: entry.lastDoctor.ok,
                    errorCount: entry.lastDoctor.errors.length,
                    warningCount: entry.lastDoctor.warnings.length,
                    ranAt: entry.lastDoctor.ranAt,
                  }
                : null,
            ...(caller.allowLocalRootPath &&
            entry.effectiveAccess === "read_write" &&
            entry.rootPath !== undefined
              ? { rootPath: entry.rootPath }
              : {}),
          })),
        };
      }

      const vault = yield* requireActiveVault(caller, input.vaultId, false);
      const listed = yield* listVaultFiles({
        fileSystem,
        path,
        rootPath: vault.rootPath!,
        prefix: input.prefix,
        glob: input.glob,
      });
      return {
        kind: "files" as const,
        vaultId: vault.vaultId,
        files: listed.files,
        truncated: listed.truncated,
        ...(listed.warning !== undefined ? { warning: listed.warning } : {}),
      };
    },
  );

  const mcpSearch: MemoryVaultServiceShape["mcpSearch"] = Effect.fn("j5.vaults.mcpSearch")(
    function* (caller, input) {
      const active = yield* resolveActiveVaultsForCaller(caller);
      const targets =
        input.vaultId !== undefined
          ? active.filter((entry) => entry.vaultId === input.vaultId)
          : active;
      if (input.vaultId !== undefined && targets.length === 0) {
        return yield* mcpFail(
          "access_denied",
          `Memory Vault '${input.vaultId}' is not active on this thread.`,
        );
      }
      const mode = input.mode ?? "find";
      const limit = input.limit ?? 12;
      const searchedAt = yield* nowIso();
      if (targets.length === 0) {
        return {
          query: input.query,
          mode,
          searchedAt,
          hits: [],
          truncated: false,
          warnings: ["No Memory Vaults are active on this thread."],
        };
      }
      const searched = yield* searchVaultFiles({
        fileSystem,
        path,
        cache: searchCache,
        vaults: targets.map((entry) => ({
          vaultId: entry.vaultId,
          name: entry.name,
          rootPath: entry.rootPath!,
          preset: entry.preset,
        })),
        query: input.query,
        mode,
        limit,
      });
      return {
        query: input.query,
        mode,
        searchedAt,
        hits: searched.hits,
        truncated: searched.truncated,
        warnings: searched.warnings,
      };
    },
  );

  const mcpRead: MemoryVaultServiceShape["mcpRead"] = Effect.fn("j5.vaults.mcpRead")(
    function* (caller, input) {
      const vault = yield* requireActiveVault(caller, input.vaultId, false);
      return yield* readVaultFile({
        fileSystem,
        path,
        vaultId: vault.vaultId,
        rootPath: vault.rootPath!,
        relativePath: input.path,
        startLine: input.startLine,
        maxLines: input.maxLines,
      });
    },
  );

  const mcpWrite: MemoryVaultServiceShape["mcpWrite"] = Effect.fn("j5.vaults.mcpWrite")(
    function* (caller, input) {
      const vault = yield* requireActiveVault(caller, input.vaultId, true);
      return yield* withVaultWriteLock(
        vault.vaultId,
        mutateVaultFile({
          fileSystem,
          path,
          vaultId: vault.vaultId,
          rootPath: vault.rootPath!,
          preset: vault.preset,
          op: input.op,
          relativePath: input.path,
          content: input.content,
          destination: input.destination,
          expectedDigest: input.expectedDigest,
        }),
      );
    },
  );

  const mcpValidate: MemoryVaultServiceShape["mcpValidate"] = Effect.fn("j5.vaults.mcpValidate")(
    function* (caller, vaultId) {
      const vault = yield* requireActiveVault(caller, vaultId, false);
      const rows = yield* sql<VaultRow>`
        SELECT * FROM j5_memory_vault WHERE vault_id = ${vault.vaultId}
      `.pipe(Effect.mapError((cause) => mcpFail("operation_failed", String(cause))));
      const row = rows[0];
      if (row === undefined) {
        return yield* mcpFail("vault_not_found", `Memory Vault '${vaultId}' was not found.`);
      }
      const report = yield* runAndPersistValidation(row);
      return {
        vaultId: row.vault_id,
        preset: row.preset,
        report,
      };
    },
  );

  return MemoryVaultService.of({
    changes: SubscriptionRef.changes(revisionRef).pipe(Stream.map((revision) => ({ revision }))),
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

export const layer = Layer.effect(MemoryVaultService, make);
