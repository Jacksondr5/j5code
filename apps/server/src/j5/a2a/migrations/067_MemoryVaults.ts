import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Memory Vaults persistence (docs/j5/product/features/memory-vaults.md):
 * - `j5_memory_vault`: server-local registry of plain Markdown + Git vaults with Owner-controlled presets.
 * - `j5_memory_vault_binding`: explicit `off` | `read` | `read_write` overrides at server, project, or thread scope.
 * - `j5_memory_vault_delivery_state`: per-(thread, conversation) preamble receipts for cache-preserving updates and compaction re-injection.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE j5_memory_vault (
      vault_id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      root_path TEXT NOT NULL UNIQUE,
      preset TEXT NOT NULL CHECK (preset IN ('para', 'generic')),
      setup_thread_id TEXT,
      created_by_person_id TEXT NOT NULL,
      last_doctor_json TEXT,
      last_doctor_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE j5_memory_vault_binding (
      vault_id TEXT NOT NULL REFERENCES j5_memory_vault(vault_id) ON DELETE CASCADE,
      scope_kind TEXT NOT NULL CHECK (scope_kind IN ('server', 'project', 'thread')),
      scope_id TEXT NOT NULL,
      access_mode TEXT NOT NULL CHECK (access_mode IN ('off', 'read', 'read_write')),
      updated_by_person_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (vault_id, scope_kind, scope_id)
    )
  `;

  yield* sql`
    CREATE INDEX idx_j5_memory_vault_binding_scope
    ON j5_memory_vault_binding(scope_kind, scope_id)
  `;

  yield* sql`
    CREATE TABLE j5_memory_vault_delivery_state (
      thread_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL,
      delivered_digest TEXT NOT NULL,
      delivered_boundary_key TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, conversation_id)
    )
  `;
});
