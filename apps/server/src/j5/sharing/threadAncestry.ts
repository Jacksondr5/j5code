import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

/** Shared ancestry depth cap used by People and access and Memory Vault inheritance. */
export const MAX_ANCESTOR_DEPTH = 64;

/**
 * The thread above `chain.thread_id`. A Subagent's or side chat's parent is its upstream lineage
 * parent; a Peer Agent's is its placement parent, unless it is an ordinary fork (`forked-from`).
 */
export const parentInChainSql = (sql: SqlClient.SqlClient) => sql`
  COALESCE(
    (
      SELECT json_extract(thread.payload_json, '$.lineage.parentThreadId')
      FROM orchestration_v2_projection_threads AS thread
      WHERE thread.thread_id = chain.thread_id
        AND (
          json_extract(thread.payload_json, '$.lineage.relationshipToParent') = 'subagent'
          OR json_extract(thread.payload_json, '$.lineage.sideChat') = 1
        )
    ),
    (
      SELECT parent.thread_id
      FROM j5_a2a_membership AS child
      -- A placement stays where it was made when Turn into project moves either agent.
      JOIN j5_a2a_participant_placement AS placement
        ON placement.participant_id = child.participant_id
      JOIN j5_a2a_membership AS parent
        ON parent.participant_id = placement.placement_parent_id
      WHERE child.thread_id = chain.thread_id
        AND placement.provenance_kind <> 'forked-from'
      LIMIT 1
    )
  )
`;

export interface ThreadAncestryChain {
  /** Thread IDs ordered child-first from `threadId` up toward its root. */
  readonly chain: ReadonlyArray<ThreadId>;
  /** True when the walk hit a cycle or still had a parent past `MAX_ANCESTOR_DEPTH`. */
  readonly truncated: boolean;
}

/**
 * Walk from `threadId` up to the root of its agent tree in one recursive CTE using the exact
 * `parentInChainSql` rule shared with `PersonAccess`, reporting cycles and depth exhaustion
 * explicitly so callers like Memory Vaults can fail closed.
 */
export const resolveThreadAncestry = Effect.fn("j5.sharing.resolveThreadAncestry")(function* (
  sql: SqlClient.SqlClient,
  threadId: ThreadId,
): Effect.fn.Return<ThreadAncestryChain, SqlError> {
  const parentInChain = parentInChainSql(sql);
  const rows = yield* sql<{
    readonly thread_id: string | null;
    readonly depth: number;
  }>`
    WITH RECURSIVE chain(thread_id, depth) AS (
      SELECT ${threadId}, 0
      UNION ALL
      SELECT ${parentInChain}, chain.depth + 1
      FROM chain
      WHERE chain.thread_id IS NOT NULL AND chain.depth <= ${MAX_ANCESTOR_DEPTH}
    )
    SELECT thread_id, depth
    FROM chain
    WHERE thread_id IS NOT NULL
    ORDER BY depth ASC
  `;

  const chain: Array<ThreadId> = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const id = row.thread_id;
    if (id === null || id.length === 0) continue;
    if (row.depth > MAX_ANCESTOR_DEPTH || seen.has(id)) {
      return { chain, truncated: true };
    }
    seen.add(id);
    chain.push(id as ThreadId);
  }
  return { chain, truncated: false };
});

/**
 * List live descendant thread IDs beneath any of `rootThreadIds` (excluding the roots themselves),
 * following the exact same subagent / side-chat / placement-parent relation. Used for Owner grant
 * reach disclosure (Memory Vaults AC12).
 */
export const listDescendantThreads = Effect.fn("j5.sharing.listDescendantThreads")(function* (
  sql: SqlClient.SqlClient,
  rootThreadIds: ReadonlyArray<ThreadId>,
): Effect.fn.Return<ReadonlyArray<ThreadId>, SqlError> {
  if (rootThreadIds.length === 0) return [];
  const seen = new Set<string>(rootThreadIds);
  const descendants: Array<ThreadId> = [];
  let frontier: ReadonlyArray<string> = [...rootThreadIds];

  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH && frontier.length > 0; depth += 1) {
    const rows = yield* sql<{ readonly thread_id: string }>`
        SELECT DISTINCT child_id AS thread_id FROM (
          SELECT thread.thread_id AS child_id
          FROM orchestration_v2_projection_threads AS thread
          WHERE thread.deleted_at IS NULL
            AND (
              json_extract(thread.payload_json, '$.lineage.relationshipToParent') = 'subagent'
              OR json_extract(thread.payload_json, '$.lineage.sideChat') = 1
            )
            AND json_extract(thread.payload_json, '$.lineage.parentThreadId') IN ${sql.in(frontier)}
          UNION
          SELECT child.thread_id AS child_id
          FROM j5_a2a_membership AS parent
          JOIN j5_a2a_participant_placement AS placement
            ON placement.placement_parent_id = parent.participant_id
          JOIN j5_a2a_membership AS child
            ON child.participant_id = placement.participant_id
          JOIN orchestration_v2_projection_threads AS thread
            ON thread.thread_id = child.thread_id
          WHERE thread.deleted_at IS NULL
            AND placement.provenance_kind <> 'forked-from'
            AND parent.thread_id IN ${sql.in(frontier)}
        )
      `;
    const nextFrontier: Array<string> = [];
    for (const row of rows) {
      if (!seen.has(row.thread_id)) {
        seen.add(row.thread_id);
        descendants.push(row.thread_id as ThreadId);
        nextFrontier.push(row.thread_id);
      }
    }
    frontier = nextFrontier;
  }

  return descendants;
});
