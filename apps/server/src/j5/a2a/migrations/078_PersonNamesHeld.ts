import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Every name each person has held, folded as an agent reads it, so a name two people ever shared
// is told with the person id (People and access AC78). Filled from the names people hold now,
// removed people included, and those recorded on past messages and answers. The fold is inlined
// so it never follows the server's own.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE j5_a2a_person_name (
      name_key TEXT NOT NULL,
      person_id TEXT NOT NULL,
      PRIMARY KEY (name_key, person_id)
    ) WITHOUT ROWID
  `;

  const held = yield* sql<{ readonly person_id: string; readonly display_name: string }>`
    SELECT person_id, display_name FROM j5_a2a_human_person WHERE display_name IS NOT NULL
    UNION SELECT person_id, display_name FROM j5_a2a_message_author
      WHERE display_name IS NOT NULL
    UNION SELECT person_id, display_name FROM j5_a2a_prompt_answer WHERE display_name IS NOT NULL
    UNION SELECT person_id, display_name FROM j5_a2a_everyone_answer
      WHERE display_name IS NOT NULL
  `;
  for (const row of held) {
    const key = row.display_name
      .normalize("NFKC")
      .replace(/[[\]<>\s]+/g, " ")
      .trim()
      .normalize("NFKC")
      .toLowerCase()
      .normalize("NFKC")
      .trim()
      .replace(/\s+/gu, " ");
    if (key === "") continue;
    yield* sql`
      INSERT INTO j5_a2a_person_name (name_key, person_id) VALUES (${key}, ${row.person_id})
      ON CONFLICT DO NOTHING
    `;
  }
});
