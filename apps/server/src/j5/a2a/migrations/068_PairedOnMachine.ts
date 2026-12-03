import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A device paired from a link the server's own machine made with no person is the first owner's,
// and is told apart from their other devices (People and access AC5, J5 Connect AC56).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    ALTER TABLE j5_a2a_pairing_intent
    ADD COLUMN paired_on_machine INTEGER NOT NULL DEFAULT 0
  `;
  yield* sql`
    ALTER TABLE j5_a2a_person_session
    ADD COLUMN paired_on_machine INTEGER NOT NULL DEFAULT 0
  `;
});
