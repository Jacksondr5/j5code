import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE j5_playbook_run ADD COLUMN holder_stop_json TEXT`;
  yield* sql`ALTER TABLE j5_playbook_run ADD COLUMN start_event_sequence INTEGER NOT NULL DEFAULT 0`;
});
