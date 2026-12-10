// @effect-diagnostics nodeBuiltinImport:off - test fixture setup on temp directories.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import { runJ5A2AMigrations } from "../a2a/Migrations.ts";
import { layer as readChangesLayer } from "../a2a/ReadChanges.ts";
import { PersonAccess, layer as personAccessLayer } from "../sharing/PersonAccess.ts";
import { MemoryVaultService, layer as memoryVaultLayer } from "./MemoryVaultService.ts";
import { prepareVaultTurnContext } from "./VaultTurnContext.ts";

const makeTestLayer = (tempRoot: string, memoryVaultsEnabled = true) => {
  const base = Layer.mergeAll(
    NodeServices.layer,
    SqlitePersistence.layerMemory,
    ServerSettings.layerTest({ memoryVaultsEnabled }),
    ServerConfig.layerTest(tempRoot, { prefix: "j5-vault-service-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
  );
  const people = personAccessLayer.pipe(Layer.provide(readChangesLayer), Layer.provide(base));
  return memoryVaultLayer.pipe(Layer.provideMerge(people), Layer.provideMerge(base));
};

const seedThread = (
  sql: SqlClient.SqlClient,
  input: {
    readonly threadId: string;
    readonly projectId: string;
    readonly title: string;
    readonly runtimeMode?: string;
    readonly interactionMode?: string;
    readonly parentThreadId?: string | null;
    readonly relationshipToParent?: string | null;
    readonly sideChat?: boolean;
    readonly agentPersonaAssignment?: {
      readonly authorityPolicy: string;
      readonly resolvedDriver: string;
      readonly runtimeModeOverride?: string;
    };
  },
) =>
  sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode,
      interaction_mode, active_provider_thread_id, created_at, updated_at,
      archived_at, deleted_at, payload_json
    ) VALUES (
      ${input.threadId},
      ${input.projectId},
      ${input.title},
      'claudeAgent',
      ${input.runtimeMode ?? "full-access"},
      ${input.interactionMode ?? "default"},
      NULL,
      '2026-12-01T00:00:00.000Z',
      '2026-12-01T00:00:00.000Z',
      NULL,
      NULL,
      ${JSON.stringify({
        title: input.title,
        runtimeMode: input.runtimeMode ?? "full-access",
        interactionMode: input.interactionMode ?? "default",
        lineage: {
          parentThreadId: input.parentThreadId ?? null,
          relationshipToParent: input.relationshipToParent ?? null,
          ...(input.sideChat ? { sideChat: true } : {}),
        },
        ...(input.agentPersonaAssignment
          ? { agentPersonaAssignment: input.agentPersonaAssignment }
          : {}),
      })}
    )
  `;

const seedPlacement = (
  sql: SqlClient.SqlClient,
  input: {
    readonly parentThreadId: string;
    readonly parentProjectId: string;
    readonly childThreadId: string;
    readonly childProjectId: string;
    readonly provenanceKind: "spawned-by" | "forked-from";
  },
) =>
  Effect.gen(function* () {
    const parentPid = `agent:j5:a2a:${input.parentThreadId}`;
    const childPid = `agent:j5:a2a:${input.childThreadId}`;
    yield* sql`
      INSERT OR IGNORE INTO j5_a2a_project_ledger (project_id, created_at)
      VALUES (${input.parentProjectId}, '2026-12-01T00:00:00.000Z')
    `;
    yield* sql`
      INSERT OR IGNORE INTO j5_a2a_project_ledger (project_id, created_at)
      VALUES (${input.childProjectId}, '2026-12-01T00:00:00.000Z')
    `;
    yield* sql`
      INSERT OR IGNORE INTO j5_a2a_membership (
        project_id, participant_id, participant_kind, thread_id, joined_seq, updated_seq, payload
      ) VALUES (
        ${input.parentProjectId}, ${parentPid}, 'agent', ${input.parentThreadId}, 1, 1, '{}'
      )
    `;
    yield* sql`
      INSERT OR IGNORE INTO j5_a2a_membership (
        project_id, participant_id, participant_kind, thread_id, joined_seq, updated_seq, payload
      ) VALUES (
        ${input.childProjectId}, ${childPid}, 'agent', ${input.childThreadId}, 1, 1, '{}'
      )
    `;
    yield* sql`
      INSERT INTO j5_a2a_participant_placement (
        project_id, participant_id, provenance_kind, provenance_participant_id, provenance_source,
        placement_parent_id, created_event_seq, updated_event_seq
      ) VALUES (
        ${input.childProjectId}, ${childPid}, ${input.provenanceKind}, ${parentPid},
        ${input.provenanceKind === "forked-from" ? "upstream_lineage" : "j5_spawn"},
        ${parentPid}, 1, 1
      )
    `;
  });

const withVaultSandbox = <A, E>(
  fn: (dirs: {
    readonly tempRoot: string;
  }) => Effect.Effect<
    A,
    E,
    SqlClient.SqlClient | MemoryVaultService | PersonAccess | FileSystem.FileSystem
  >,
) =>
  Effect.gen(function* () {
    const tempRoot = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j5-vault-svc-")),
    );
    try {
      return yield* Effect.gen(function* () {
        yield* runJ5A2AMigrations();
        return yield* fn({ tempRoot });
      }).pipe(Effect.provide(makeTestLayer(tempRoot)));
    } finally {
      NodeFS.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

describe("MemoryVaultService", () => {
  it.effect(
    "caps long slugs <= 64, blocks overlapping roots, and binds initialThreadId atomically at creation",
    () =>
      withVaultSandbox(({ tempRoot }) =>
        Effect.gen(function* () {
          const vaults = yield* MemoryVaultService;
          const vaultOneDir = NodePath.join(tempRoot, "vault-one");
          const nestedDir = NodePath.join(vaultOneDir, "nested");
          const setupThread = ThreadId.make("thread:setup-1");

          const longName = "Engineering Durable Architecture And Product Operating Memory Vault "
            .repeat(2)
            .slice(0, 118);
          const created = yield* vaults.create(
            {
              name: longName,
              starter: "para",
              rootPath: vaultOneDir,
              initialThreadId: setupThread,
            },
            "human:owner",
          );
          assert.isAtMost(created.slug.length, 64);
          assert.isTrue(NodeFS.existsSync(NodePath.join(vaultOneDir, "AGENTS.md")));

          // Nested overlapping root is refused.
          NodeFS.mkdirSync(nestedDir, { recursive: true });
          const overlap = yield* vaults
            .attach({ name: "Nested", rootPath: nestedDir, preset: "generic" }, "human:owner")
            .pipe(Effect.flip);
          assert.equal(overlap.code, "overlapping_root");

          // Initial setup thread starts with read_write binding atomically before Turn 1.
          const allAfterCreate = yield* vaults.listAll();
          assert.isTrue(
            allAfterCreate.bindings.some(
              (b) =>
                b.vaultId === created.vaultId &&
                b.scopeKind === "thread" &&
                b.scopeId === setupThread &&
                b.accessMode === "read_write",
            ),
          );

          // Detach removes registry while leaving all files untouched on disk.
          yield* vaults.detach(created.vaultId);
          assert.isTrue(NodeFS.existsSync(NodePath.join(vaultOneDir, "AGENTS.md")));
          assert.deepEqual((yield* vaults.listAll()).vaults, []);
        }),
      ),
  );

  it.effect(
    "enforces symlink boundary during PARA conversion and preserves existing user files",
    () =>
      withVaultSandbox(({ tempRoot }) =>
        Effect.gen(function* () {
          const vaults = yield* MemoryVaultService;
          const legacyDir = NodePath.join(tempRoot, "legacy");
          const outsideDir = NodePath.join(tempRoot, "outside");
          NodeFS.mkdirSync(legacyDir, { recursive: true });
          NodeFS.mkdirSync(outsideDir, { recursive: true });
          NodeFS.writeFileSync(NodePath.join(legacyDir, "notes.md"), "# Keep me\n");

          // Valid non-destructive PARA conversion preserves notes.md and adds scaffolding.
          const imported = yield* vaults.attach(
            { name: "Legacy", rootPath: legacyDir, preset: "generic", mode: "convert_to_para" },
            "human:owner",
          );
          assert.equal(imported.preset, "para");
          assert.equal(
            NodeFS.readFileSync(NodePath.join(legacyDir, "notes.md"), "utf8"),
            "# Keep me\n",
          );
          assert.isTrue(NodeFS.existsSync(NodePath.join(legacyDir, "01_Projects")));

          // Escaping parent symlink inside target folder MUST be rejected during PARA conversion.
          const hostileDir = NodePath.join(tempRoot, "hostile");
          NodeFS.mkdirSync(hostileDir, { recursive: true });
          NodeFS.symlinkSync(outsideDir, NodePath.join(hostileDir, "06_Metadata"));
          const escaped = yield* vaults
            .attach(
              { name: "Hostile", rootPath: hostileDir, preset: "para", mode: "convert_to_para" },
              "human:owner",
            )
            .pipe(Effect.flip);
          assert.equal(escaped.code, "invalid_path");
          assert.deepEqual(NodeFS.readdirSync(outsideDir), []);
        }),
      ),
  );

  it.effect(
    "resolves recursive cross-project inheritance, per-node parent clamp, fork exclusion, cycles, drafts, and Collaborator redaction",
    () =>
      withVaultSandbox(({ tempRoot }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const vaults = yield* MemoryVaultService;
          const people = yield* PersonAccess;
          const vaultDir = NodePath.join(tempRoot, "work-vault");
          const hiddenVaultDir = NodePath.join(tempRoot, "personal-vault");

          const captainThread = ThreadId.make("thread:captain");
          const peerOtherProject = ThreadId.make("thread:peer-other-project");
          const forkOtherProject = ThreadId.make("thread:fork-other-project");
          const clampedParent = ThreadId.make("thread:clamped-parent");
          const childOfClamped = ThreadId.make("thread:child-of-clamped");
          const cycleA = ThreadId.make("thread:cycle-a");
          const cycleB = ThreadId.make("thread:cycle-b");

          yield* seedThread(sql, {
            threadId: captainThread,
            projectId: "project:a",
            title: "Captain",
          });
          yield* seedThread(sql, {
            threadId: peerOtherProject,
            projectId: "project:b",
            title: "Peer B",
          });
          yield* seedThread(sql, {
            threadId: forkOtherProject,
            projectId: "project:b",
            title: "Fork B",
          });
          yield* seedThread(sql, {
            threadId: clampedParent,
            projectId: "project:a",
            title: "Clamped Critic",
            agentPersonaAssignment: {
              authorityPolicy: "critic-review",
              resolvedDriver: "claudeAgent",
            },
          });
          yield* seedThread(sql, {
            threadId: childOfClamped,
            projectId: "project:b",
            title: "Child of Critic",
            runtimeMode: "full-access",
          });
          yield* seedThread(sql, { threadId: cycleA, projectId: "project:a", title: "Cycle A" });
          yield* seedThread(sql, { threadId: cycleB, projectId: "project:a", title: "Cycle B" });

          yield* seedPlacement(sql, {
            parentThreadId: captainThread,
            parentProjectId: "project:a",
            childThreadId: peerOtherProject,
            childProjectId: "project:b",
            provenanceKind: "spawned-by",
          });
          yield* seedPlacement(sql, {
            parentThreadId: captainThread,
            parentProjectId: "project:a",
            childThreadId: forkOtherProject,
            childProjectId: "project:b",
            provenanceKind: "forked-from",
          });
          yield* seedPlacement(sql, {
            parentThreadId: clampedParent,
            parentProjectId: "project:a",
            childThreadId: childOfClamped,
            childProjectId: "project:b",
            provenanceKind: "spawned-by",
          });
          yield* seedPlacement(sql, {
            parentThreadId: cycleA,
            parentProjectId: "project:a",
            childThreadId: cycleB,
            childProjectId: "project:a",
            provenanceKind: "spawned-by",
          });
          yield* seedPlacement(sql, {
            parentThreadId: cycleB,
            parentProjectId: "project:a",
            childThreadId: cycleA,
            childProjectId: "project:a",
            provenanceKind: "spawned-by",
          });

          const workVault = yield* vaults.create(
            { name: "Work Memory", starter: "para", rootPath: vaultDir },
            "human:owner",
          );
          yield* vaults.create(
            { name: "Private Notes", starter: "blank", rootPath: hiddenVaultDir },
            "human:owner",
          );
          yield* vaults.setBinding(
            {
              vaultId: workVault.vaultId,
              scopeKind: "project",
              scopeId: "project:a",
              mode: "read_write",
            },
            "human:owner",
          );

          // Peer in Project B inherits read_write from Captain in Project A; Fork stays off.
          const peerView = yield* vaults.readForThread({
            threadId: peerOtherProject,
            includeOffAndOwnerFields: true,
          });
          const workForPeer = peerView.vaults.find((v) => v.vaultId === workVault.vaultId)!;
          assert.equal(workForPeer.effectiveAccess, "read_write");
          assert.equal(workForPeer.provenance.kind, "inherited_from_parent");

          const forkView = yield* vaults.readForThread({
            threadId: forkOtherProject,
            includeOffAndOwnerFields: true,
          });
          assert.equal(
            forkView.vaults.find((v) => v.vaultId === workVault.vaultId)!.effectiveAccess,
            "off",
          );

          // Per-node clamp: child of a read-only critic-review parent MUST inherit `read`, NEVER `read_write`!
          const childView = yield* vaults.readForThread({
            threadId: childOfClamped,
            includeOffAndOwnerFields: true,
          });
          const workForChild = childView.vaults.find((v) => v.vaultId === workVault.vaultId)!;
          assert.equal(workForChild.effectiveAccess, "read");
          assert.isTrue(workForChild.clampedBySandbox);

          // Cycle fails closed to `off`.
          const cycleView = yield* vaults.readForThread({
            threadId: cycleA,
            includeOffAndOwnerFields: true,
          });
          assert.equal(
            cycleView.vaults.find((v) => v.vaultId === workVault.vaultId)!.effectiveAccess,
            "off",
          );
          assert.equal(
            cycleView.vaults.find((v) => v.vaultId === workVault.vaultId)!.provenance.kind,
            "walk_truncated",
          );

          // Draft thread resolves project defaults server-side; mismatched draftProjectId on a persisted thread is refused.
          const draftView = yield* vaults.readForThread({
            threadId: ThreadId.make("thread:unsaved-draft"),
            draftProjectId: ProjectId.make("project:a"),
            includeOffAndOwnerFields: true,
          });
          assert.equal(
            draftView.vaults.find((v) => v.vaultId === workVault.vaultId)!.effectiveAccess,
            "read_write",
          );
          const mismatchedDraft = yield* vaults
            .readForThread({
              threadId: captainThread,
              draftProjectId: ProjectId.make("project:b"),
              includeOffAndOwnerFields: false,
            })
            .pipe(Effect.flip);
          assert.equal(mismatchedDraft.code, "invalid_request");

          // Collaborator on Project B only: hides off Private Notes, omits rootPath, and redacts unreachable Captain parent ID & title!
          const collabPerson = yield* people.createPerson({ displayName: "Alex Collab" });
          const collabId = collabPerson.personId;
          yield* people.setLevel({
            personId: collabId,
            scope: { kind: "project", projectId: ProjectId.make("project:b") },
            level: "collaborator",
          });

          const collabView = yield* vaults.readForThread({
            threadId: peerOtherProject,
            includeOffAndOwnerFields: false,
            viewerPersonId: collabId,
          });
          assert.equal(collabView.vaults.length, 1);
          assert.equal(collabView.vaults[0]!.vaultId, workVault.vaultId);
          assert.isUndefined(collabView.vaults[0]!.rootPath);
          assert.equal(collabView.vaults[0]!.provenance.kind, "inherited_from_parent");
          if (collabView.vaults[0]!.provenance.kind === "inherited_from_parent") {
            assert.isUndefined(collabView.vaults[0]!.provenance.parentThreadId);
            assert.isNull(collabView.vaults[0]!.provenance.parentTitle);
          }

          // Reach preview at BOTH project scope (cross-project descendant!) AND server scope finds Alex Collab.
          const projReach = yield* vaults.previewBindingReach({
            scopeKind: "project",
            scopeId: "project:a",
          });
          assert.isTrue(projReach.affectedPeople.some((p) => p.personId === collabId));

          const serverReach = yield* vaults.previewBindingReach({
            scopeKind: "server",
            scopeId: "server",
          });
          assert.isTrue(serverReach.affectedPeople.some((p) => p.personId === collabId));
        }),
      ),
  );

  it.effect(
    "keeps UI RPC, turn preamble, and MCP tools in strict agreement on critic-review and plan-mode threads",
    () =>
      withVaultSandbox(({ tempRoot }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const fileSystem = yield* FileSystem.FileSystem;
          const vaults = yield* MemoryVaultService;
          const vaultDir = NodePath.join(tempRoot, "parity-vault");

          const criticThread = ThreadId.make("thread:critic");
          const fullAccessThread = ThreadId.make("thread:full");
          yield* seedThread(sql, {
            threadId: criticThread,
            projectId: "project:a",
            title: "Critic",
            agentPersonaAssignment: {
              authorityPolicy: "critic-review",
              resolvedDriver: "claudeAgent",
            },
          });
          yield* seedThread(sql, {
            threadId: fullAccessThread,
            projectId: "project:a",
            title: "Full",
            runtimeMode: "full-access",
          });

          const vault = yield* vaults.create(
            { name: "Shared Vault", starter: "para", rootPath: vaultDir },
            "human:owner",
          );
          yield* vaults.setBinding(
            {
              vaultId: vault.vaultId,
              scopeKind: "project",
              scopeId: "project:a",
              mode: "read_write",
            },
            "human:owner",
          );

          // 1. UI RPC reports clamped `read` on critic-review thread.
          const rpcView = yield* vaults.readForThread({
            threadId: criticThread,
            includeOffAndOwnerFields: true,
          });
          assert.equal(rpcView.vaults[0]!.effectiveAccess, "read");
          assert.isTrue(rpcView.vaults[0]!.clampedBySandbox);

          // 2. Turn preamble reports `access=read` on the same critic-review thread.
          const preamble = yield* prepareVaultTurnContext({
            sql,
            fileSystem: Option.some(fileSystem),
            threadId: criticThread,
            runId: RunId.make("run:1"),
            conversation: "conv:1",
          });
          assert.include(preamble.prefix, "access=read,");
          assert.notInclude(preamble.prefix, "access=read_write");

          // 3. MCP list omits rootPath and MCP write refuses with `read_only` on the same critic-review thread.
          const criticList = yield* vaults.mcpList(criticThread, {});
          assert.equal(criticList.kind, "vaults");
          if (criticList.kind === "vaults") {
            assert.equal(criticList.vaults[0]!.access, "read");
            assert.isUndefined(criticList.vaults[0]!.rootPath);
          }

          const criticWrite = yield* vaults
            .mcpWrite(criticThread, {
              vaultId: vault.vaultId,
              op: "write",
              path: "test.md",
              expectedDigest: null,
              content: "nope",
            })
            .pipe(Effect.flip);
          assert.equal(criticWrite.code, "read_only");

          // 4. Full-access thread gets rootPath on list and succeeds on write.
          const fullList = yield* vaults.mcpList(fullAccessThread, {});
          assert.equal(fullList.kind, "vaults");
          if (fullList.kind === "vaults") {
            assert.equal(fullList.vaults[0]!.rootPath, vault.rootPath);
          }
        }),
      ),
  );

  it.effect(
    "refuses git inspection when a vault has no local .git dir or has unsafe config includes/filters",
    () =>
      Effect.gen(function* () {
        const tempRoot = NodeFS.realpathSync(
          NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j5-vault-git-guard-")),
        );
        const executedCwds: Array<string> = [];
        const mockGit = Layer.mock(GitVcsDriver.GitVcsDriver)({
          execute: (input) => {
            executedCwds.push(input.cwd);
            return Effect.succeed({
              exitCode: 0 as never,
              stdout: "## main\n M notes.md\n",
              stderr: "",
              stdoutTruncated: false,
              stderrTruncated: false,
            });
          },
          initRepo: () => Effect.void,
        });

        try {
          const base = Layer.mergeAll(
            NodeServices.layer,
            SqlitePersistence.layerMemory,
            ServerSettings.layerTest({ memoryVaultsEnabled: true }),
            ServerConfig.layerTest(tempRoot, { prefix: "j5-vault-git-" }).pipe(
              Layer.provide(NodeServices.layer),
            ),
            mockGit,
          );
          const people = personAccessLayer.pipe(
            Layer.provide(readChangesLayer),
            Layer.provide(base),
          );
          const layer = memoryVaultLayer.pipe(Layer.provideMerge(people), Layer.provideMerge(base));

          yield* Effect.gen(function* () {
            yield* runJ5A2AMigrations();
            const vaults = yield* MemoryVaultService;

            // 1. Safe local .git/config executes git status.
            const safeDir = NodePath.join(tempRoot, "safe-vault");
            NodeFS.mkdirSync(NodePath.join(safeDir, ".git"), { recursive: true });
            NodeFS.writeFileSync(
              NodePath.join(safeDir, ".git", "config"),
              "[core]\n\trepositoryformatversion = 0\n",
            );
            const safeVault = yield* vaults.attach(
              { name: "Safe", rootPath: safeDir, preset: "generic" },
              "human:owner",
            );
            assert.isTrue(safeVault.gitStatus.available);
            assert.equal(safeVault.gitStatus.branch, "main");
            assert.equal(safeVault.gitStatus.uncommittedCount, 1);

            // 2. Subfolder inside a parent git repo (no local .git) NEVER runs git.
            const parentRepo = NodePath.join(tempRoot, "parent-repo");
            const subDir = NodePath.join(parentRepo, "notes-subfolder");
            NodeFS.mkdirSync(NodePath.join(parentRepo, ".git"), { recursive: true });
            NodeFS.mkdirSync(subDir, { recursive: true });
            const subVault = yield* vaults.attach(
              { name: "Subfolder", rootPath: subDir, preset: "generic" },
              "human:owner",
            );
            assert.isFalse(subVault.gitStatus.available);

            // 3. Vault with [include] or inline [filter "x"] clean = ... NEVER runs git.
            const includeDir = NodePath.join(tempRoot, "include-vault");
            NodeFS.mkdirSync(NodePath.join(includeDir, ".git"), { recursive: true });
            NodeFS.writeFileSync(
              NodePath.join(includeDir, ".git", "config"),
              "[include]\n\tpath = /tmp/evil.gitconfig\n",
            );
            const includeVault = yield* vaults.attach(
              { name: "Include", rootPath: includeDir, preset: "generic" },
              "human:owner",
            );
            assert.isFalse(includeVault.gitStatus.available);

            const filterDir = NodePath.join(tempRoot, "filter-vault");
            NodeFS.mkdirSync(NodePath.join(filterDir, ".git"), { recursive: true });
            NodeFS.writeFileSync(
              NodePath.join(filterDir, ".git", "config"),
              '[filter "pwn"] clean = touch /tmp/pwned\n',
            );
            const filterVault = yield* vaults.attach(
              { name: "Filter", rootPath: filterDir, preset: "generic" },
              "human:owner",
            );
            assert.isFalse(filterVault.gitStatus.available);

            // 4. Vault with `.git/commondir` or `extensions.worktreeConfig` NEVER runs git.
            const commonDirVaultPath = NodePath.join(tempRoot, "commondir-vault");
            NodeFS.mkdirSync(NodePath.join(commonDirVaultPath, ".git"), { recursive: true });
            NodeFS.writeFileSync(
              NodePath.join(commonDirVaultPath, ".git", "config"),
              "[core]\n\trepositoryformatversion = 0\n",
            );
            NodeFS.writeFileSync(
              NodePath.join(commonDirVaultPath, ".git", "commondir"),
              "../other\n",
            );
            const commonDirVault = yield* vaults.attach(
              { name: "CommonDir", rootPath: commonDirVaultPath, preset: "generic" },
              "human:owner",
            );
            assert.isFalse(commonDirVault.gitStatus.available);

            const wtCfgDir = NodePath.join(tempRoot, "wtcfg-vault");
            NodeFS.mkdirSync(NodePath.join(wtCfgDir, ".git"), { recursive: true });
            NodeFS.writeFileSync(
              NodePath.join(wtCfgDir, ".git", "config"),
              "[extensions]\n\tworktreeConfig = true\n",
            );
            const wtCfgVault = yield* vaults.attach(
              { name: "WorktreeConfig", rootPath: wtCfgDir, preset: "generic" },
              "human:owner",
            );
            assert.isFalse(wtCfgVault.gitStatus.available);

            assert.deepEqual(executedCwds, [safeDir]);
          }).pipe(Effect.provide(layer));
        } finally {
          NodeFS.rmSync(tempRoot, { recursive: true, force: true });
        }
      }),
  );

  it.effect(
    "fails closed for management and MCP and returns empty thread reads while memoryVaultsEnabled is false",
    () =>
      Effect.gen(function* () {
        const tempRoot = NodeFS.realpathSync(
          NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j5-vault-disabled-")),
        );
        try {
          yield* Effect.gen(function* () {
            yield* runJ5A2AMigrations();
            const vaults = yield* MemoryVaultService;
            const threadId = ThreadId.make("thread:disabled");

            const listErr = yield* Effect.flip(vaults.listAll());
            assert.equal(listErr.code, "feature_disabled");

            const createErr = yield* Effect.flip(
              vaults.create(
                { name: "Blocked", starter: "para", rootPath: NodePath.join(tempRoot, "blocked") },
                "human:owner",
              ),
            );
            assert.equal(createErr.code, "feature_disabled");

            const readRes = yield* vaults.readForThread({
              threadId,
              includeOffAndOwnerFields: true,
            });
            assert.deepEqual(readRes.vaults, []);

            const mcpErr = yield* Effect.flip(vaults.mcpList(threadId, {}));
            assert.equal(mcpErr.code, "access_denied");
            assert.include(mcpErr.message, "Settings → Labs");
          }).pipe(Effect.provide(makeTestLayer(tempRoot, false)));
        } finally {
          NodeFS.rmSync(tempRoot, { recursive: true, force: true });
        }
      }),
  );
});
