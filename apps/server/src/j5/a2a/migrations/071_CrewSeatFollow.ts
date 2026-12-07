import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// What the Captain's server last read of a seat on another machine: its thread as the host shows
// it and when, whether the seat is gone there and why, and the failed run its Captain was told of.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_shell_json TEXT`;
  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_not_started INTEGER`;
  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_read_at TEXT`;
  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_gone_at TEXT`;
  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_gone_reason TEXT`;
  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_told_run_id TEXT`;
  // The newest run there its Captain has been told about or found nothing to tell of.
  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_run_ordinal INTEGER`;
});
