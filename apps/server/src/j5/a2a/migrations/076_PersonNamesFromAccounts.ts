import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Names aren't unique, so the folded-name column and its index go; usernames are kept from now.
// Everyone bound takes their account's name as sent, so a sign-in removed before its next
// confirmation leaves that name (People and access AC55, AC70). The fallback is inlined so it
// never follows the server's own.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP INDEX IF EXISTS j5_a2a_human_person_name_key_idx`;
  yield* sql`ALTER TABLE j5_a2a_human_person DROP COLUMN name_key`;
  yield* sql`ALTER TABLE j5_identity_account ADD COLUMN username TEXT`;

  const given = (value: string | null) => (value === null || value.trim() === "" ? null : value);
  const bound = yield* sql<{
    readonly person_id: string;
    readonly name: string | null;
    readonly email: string | null;
  }>`
    SELECT person_id, name, email FROM j5_identity_account WHERE person_id IS NOT NULL
  `;
  for (const account of bound) {
    const name = given(account.name) ?? given(account.email?.replace(/@[^@]*$/u, "") ?? null);
    if (name === null) continue;
    yield* sql`
      UPDATE j5_a2a_human_person SET display_name = ${name}
      WHERE person_id = ${account.person_id} AND removed_at IS NULL
    `;
  }
});
