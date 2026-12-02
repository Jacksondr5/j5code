import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A sign-in says what it is for: pairing a device, joining a J5 Connect, or adding a sign-in to
// the person in `person_id`. A device told it waits, was declined or ran out holds a ticket, kept
// here by its hash, for the request made at `requested_at`: the page reads the request with it,
// and collects its way in once an Owner lets it in.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE j5_identity_sign_in ADD COLUMN purpose TEXT NOT NULL DEFAULT 'pair'
      CHECK (purpose IN ('pair', 'join', 'attach'))
  `;
  yield* sql`ALTER TABLE j5_identity_sign_in ADD COLUMN person_id TEXT`;
  yield* sql`
    CREATE TABLE j5_identity_request_ticket (
      ticket_hash TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES j5_identity_account(account_id) ON DELETE CASCADE,
      origin TEXT NOT NULL,
      app_scheme TEXT,
      requested_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX j5_identity_request_ticket_account_idx
    ON j5_identity_request_ticket(account_id)
  `;
});
