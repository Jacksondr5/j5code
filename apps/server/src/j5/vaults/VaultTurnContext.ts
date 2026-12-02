// @effect-diagnostics nodeBuiltinImport:off - deterministic SHA-256 hashes for preamble receipts and record ids.
import * as NodeCrypto from "node:crypto";

import { CommandId, MessageId, type RunId, type ThreadId } from "@t3tools/contracts";
import type { MemoryVaultAccessMode, MemoryVaultPreset } from "@t3tools/contracts/j5";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { resolveThreadAncestry } from "../sharing/threadAncestry.ts";

const VAULT_CONTEXT_OPEN = "<j5_memory_vault_context>\n";
const VAULT_CONTEXT_CLOSE = "\n</j5_memory_vault_context>";

const sanitizeLine = (value: string) => value.replace(/\s+/g, " ").replace(/<\//g, "<\\/").trim();

const VaultDigestPayload = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      vaultId: Schema.String,
      name: Schema.String,
      description: Schema.String,
      access: Schema.Literals(["read", "read_write"]),
      preset: Schema.Literals(["para", "generic"]),
      missingOnDisk: Schema.Boolean,
    }),
  ),
);
const encodeDigestPayload = Schema.encodeSync(VaultDigestPayload);

const RecordIdInput = Schema.fromJsonString(
  Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String]),
);
const encodeRecordIdInput = Schema.encodeSync(RecordIdInput);

const vaultContextRecordIds = (input: {
  readonly threadId: ThreadId;
  readonly conversation: string;
  readonly boundaryKey: string;
  readonly text: string;
}) => {
  const key = NodeCrypto.createHash("sha256")
    .update(
      encodeRecordIdInput([input.threadId, input.conversation, input.boundaryKey, input.text]),
    )
    .digest("hex")
    .slice(0, 24);
  return {
    commandId: CommandId.make(`command:j5:vault-context:${key}`),
    messageId: MessageId.make(`message:j5:vault-context:${key}`),
  };
};

interface ActiveVaultSummary {
  readonly vaultId: string;
  readonly name: string;
  readonly description: string;
  readonly access: "read" | "read_write";
  readonly preset: MemoryVaultPreset;
  readonly missingOnDisk: boolean;
}

export interface PreparedVaultTurnContext {
  readonly prefix: string;
  readonly record: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly text: string;
    readonly commandId: CommandId;
    readonly messageId: MessageId;
  } | null;
  readonly commit: Effect.Effect<void>;
}

/**
 * Cheap single-query hot-path check: returns `false` when no vault bindings exist anywhere on
 * this server and the thread has no prior vault delivery state (Memory Vaults AC24).
 */
export const hasVaultTurnContextWork = Effect.fn("j5.vaults.turnContext.hasWork")(function* (
  sql: SqlClient.SqlClient,
  threadId: ThreadId,
) {
  const rows = yield* sql<{ readonly active: number }>`
    SELECT (
      EXISTS(SELECT 1 FROM j5_memory_vault_binding LIMIT 1)
      OR EXISTS(SELECT 1 FROM j5_memory_vault_delivery_state WHERE thread_id = ${threadId} LIMIT 1)
    ) AS active
  `.pipe(Effect.orElseSucceed(() => [{ active: 0 }]));
  return (rows[0]?.active ?? 0) === 1;
});

/**
 * Compute `${boundaryOrdinal}:${compactionCount}` from indexed projection tables so both
 * `ProviderTurnStartService` and `ProviderTurnControlService.steer` detect compactions and
 * fresh-context boundaries identically without changing upstream control context loaders (AC26).
 */
const readCompactionBoundaryKey = Effect.fn("j5.vaults.turnContext.readBoundaryKey")(function* (
  sql: SqlClient.SqlClient,
  threadId: ThreadId,
) {
  const [freshRows, compactionRows] = yield* Effect.all([
    sql<{ readonly max_ordinal: number | null }>`
      SELECT MAX(ordinal) AS max_ordinal
      FROM orchestration_v2_projection_runs
      WHERE thread_id = ${threadId}
        AND json_extract(payload_json, '$.freshContext') = 1
        AND status <> 'queued'
        AND status <> 'cancelled'
        AND NOT EXISTS (
          SELECT 1
          FROM orchestration_v2_projection_turn_items AS ti
          WHERE ti.thread_id = ${threadId}
            AND ti.type = 'user_message'
            AND json_extract(ti.payload_json, '$.messageId') =
                json_extract(orchestration_v2_projection_runs.payload_json, '$.userMessageId')
            AND json_extract(ti.payload_json, '$.scheduledTaskId') IS NOT NULL
        )
    `.pipe(Effect.orElseSucceed(() => [{ max_ordinal: 0 }])),
    sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ${threadId}
        AND type = 'compaction'
        AND status = 'completed'
    `.pipe(Effect.orElseSucceed(() => [{ count: 0 }])),
  ]);
  const boundaryOrdinal = freshRows[0]?.max_ordinal ?? 0;
  const compactionCount = compactionRows[0]?.count ?? 0;
  return `${boundaryOrdinal}:${compactionCount}`;
});

const resolveActiveVaultsForPreamble = Effect.fn("j5.vaults.turnContext.resolveActive")(function* (
  sql: SqlClient.SqlClient,
  fileSystem: Option.Option<FileSystem.FileSystem>,
  threadId: ThreadId,
) {
  const vaultRows = yield* sql<{
    readonly vault_id: string;
    readonly name: string;
    readonly description: string;
    readonly root_path: string;
    readonly preset: MemoryVaultPreset;
  }>`SELECT vault_id, name, description, root_path, preset FROM j5_memory_vault ORDER BY vault_id ASC`;
  if (vaultRows.length === 0) return [] as ReadonlyArray<ActiveVaultSummary>;

  const ancestry = yield* resolveThreadAncestry(sql, threadId);
  if (ancestry.truncated) return [] as ReadonlyArray<ActiveVaultSummary>;

  const rootThreadId = ancestry.chain[ancestry.chain.length - 1]!;
  const [threadRow, rootProjectRow] = yield* Effect.all([
    sql<{
      readonly interaction_mode: string | null;
      readonly authority_policy: string | null;
    }>`
      SELECT
        interaction_mode,
        json_extract(payload_json, '$.agentPersonaAssignment.authorityPolicy') AS authority_policy
      FROM orchestration_v2_projection_threads
      WHERE thread_id = ${threadId}
      LIMIT 1
    `,
    sql<{ readonly project_id: string }>`
      SELECT project_id FROM orchestration_v2_projection_threads WHERE thread_id = ${rootThreadId} LIMIT 1
    `,
  ]);
  const rootProjectId = rootProjectRow[0]?.project_id ?? null;
  const readOnlySandbox =
    threadRow[0]?.interaction_mode === "plan" || threadRow[0]?.authority_policy === "read-only";

  const bindingRows = yield* sql<{
    readonly vault_id: string;
    readonly scope_kind: "server" | "project" | "thread";
    readonly scope_id: string;
    readonly access_mode: MemoryVaultAccessMode;
  }>`
    SELECT vault_id, scope_kind, scope_id, access_mode
    FROM j5_memory_vault_binding
    WHERE scope_kind = 'server'
      OR (scope_kind = 'project' AND scope_id = ${rootProjectId ?? ""})
      OR (scope_kind = 'thread' AND scope_id IN ${sql.in(ancestry.chain)})
  `;

  const byVault = new Map<
    string,
    Array<{
      readonly scope_kind: "server" | "project" | "thread";
      readonly scope_id: string;
      readonly access_mode: MemoryVaultAccessMode;
    }>
  >();
  for (const row of bindingRows) {
    const list = byVault.get(row.vault_id) ?? [];
    list.push(row);
    byVault.set(row.vault_id, list);
  }

  const active: Array<ActiveVaultSummary> = [];
  for (const vault of vaultRows) {
    const bindings = byVault.get(vault.vault_id) ?? [];
    const threadMap = new Map<string, MemoryVaultAccessMode>();
    let projectMode: MemoryVaultAccessMode | undefined;
    let serverMode: MemoryVaultAccessMode | undefined;
    for (const b of bindings) {
      if (b.scope_kind === "thread") threadMap.set(b.scope_id, b.access_mode);
      else if (
        b.scope_kind === "project" &&
        rootProjectId !== null &&
        b.scope_id === rootProjectId
      ) {
        projectMode = b.access_mode;
      } else if (b.scope_kind === "server") {
        serverMode = b.access_mode;
      }
    }

    let current: MemoryVaultAccessMode =
      threadMap.get(rootThreadId) ?? projectMode ?? serverMode ?? "off";
    for (let idx = ancestry.chain.length - 2; idx >= 0; idx -= 1) {
      const explicit = threadMap.get(ancestry.chain[idx]!);
      if (explicit !== undefined) current = explicit;
    }

    if (current === "off") continue;
    const effective: "read" | "read_write" =
      readOnlySandbox && current === "read_write" ? "read" : current;

    const missingOnDisk = Option.isSome(fileSystem)
      ? !(yield* fileSystem.value.exists(vault.root_path).pipe(Effect.orElseSucceed(() => true)))
      : false;

    active.push({
      vaultId: vault.vault_id,
      name: vault.name,
      description: vault.description,
      access: effective,
      preset: vault.preset,
      missingOnDisk,
    });
  }

  return active;
});

const formatVaultContextBlock = (
  kind: "active" | "updated" | "revoked" | "degraded",
  vaults: ReadonlyArray<ActiveVaultSummary>,
  detail?: string,
): string => {
  if (kind === "revoked") {
    return `${VAULT_CONTEXT_OPEN}status: revoked\nNo Memory Vaults are currently active on this thread. Earlier vault access has been removed.${VAULT_CONTEXT_CLOSE}`;
  }
  if (kind === "degraded") {
    return `${VAULT_CONTEXT_OPEN}status: warning\n${sanitizeLine(detail ?? "Memory Vault context could not be loaded.")}${VAULT_CONTEXT_CLOSE}`;
  }
  const lines = vaults.map((vault) => {
    const desc = vault.description.trim() ? `: ${sanitizeLine(vault.description)}` : "";
    const missing = vault.missingOnDisk ? " [MISSING ON DISK]" : "";
    return `- ${sanitizeLine(vault.name)} (vaultId=${vault.vaultId}, access=${vault.access}, preset=${vault.preset})${desc}${missing}`;
  });
  return [
    VAULT_CONTEXT_OPEN.trimEnd(),
    `status: ${kind}`,
    "Active Memory Vaults for this thread (read AGENTS.md before updating; use j5_vault_list, j5_vault_search, j5_vault_read, j5_vault_write, j5_vault_validate):",
    ...lines,
    VAULT_CONTEXT_CLOSE.trimStart(),
  ].join("\n");
};

/**
 * Prepare cache-preserving, compaction-aware `<j5_memory_vault_context>` for one turn or steer.
 * Never throws: disk or query errors degrade to a visible warning notice (Memory Vaults AC27).
 */
export const prepareVaultTurnContext = Effect.fn("j5.vaults.turnContext.prepare")(
  function* (input: {
    readonly sql: SqlClient.SqlClient;
    readonly fileSystem: Option.Option<FileSystem.FileSystem>;
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly conversation: string;
  }): Effect.fn.Return<PreparedVaultTurnContext> {
    const { sql, fileSystem, threadId, runId, conversation } = input;

    return yield* Effect.gen(function* () {
      const [active, priorRows, boundaryKey] = yield* Effect.all([
        resolveActiveVaultsForPreamble(sql, fileSystem, threadId),
        sql<{
          readonly delivered_digest: string;
          readonly delivered_boundary_key: string;
        }>`
        SELECT delivered_digest, delivered_boundary_key
        FROM j5_memory_vault_delivery_state
        WHERE thread_id = ${threadId} AND conversation_id = ${conversation}
      `,
        readCompactionBoundaryKey(sql, threadId),
      ]);

      const prior = priorRows[0];
      const priorDigest = prior?.delivered_digest ?? "";
      const priorBoundary = prior?.delivered_boundary_key ?? "";

      const activeDigest =
        active.length === 0
          ? ""
          : NodeCrypto.createHash("sha256").update(encodeDigestPayload(active)).digest("hex");

      // Zero active vaults and no prior active vault delivered on this conversation -> fast no-op.
      if (active.length === 0 && priorDigest === "") {
        return { prefix: "", record: null, commit: Effect.void };
      }

      // Active vaults exist and neither active vault set nor compaction boundary changed -> cache warm no-op.
      if (active.length > 0 && priorDigest === activeDigest && priorBoundary === boundaryKey) {
        return { prefix: "", record: null, commit: Effect.void };
      }

      const kind =
        active.length === 0
          ? "revoked"
          : priorDigest === "" || priorBoundary !== boundaryKey
            ? "active"
            : "updated";

      const block = formatVaultContextBlock(kind, active);
      const ids = vaultContextRecordIds({
        threadId,
        conversation,
        boundaryKey,
        text: block,
      });

      const commit = Effect.gen(function* () {
        const now = DateTime.formatIso(yield* DateTime.now);
        yield* sql`
        INSERT INTO j5_memory_vault_delivery_state (
          thread_id, conversation_id, delivered_digest, delivered_boundary_key, updated_at
        ) VALUES (
          ${threadId}, ${conversation}, ${activeDigest}, ${boundaryKey}, ${now}
        )
        ON CONFLICT(thread_id, conversation_id) DO UPDATE SET
          delivered_digest = excluded.delivered_digest,
          delivered_boundary_key = excluded.delivered_boundary_key,
          updated_at = excluded.updated_at
      `;
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Failed to persist Memory Vault turn delivery state", {
            threadId,
            conversation,
            cause,
          }),
        ),
      );

      return {
        prefix: `${block}\n\n`,
        record: {
          threadId,
          runId,
          text: block,
          ...ids,
        },
        commit,
      };
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Memory Vault turn context degraded", { threadId, cause }).pipe(
          Effect.map(() => {
            const block = formatVaultContextBlock(
              "degraded",
              [],
              "Memory Vault context could not be checked for this turn.",
            );
            const ids = vaultContextRecordIds({
              threadId,
              conversation,
              boundaryKey: "degraded",
              text: block,
            });
            return {
              prefix: `${block}\n\n`,
              record: { threadId, runId, text: block, ...ids },
              commit: Effect.void,
            };
          }),
        ),
      ),
    );
  },
);
