// @effect-diagnostics nodeBuiltinImport:off - test fixture setup on temp directories.
import { assert, describe, it } from "@effect/vitest";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import { runJ5A2AMigrations } from "../a2a/Migrations.ts";
import { ParticipantId } from "../a2a/contracts.ts";
import { layer as readChangesLayer } from "../a2a/ReadChanges.ts";
import { PersonAccess, layer as personAccessLayer } from "../sharing/PersonAccess.ts";
import { MemoryVaultService, layer as memoryVaultLayer } from "./MemoryVaultService.ts";

const makeTestLayer = (tempRoot: string) => {
  const base = Layer.mergeAll(
    NodeServices.layer,
    SqlitePersistence.layerMemory,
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
    readonly creationSource?: string;
    readonly parentThreadId?: string | null;
    readonly relationshipToParent?: string | null;
    readonly sideChat?: boolean;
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
      'codex',
      'full-access',
      'default',
      NULL,
      '2026-12-01T00:00:00.000Z',
      '2026-12-01T00:00:00.000Z',
      NULL,
      NULL,
      ${JSON.stringify({
        title: input.title,
        creationSource: input.creationSource ?? "web",
        lineage: {
          parentThreadId: input.parentThreadId ?? null,
          relationshipToParent: input.relationshipToParent ?? null,
          ...(input.sideChat ? { sideChat: true } : {}),
        },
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

describe("MemoryVaultService", () => {
  it.effect(
    "enforces root safety, detach-only non-destruction, recursive cross-project inheritance, fork exclusion, and live revocation",
    () => {
      const tempBase = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j5-vault-svc-"));
      const vaultOneDir = NodePath.join(tempBase, "vault-one");
      const vaultTwoDir = NodePath.join(tempBase, "vault-two");
      const nestedDir = NodePath.join(vaultOneDir, "nested");

      return Effect.gen(function* () {
        yield* runJ5A2AMigrations();
        const sql = yield* SqlClient.SqlClient;
        const vaults = yield* MemoryVaultService;

        // Reject protected roots (`/` and `~/.ssh`) and enclosing roots (`~`).
        const rootErr = yield* vaults
          .attach({ name: "Bad Root", rootPath: "/", preset: "generic" }, "human:owner")
          .pipe(Effect.flip);
        assert.equal(rootErr.code, "invalid_path");

        const homeErr = yield* vaults
          .attach(
            { name: "Encloses Protected", rootPath: NodeOS.homedir(), preset: "generic" },
            "human:owner",
          )
          .pipe(Effect.flip);
        assert.equal(homeErr.code, "invalid_path");

        // Create Structured PARA vault with setup thread bound read_write before Turn 1.
        const setupThread = ThreadId.make("thread:setup");
        const captainThread = ThreadId.make("thread:captain");
        const peerOtherProject = ThreadId.make("thread:peer-project-b");
        const sideChatThread = ThreadId.make("thread:sidechat");
        const forkThread = ThreadId.make("thread:fork");
        const nativeSubagent = ThreadId.make("thread:provider:subagent");

        yield* seedThread(sql, {
          threadId: setupThread,
          projectId: "project:scratch",
          title: "Setup",
        });
        yield* seedThread(sql, {
          threadId: captainThread,
          projectId: "project:a",
          title: "Captain A",
        });
        yield* seedThread(sql, {
          threadId: peerOtherProject,
          projectId: "project:b",
          title: "Peer B",
        });
        yield* seedThread(sql, {
          threadId: sideChatThread,
          projectId: "project:a",
          title: "Side chat",
          parentThreadId: captainThread,
          sideChat: true,
        });
        yield* seedThread(sql, {
          threadId: forkThread,
          projectId: "project:b",
          title: "Fork B",
          parentThreadId: captainThread,
          relationshipToParent: "fork",
        });
        yield* seedThread(sql, {
          threadId: nativeSubagent,
          projectId: "project:a",
          title: "Native Subagent",
          creationSource: "provider",
          parentThreadId: captainThread,
          relationshipToParent: "subagent",
        });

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
          childThreadId: forkThread,
          childProjectId: "project:b",
          provenanceKind: "forked-from",
        });

        const v1 = yield* vaults.create(
          {
            name: "Engineering Memory",
            description: "Work synthesis",
            starter: "para",
            rootPath: vaultOneDir,
            setupThreadId: setupThread,
          },
          "human:owner",
        );
        assert.equal(v1.preset, "para");
        assert.equal(v1.setupThreadId, setupThread);
        assert.isTrue(NodeFS.existsSync(NodePath.join(vaultOneDir, "AGENTS.md")));

        // Overlapping nested root is refused.
        NodeFS.mkdirSync(nestedDir, { recursive: true });
        const overlap = yield* vaults
          .attach({ name: "Nested", rootPath: nestedDir, preset: "generic" }, "human:owner")
          .pipe(Effect.flip);
        assert.equal(overlap.code, "overlapping_root");

        // Dismissing setup clears setup_thread_id without deleting BOOTSTRAP.md on disk.
        const dismissed = yield* vaults.setSetupState({ vaultId: v1.vaultId, action: "dismiss" });
        assert.isNull(dismissed.setupThreadId);
        assert.isTrue(NodeFS.existsSync(NodePath.join(vaultOneDir, "BOOTSTRAP.md")));

        // Assigning a new setup thread binds read_write on that thread and restores setupThreadId.
        const assignedThread = ThreadId.make("thread:setup-reassigned");
        const assigned = yield* vaults.setSetupState(
          { vaultId: v1.vaultId, action: "assign", setupThreadId: assignedThread },
          "human:owner",
        );
        assert.equal(assigned.setupThreadId, assignedThread);
        const allAfterAssign = yield* vaults.listAll();
        assert.isTrue(
          allAfterAssign.bindings.some(
            (b) =>
              b.vaultId === v1.vaultId &&
              b.scopeKind === "thread" &&
              b.scopeId === assignedThread &&
              b.accessMode === "read_write",
          ),
        );
        yield* vaults.setSetupState({ vaultId: v1.vaultId, action: "finish" });

        // Enable vault on Project A (read_write), Project B stays off.
        yield* vaults.setBinding(
          { vaultId: v1.vaultId, scopeKind: "project", scopeId: "project:a", mode: "read_write" },
          "human:owner",
        );

        // Captain in Project A inherits read_write from project.
        const captainView = yield* vaults.readForThread({
          threadId: captainThread,
          readOnlySandbox: false,
          includeOffAndOwnerFields: true,
        });
        assert.equal(captainView.vaults[0]!.effectiveAccess, "read_write");
        assert.equal(captainView.vaults[0]!.provenance.kind, "inherited_from_project");

        // Peer Agent in Project B recursively inherits Captain's effective read_write!
        const peerView = yield* vaults.readForThread({
          threadId: peerOtherProject,
          readOnlySandbox: false,
          includeOffAndOwnerFields: true,
        });
        assert.equal(peerView.vaults[0]!.effectiveAccess, "read_write");
        assert.equal(peerView.vaults[0]!.provenance.kind, "inherited_from_parent");

        // Side chat inherits read_write from Captain.
        const sideChatView = yield* vaults.readForThread({
          threadId: sideChatThread,
          readOnlySandbox: false,
          includeOffAndOwnerFields: true,
        });
        assert.equal(sideChatView.vaults[0]!.effectiveAccess, "read_write");
        assert.equal(sideChatView.vaults[0]!.provenance.kind, "inherited_from_parent");

        // Ordinary fork in Project B does NOT inherit from Captain in Project A (stays off).
        const forkView = yield* vaults.readForThread({
          threadId: forkThread,
          readOnlySandbox: false,
          includeOffAndOwnerFields: true,
        });
        assert.equal(forkView.vaults[0]!.effectiveAccess, "off");

        // Observed provider-native Subagent flags followsParentSession = true.
        const subagentView = yield* vaults.readForThread({
          threadId: nativeSubagent,
          readOnlySandbox: false,
          includeOffAndOwnerFields: true,
        });
        assert.isTrue(subagentView.followsParentSession);

        // Read-only sandbox clamps read_write -> read and blocks mcpWrite.
        const clampedWrite = yield* vaults
          .mcpWrite(
            { threadId: peerOtherProject, readOnlySandbox: true, allowLocalRootPath: false },
            {
              vaultId: v1.vaultId,
              op: "write",
              path: "00_Inbox/blocked.md",
              content: "blocked",
              expectedDigest: null,
            },
          )
          .pipe(Effect.flip);
        assert.equal(clampedWrite.code, "read_only");

        // Local non-sandboxed read_write session gets rootPath in mcpList; sandboxed does not.
        const localList = yield* vaults.mcpList(
          { threadId: captainThread, readOnlySandbox: false, allowLocalRootPath: true },
          {},
        );
        assert.equal(localList.kind, "vaults");
        if (localList.kind === "vaults") {
          assert.equal(localList.vaults[0]!.rootPath, v1.rootPath);
        }
        const sandboxedList = yield* vaults.mcpList(
          { threadId: captainThread, readOnlySandbox: false, allowLocalRootPath: false },
          {},
        );
        if (sandboxedList.kind === "vaults") {
          assert.isUndefined(sandboxedList.vaults[0]!.rootPath);
        }

        // Collaborator read strips off vaults and rootPath.
        const v2 = yield* vaults.create(
          { name: "Personal Journal", starter: "blank", rootPath: vaultTwoDir },
          "human:owner",
        );
        const collabView = yield* vaults.readForThread({
          threadId: peerOtherProject,
          readOnlySandbox: false,
          includeOffAndOwnerFields: false,
        });
        assert.equal(collabView.vaults.length, 1);
        assert.equal(collabView.vaults[0]!.vaultId, v1.vaultId);
        assert.isUndefined(collabView.vaults[0]!.rootPath);

        // Live revocation on Peer B stops the very next MCP read immediately.
        yield* vaults.setBinding(
          { vaultId: v1.vaultId, scopeKind: "thread", scopeId: peerOtherProject, mode: "off" },
          "human:owner",
        );
        const revokedRead = yield* vaults
          .mcpRead(
            { threadId: peerOtherProject, readOnlySandbox: false, allowLocalRootPath: true },
            { vaultId: v1.vaultId, path: "AGENTS.md" },
          )
          .pipe(Effect.flip);
        assert.equal(revokedRead.code, "access_denied");

        // Descendant reach preview finds a collaborator who reaches only Project B (descendant Peer B).
        const people = yield* PersonAccess;
        const person = yield* people.createPerson({ displayName: "Teammate B" });
        yield* people.setLevel({
          personId: person.personId,
          scope: { kind: "project", projectId: ProjectId.make("project:b") },
          level: "collaborator",
        });
        const preview = yield* vaults.previewBindingReach({
          scopeKind: "thread",
          scopeId: captainThread,
        });
        assert.isAtLeast(preview.descendantCount, 1);
        assert.isTrue(
          preview.affectedPeople.some(
            (entry) => entry.personId === person.personId && entry.via === "descendant",
          ),
        );

        // Cyclic ancestry fails closed (`off`, `walk_truncated`).
        const cycA = ThreadId.make("thread:cyc-a");
        const cycB = ThreadId.make("thread:cyc-b");
        yield* seedThread(sql, {
          threadId: cycA,
          projectId: "project:a",
          title: "Cycle A",
          parentThreadId: cycB,
          relationshipToParent: "subagent",
        });
        yield* seedThread(sql, {
          threadId: cycB,
          projectId: "project:a",
          title: "Cycle B",
          parentThreadId: cycA,
          relationshipToParent: "subagent",
        });
        const cycView = yield* vaults.readForThread({
          threadId: cycA,
          readOnlySandbox: false,
          includeOffAndOwnerFields: true,
        });
        assert.equal(cycView.vaults[0]!.effectiveAccess, "off");
        assert.equal(cycView.vaults[0]!.provenance.kind, "walk_truncated");

        // Detach removes registry record while preserving files on disk; re-attaching with convert_to_para adds PARA folders without overwriting existing files.
        NodeFS.writeFileSync(
          NodePath.join(vaultTwoDir, "AGENTS.md"),
          "# Existing Custom Contract\n",
        );
        yield* vaults.detach(v2.vaultId);
        assert.isTrue(NodeFS.existsSync(NodePath.join(vaultTwoDir, "AGENTS.md")));
        const reattached = yield* vaults.attach(
          {
            name: "Personal Journal Migrated",
            rootPath: vaultTwoDir,
            preset: "generic",
            mode: "convert_to_para",
            setupThreadId: setupThread,
          },
          ParticipantId.make("human:owner"),
        );
        assert.equal(reattached.rootPath, v2.rootPath);
        assert.equal(reattached.preset, "para");
        assert.equal(reattached.setupThreadId, setupThread);
        assert.equal(
          NodeFS.readFileSync(NodePath.join(vaultTwoDir, "AGENTS.md"), "utf8"),
          "# Existing Custom Contract\n",
        );
        assert.isTrue(NodeFS.existsSync(NodePath.join(vaultTwoDir, "01_Projects")));
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(tempBase, { recursive: true, force: true });
          }),
        ),
        Effect.provide(makeTestLayer(tempBase)),
      );
    },
  );
});
