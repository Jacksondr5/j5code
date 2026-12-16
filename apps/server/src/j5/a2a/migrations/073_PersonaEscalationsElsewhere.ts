import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A persona launch another machine refused. On that machine, `project_id` is the project the launch
 * was for. On the caller's, `host_environment_id` names the machine that holds the block.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE j5_persona_escalation ADD COLUMN project_id TEXT`;
  yield* sql`ALTER TABLE j5_persona_escalation ADD COLUMN host_environment_id TEXT`;
});
