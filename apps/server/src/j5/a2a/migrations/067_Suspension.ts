import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// An account unconfirmed for a day suspends its person (`suspended_at`) in place of ending their
// sessions. An account that lapsed before this keeps its mark, now read as a suspension.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE j5_identity_account RENAME COLUMN sign_in_ended_at TO suspended_at`;
});
