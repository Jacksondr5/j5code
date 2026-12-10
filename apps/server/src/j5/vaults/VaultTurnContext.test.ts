// @effect-diagnostics nodeBuiltinImport:off - test fixture setup on temp directories.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { RunId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import { runJ5A2AMigrations } from "../a2a/Migrations.ts";
import { hasVaultTurnContextWork, prepareVaultTurnContext } from "./VaultTurnContext.ts";

const testLayer = Layer.mergeAll(NodeServices.layer, SqlitePersistence.layerMemory);

const seedThreadRow = (
  sql: SqlClient.SqlClient,
  threadId: string,
  projectId: string,
  runtimeMode = "full-access",
) =>
  sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode,
      interaction_mode, active_provider_thread_id, created_at, updated_at,
      archived_at, deleted_at, payload_json
    ) VALUES (
      ${threadId}, ${projectId}, 'Thread', 'claudeAgent', ${runtimeMode}, 'default', NULL,
      '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', NULL, NULL,
      ${JSON.stringify({ title: "Thread", runtimeMode, interactionMode: "default" })}
    )
  `;

describe("VaultTurnContext", () => {
  it.effect(
    "keeps unrelated zero-vault threads on the fast path even when another thread has a binding",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runJ5A2AMigrations();

        const boundThread = ThreadId.make("thread:bound");
        const unrelatedThread = ThreadId.make("thread:unrelated");
        yield* seedThreadRow(sql, boundThread, "proj:a");
        yield* seedThreadRow(sql, unrelatedThread, "proj:b");

        assert.isFalse(yield* hasVaultTurnContextWork(sql, unrelatedThread));

        yield* sql`
        INSERT INTO j5_memory_vault (
          vault_id, slug, name, description, root_path, preset,
          created_by_person_id, last_doctor_json, last_doctor_at,
          created_at, updated_at
        ) VALUES (
          'vault:1', 'work', 'Work', '', '/tmp/vault-1', 'para',
          'human:owner', NULL, NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'
        )
      `;
        yield* sql`
        INSERT INTO j5_memory_vault_binding (
          vault_id, scope_kind, scope_id, access_mode, updated_by_person_id, updated_at
        ) VALUES (
          'vault:1', 'thread', ${boundThread}, 'read_write', 'human:owner', '2026-12-01T00:00:00.000Z'
        )
      `;

        assert.isTrue(yield* hasVaultTurnContextWork(sql, boundThread));
        assert.isFalse(yield* hasVaultTurnContextWork(sql, unrelatedThread));
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "preserves cache across unchanged turns, gives repeated revocations distinct IDs, and re-injects after compaction",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const fileSystem = yield* FileSystem.FileSystem;
        yield* runJ5A2AMigrations();

        const vaultDir = NodeFS.realpathSync(
          NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j5-vault-ctx-")),
        );
        try {
          const threadId = ThreadId.make("thread:work");
          yield* seedThreadRow(sql, threadId, "proj:1");
          yield* sql`
          INSERT INTO j5_memory_vault (
            vault_id, slug, name, description, root_path, preset,
            created_by_person_id, last_doctor_json, last_doctor_at,
            created_at, updated_at
          ) VALUES (
            'vault:1', 'work', 'Work Memory', 'Team decisions', ${vaultDir}, 'para',
            'human:owner', NULL, NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'
          )
        `;
          yield* sql`
          INSERT INTO j5_memory_vault_binding (
            vault_id, scope_kind, scope_id, access_mode, updated_by_person_id, updated_at
          ) VALUES (
            'vault:1', 'project', 'proj:1', 'read_write', 'human:owner', '2026-12-01T00:00:00.000Z'
          )
        `;

          // Turn 1: injects active context.
          const turn1 = yield* prepareVaultTurnContext({
            sql,
            fileSystem: Option.some(fileSystem),
            threadId,
            runId: RunId.make("run:1"),
            conversation: "conv:main",
          });
          assert.include(turn1.prefix, "status: active");
          yield* turn1.commit;

          // Turn 2: unchanged -> cache warm no-op.
          const turn2 = yield* prepareVaultTurnContext({
            sql,
            fileSystem: Option.some(fileSystem),
            threadId,
            runId: RunId.make("run:2"),
            conversation: "conv:main",
          });
          assert.equal(turn2.prefix, "");
          assert.isNull(turn2.record);

          // Turn 3: revoke vault -> revocation notice #1.
          yield* sql`
          INSERT INTO j5_memory_vault_binding (
            vault_id, scope_kind, scope_id, access_mode, updated_by_person_id, updated_at
          ) VALUES (
            'vault:1', 'thread', ${threadId}, 'off', 'human:owner', '2026-12-01T00:01:00.000Z'
          )
        `;
          const revoke1 = yield* prepareVaultTurnContext({
            sql,
            fileSystem: Option.some(fileSystem),
            threadId,
            runId: RunId.make("run:3"),
            conversation: "conv:main",
          });
          assert.include(revoke1.prefix, "status: revoked");
          yield* revoke1.commit;

          // Turn 4: re-enable -> active again; Turn 5: revoke AGAIN -> MUST get a distinct commandId!
          yield* sql`DELETE FROM j5_memory_vault_binding WHERE scope_kind = 'thread' AND scope_id = ${threadId}`;
          const reEnable = yield* prepareVaultTurnContext({
            sql,
            fileSystem: Option.some(fileSystem),
            threadId,
            runId: RunId.make("run:4"),
            conversation: "conv:main",
          });
          assert.include(reEnable.prefix, "status: active");
          yield* reEnable.commit;

          yield* sql`
          INSERT INTO j5_memory_vault_binding (
            vault_id, scope_kind, scope_id, access_mode, updated_by_person_id, updated_at
          ) VALUES (
            'vault:1', 'thread', ${threadId}, 'off', 'human:owner', '2026-12-01T00:02:00.000Z'
          )
        `;
          const revoke2 = yield* prepareVaultTurnContext({
            sql,
            fileSystem: Option.some(fileSystem),
            threadId,
            runId: RunId.make("run:5"),
            conversation: "conv:main",
          });
          assert.include(revoke2.prefix, "status: revoked");
          assert.notEqual(revoke2.record!.commandId, revoke1.record!.commandId);
          yield* revoke2.commit;

          // Compaction re-injects active vault context with a new notice ID.
          yield* sql`DELETE FROM j5_memory_vault_binding WHERE scope_kind = 'thread' AND scope_id = ${threadId}`;
          const beforeCompact = yield* prepareVaultTurnContext({
            sql,
            fileSystem: Option.some(fileSystem),
            threadId,
            runId: RunId.make("run:6"),
            conversation: "conv:main",
          });
          yield* beforeCompact.commit;

          yield* sql`
          INSERT INTO orchestration_v2_projection_turn_items (
            turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json
          ) VALUES (
            'item:compact-1', ${threadId}, 'run:6', 10, 'compaction', 'completed',
            '2026-12-01T00:05:00.000Z',
            '{"type":"compaction","status":"completed"}'
          )
        `;
          const afterCompact = yield* prepareVaultTurnContext({
            sql,
            fileSystem: Option.some(fileSystem),
            threadId,
            runId: RunId.make("run:7"),
            conversation: "conv:main",
          });
          assert.include(afterCompact.prefix, "status: active");
          assert.notEqual(afterCompact.record!.commandId, beforeCompact.record!.commandId);
          yield* afterCompact.commit;

          // Turning the Labs feature off mid-conversation emits one revoked notice and then stays silent.
          assert.isTrue(yield* hasVaultTurnContextWork(sql, threadId, false));
          const labDisabled = yield* prepareVaultTurnContext({
            sql,
            fileSystem: Option.some(fileSystem),
            threadId,
            runId: RunId.make("run:8"),
            conversation: "conv:main",
            enabled: false,
          });
          assert.include(labDisabled.prefix, "status: revoked");
          yield* labDisabled.commit;
          assert.isFalse(yield* hasVaultTurnContextWork(sql, threadId, false));
        } finally {
          NodeFS.rmSync(vaultDir, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(testLayer)),
  );
});
