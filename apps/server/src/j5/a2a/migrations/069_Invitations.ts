import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// An invitation is an `invite` link a joined server made, used only by signing in (`sign_in`).
// A sign-in started from one names it (`link_id`).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE j5_a2a_link ADD COLUMN sign_in INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE j5_identity_sign_in ADD COLUMN link_id TEXT`;
});
