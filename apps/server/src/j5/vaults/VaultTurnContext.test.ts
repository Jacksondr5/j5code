// @effect-diagnostics nodeBuiltinImport:off - temp folder fixture for missing-path check.
import { assert, describe, it } from "@effect/vitest";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { RunId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import { runJ5A2AMigrations } from "../a2a/Migrations.ts";
import { layer as readChangesLayer } from "../a2a/ReadChanges.ts";
import { layer as personAccessLayer } from "../sharing/PersonAccess.ts";
import { MemoryVaultService, layer as memoryVaultLayer } from "./MemoryVaultService.ts";
import { hasVaultTurnContextWork, prepareVaultTurnContext } from "./VaultTurnContext.ts";

const makeTestLayer = (tempRoot: string) => {
  const base = Layer.mergeAll(
    NodeServices.layer,
    SqlitePersistence.layerMemory,
    ServerConfig.layerTest(tempRoot, { prefix: "j5-vault-turn-ctx-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
  );
  const people = personAccessLayer.pipe(Layer.provide(readChangesLayer), Layer.provide(base));
  return memoryVaultLayer.pipe(Layer.provideMerge(people), Layer.provideMerge(base));
};

describe("VaultTurnContext", () => {
  it.effect(
    "skips 0-vault threads, preserves cache when unchanged, sends last-vault revocation, preserves main receipt across scheduled runs, and re-injects with distinct ID after compaction",
    () => {
      const tempBase = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j5-vault-turn-"));
      const vaultDir = NodePath.join(tempBase, "work-vault");

      return Effect.gen(function* () {
        yield* runJ5A2AMigrations();
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        const vaults = yield* MemoryVaultService;

        const threadId = ThreadId.make("thread:main");
        const run1 = RunId.make("run:1");
        yield* sql`
          INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode,
            interaction_mode, active_provider_thread_id, created_at, updated_at,
            archived_at, deleted_at, payload_json
          ) VALUES (
            ${threadId}, 'project:work', 'Main', 'codex', 'full-access', 'default',
            NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', NULL, NULL,
            '{"title":"Main","creationSource":"web","lineage":{"parentThreadId":null,"relationshipToParent":null}}'
          )
        `;

        // 0 vaults & 0 bindings -> fast path returns false and no-op prefix.
        assert.isFalse(yield* hasVaultTurnContextWork(sql, threadId));
        const empty = yield* prepareVaultTurnContext({
          sql,
          fileSystem: Option.some(fs),
          threadId,
          runId: run1,
          conversation: "conv:main",
        });
        assert.equal(empty.prefix, "");
        assert.isNull(empty.record);

        // Create and activate a vault on the thread.
        const vault = yield* vaults.create(
          {
            name: "Work Memory",
            description: "Engineering synthesis",
            starter: "para",
            rootPath: vaultDir,
          },
          "human:owner",
        );
        yield* vaults.setBinding(
          { vaultId: vault.vaultId, scopeKind: "thread", scopeId: threadId, mode: "read_write" },
          "human:owner",
        );
        assert.isTrue(yield* hasVaultTurnContextWork(sql, threadId));

        // Turn 1 injects active vault context; without commit, a retry gets the same block.
        const first = yield* prepareVaultTurnContext({
          sql,
          fileSystem: Option.some(fs),
          threadId,
          runId: run1,
          conversation: "conv:main",
        });
        assert.include(first.prefix, "<j5_memory_vault_context>");
        assert.include(first.prefix, "status: active");
        assert.include(first.prefix, "Work Memory");
        assert.notInclude(first.prefix, vaultDir); // Never leak host rootPath!
        assert.isNotNull(first.record);
        yield* first.commit;

        // Turn 2 with unchanged bindings and no compaction -> cache-preserving no-op.
        const second = yield* prepareVaultTurnContext({
          sql,
          fileSystem: Option.some(fs),
          threadId,
          runId: RunId.make("run:2"),
          conversation: "conv:main",
        });
        assert.equal(second.prefix, "");
        assert.isNull(second.record);

        // Record a completed compaction -> Turn 3 automatically re-injects with a NEW deterministic record ID!
        yield* sql`
          INSERT INTO orchestration_v2_projection_turn_items (
            turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json
          ) VALUES (
            'item:compact-1', ${threadId}, ${run1}, 10, 'compaction', 'completed',
            '2026-12-01T00:05:00.000Z',
            '{"type":"compaction","status":"completed"}'
          )
        `;
        const postCompact = yield* prepareVaultTurnContext({
          sql,
          fileSystem: Option.some(fs),
          threadId,
          runId: RunId.make("run:3"),
          conversation: "conv:main",
        });
        assert.include(postCompact.prefix, "Work Memory");
        assert.isNotNull(postCompact.record);
        assert.notEqual(postCompact.record!.messageId, first.record!.messageId);
        yield* postCompact.commit;

        // Revoke the last vault -> a scheduled side conversation does NOT erase main's receipt!
        yield* vaults.setBinding(
          { vaultId: vault.vaultId, scopeKind: "thread", scopeId: threadId, mode: "off" },
          "human:owner",
        );
        const schedSide = yield* prepareVaultTurnContext({
          sql,
          fileSystem: Option.some(fs),
          threadId,
          runId: RunId.make("run:sched"),
          conversation: "conv:scheduled-fresh",
        });
        assert.equal(schedSide.prefix, "");
        yield* schedSide.commit;

        // Main conversation STILL receives the explicit last-vault revocation notice!
        const revoked = yield* prepareVaultTurnContext({
          sql,
          fileSystem: Option.some(fs),
          threadId,
          runId: RunId.make("run:4"),
          conversation: "conv:main",
        });
        assert.include(revoked.prefix, "status: revoked");
        assert.isNotNull(revoked.record);
        yield* revoked.commit;

        // Turn 5 after revocation committed -> back to zero-cost no-op!
        const afterRevoked = yield* prepareVaultTurnContext({
          sql,
          fileSystem: Option.some(fs),
          threadId,
          runId: RunId.make("run:5"),
          conversation: "conv:main",
        });
        assert.equal(afterRevoked.prefix, "");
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
