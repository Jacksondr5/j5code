import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Names aren't unique, and the server never keys a person by one, so the folded-name column and
// its unique index go. An account's username is kept as the last fallback for its person's name.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP INDEX IF EXISTS j5_a2a_human_person_name_key_idx`;
  yield* sql`ALTER TABLE j5_a2a_human_person DROP COLUMN name_key`;
  yield* sql`ALTER TABLE j5_identity_account ADD COLUMN username TEXT`;
});
