import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A stop or archive of a seat on another machine that its host didn't answer, kept until it lands.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_owed_stop_json TEXT`;
  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_owed_archive_json TEXT`;
});
