import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Joining a J5 Connect by signing in: each join on its way back, with the token that claims the
// registration (kept only until then), and the last refusal, which an Owner's Settings shows
// until the next join starts.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE j5_identity_join (
      state TEXT PRIMARY KEY,
      issuer TEXT NOT NULL,
      registration_id TEXT NOT NULL,
      claim_token TEXT NOT NULL,
      return_url TEXT NOT NULL,
      return_urls_json TEXT NOT NULL,
      person_id TEXT,
      session_id TEXT,
      expires_at TEXT NOT NULL
    )
  `;

  // A join's sign-in binds only the account the J5 Connect let add the server.
  yield* sql`ALTER TABLE j5_identity_sign_in ADD COLUMN join_subject TEXT`;

  yield* sql`
    CREATE TABLE j5_identity_join_refusal (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      host TEXT NOT NULL,
      account TEXT,
      refused_at TEXT NOT NULL
    )
  `;
});
