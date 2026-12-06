import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// That this server has left a J5 Connect, so People shows its people as having no sign-in, which
// a server that never joined doesn't (J5 Connect AC73). One row at most; nothing clears it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE j5_identity_left (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      left_at TEXT NOT NULL
    )
  `;
});
