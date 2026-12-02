import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The J5 Connect a server left at startup because its managed policy no longer allows it, so
// Settings can say why (J5 Connect AC49). One row at most; the next join clears it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE j5_identity_policy_leave (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      issuer TEXT NOT NULL,
      left_at TEXT NOT NULL
    )
  `;
});
