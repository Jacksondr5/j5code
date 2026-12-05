import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// An invitation is an `invite` link a joined server made, used only by signing in (`sign_in`).
// A sign-in started from one names it (`link_id`). An account an invitation for many can't name
// holds a short ticket, kept here by its hash, until the person chooses a name.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE j5_a2a_link ADD COLUMN sign_in INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE j5_identity_sign_in ADD COLUMN link_id TEXT`;
  yield* sql`
    CREATE TABLE j5_identity_invitation_ticket (
      ticket_hash TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES j5_identity_account(account_id) ON DELETE CASCADE,
      link_id TEXT NOT NULL,
      refresh_token TEXT,
      expires_at TEXT NOT NULL
    )
  `;
});
