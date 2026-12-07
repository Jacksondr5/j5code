import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Each session that leaving a J5 Connect ended, and that J5 Connect's host, so the device is told
// the server left it rather than shown a bare pairing page (J5 Connect AC72).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE j5_identity_left_session (
      session_id TEXT PRIMARY KEY,
      host TEXT NOT NULL,
      left_at TEXT NOT NULL
    )
  `;
});
