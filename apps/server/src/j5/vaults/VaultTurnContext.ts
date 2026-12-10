// @effect-diagnostics nodeBuiltinImport:off - deterministic SHA-256 hashes for preamble receipts and record ids.
import * as NodeCrypto from "node:crypto";

import { CommandId, MessageId, type RunId, type ThreadId } from "@t3tools/contracts";
import type { MemoryVaultPreset } from "@t3tools/contracts/j5";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { resolveEffectiveVaultsPure } from "./MemoryVaultService.ts";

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
  Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String, Schema.String]),
);
const encodeRecordIdInput = Schema.encodeSync(RecordIdInput);

/**
 * Deterministic notice IDs keyed by `(threadId, runId, conversation, boundaryKey, text)`:
 * stable across retries of the same run, yet distinct when a vault is toggled off, back on,
 * and off again in later runs within the same conversation and compaction boundary.
 */
const vaultContextRecordIds = (input: {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly conversation: string;
  readonly boundaryKey: string;
  readonly text: string;
}) => {
  const key = NodeCrypto.createHash("sha256")
    .update(
      encodeRecordIdInput([
        input.threadId,
        input.runId,
        input.conversation,
        input.boundaryKey,
        input.text,
      ]),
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
 * Per-thread 0-vault fast path (Memory Vaults AC24):
 * - If zero vault bindings exist on the server and this thread has no delivery row, returns false in 1 cheap check.
 * - Otherwise checks whether THIS thread actually has active vaults or an existing non-empty delivery row,
 *   so an unrelated thread with a single setup binding elsewhere never pays the slow path.
 */
export const hasVaultTurnContextWork = Effect.fn("j5.vaults.turnContext.hasWork")(function* (
  sql: SqlClient.SqlClient,
  threadId: ThreadId,
  enabled = true,
) {
  const cheap = yield* sql<{ readonly any_binding: number; readonly has_delivery: number }>`
    SELECT
      EXISTS(SELECT 1 FROM j5_memory_vault_binding LIMIT 1) AS any_binding,
      EXISTS(
        SELECT 1 FROM j5_memory_vault_delivery_state
        WHERE thread_id = ${threadId} AND delivered_digest <> ''
        LIMIT 1
      ) AS has_delivery
  `.pipe(Effect.orElseSucceed(() => [{ any_binding: 0, has_delivery: 0 }]));

  const row = cheap[0];
  if (row === undefined) return false;
  if (row.has_delivery === 1) return true;
  if (!enabled || row.any_binding === 0) return false;

  const resolved = yield* resolveEffectiveVaultsPure(sql, { threadId }).pipe(
    Effect.orElseSucceed(() => null),
  );
  if (resolved === null) return true;
  return resolved.entries.some((entry) => entry.effectiveAccess !== "off");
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

function formatVaultContextBlock(
  kind: "active" | "updated" | "revoked" | "degraded",
  vaults: ReadonlyArray<ActiveVaultSummary>,
  warningMessage?: string,
): string {
  const lines: Array<string> = [];
  if (kind === "degraded") {
    lines.push("status: degraded");
    lines.push(
      `warning: ${sanitizeLine(warningMessage ?? "Memory Vaults could not be resolved for this turn.")}`,
    );
  } else if (kind === "revoked") {
    lines.push("status: revoked");
    lines.push(
      "Active Memory Vaults on this thread have been disabled. Do not attempt to read or write previously active vaults.",
    );
  } else {
    lines.push(`status: ${kind}`);
    lines.push(
      "Active Memory Vaults for this thread (use j5_vault_list, j5_vault_search, j5_vault_read, j5_vault_write, j5_vault_validate):",
    );
    for (const v of vaults) {
      const desc = v.description.trim() ? `: ${sanitizeLine(v.description)}` : "";
      const warn = v.missingOnDisk ? " [WARNING: directory missing on disk]" : "";
      lines.push(
        `- ${sanitizeLine(v.name)} (vaultId=${sanitizeLine(v.vaultId)}, access=${v.access}, preset=${v.preset})${desc}${warn}`,
      );
    }
    const missing = vaults.filter((v) => v.missingOnDisk);
    if (missing.length > 0) {
      lines.push(
        `warning: ${missing.length} active vault director${missing.length === 1 ? "y is" : "ies are"} missing on disk; tell the user rather than guessing.`,
      );
    }
  }
  return `${VAULT_CONTEXT_OPEN}${lines.join("\n")}${VAULT_CONTEXT_CLOSE}`;
}

/**
 * Prepare the cache-preserving, compaction-aware `<j5_memory_vault_context>` preamble for a
 * turn or steer (Memory Vaults AC24–AC27). Uses the exact shared `resolveEffectiveVaultsPure`
 * resolver so preamble, UI, and MCP tools always agree on active vaults and read-only clamps.
 */
export const prepareVaultTurnContext = Effect.fn("j5.vaults.turnContext.prepare")(
  function* (input: {
    readonly sql: SqlClient.SqlClient;
    readonly fileSystem: Option.Option<FileSystem.FileSystem>;
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly conversation: string;
    readonly enabled?: boolean;
  }): Effect.fn.Return<PreparedVaultTurnContext> {
    const { sql, fileSystem, threadId, runId, conversation, enabled = true } = input;
    return yield* Effect.gen(function* () {
      const [resolved, priorRows, boundaryKey] = yield* Effect.all([
        enabled
          ? resolveEffectiveVaultsPure(sql, { threadId })
          : Effect.succeed({ entries: [] as const }),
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

      const activeEntries = resolved.entries.filter((entry) => entry.effectiveAccess !== "off");
      const active: Array<ActiveVaultSummary> = [];
      for (const entry of activeEntries) {
        const exists = Option.isSome(fileSystem)
          ? yield* fileSystem.value
              .exists(entry.row.root_path)
              .pipe(Effect.orElseSucceed(() => false))
          : true;
        active.push({
          vaultId: entry.row.vault_id,
          name: entry.row.name,
          description: entry.row.description,
          access: entry.effectiveAccess === "read_write" ? "read_write" : "read",
          preset: entry.row.preset,
          missingOnDisk: !exists,
        });
      }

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
        runId,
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
              runId,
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
