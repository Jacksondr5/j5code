import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Every name each person has held, folded as an agent reads it, so a name two people ever shared
// is told with the person id (People and access AC78). Filled from the names people hold now,
// removed people included, and those recorded on past messages, answers and notes. The fold is inlined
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
  // A note to an agent named who could write by label alone, `<name> (<level>)`, so a name
  // someone had only while they were listed survives there.
  const notes = yield* sql<{ readonly told_json: string }>`
    SELECT DISTINCT told_json FROM j5_a2a_message_author WHERE told_json IS NOT NULL
  `;
  const listed = notes.flatMap((note) =>
    (
      JSON.parse(note.told_json) as ReadonlyArray<{
        readonly personId: string;
        readonly level: string;
        readonly label: string;
      }>
    ).flatMap((writer) => {
      const suffix = ` (${writer.level})`;
      return writer.label.endsWith(suffix)
        ? [{ person_id: writer.personId, display_name: writer.label.slice(0, -suffix.length) }]
        : [];
    }),
  );
  const recorded = new Set<string>();
  for (const row of [...held, ...listed]) {
    const key = row.display_name
      .normalize("NFKC")
      .replace(
        /("[^"\n]*"|[^\s@,;:()<>"'[\]]+)@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+/gu,
        (_, local: string) => (local.startsWith('"') ? local.slice(1, -1) : local),
      )
      .replace(/[[\]<>\s]+/g, " ")
      .trim()
      .normalize("NFKC")
      .toLowerCase()
      .normalize("NFKC")
      .trim()
      .replace(/\s+/gu, " ");
    const pair = JSON.stringify([key, row.person_id]);
    if (key === "" || recorded.has(pair)) continue;
    recorded.add(pair);
    yield* sql`
      INSERT INTO j5_a2a_person_name (name_key, person_id) VALUES (${key}, ${row.person_id})
      ON CONFLICT DO NOTHING
    `;
  }
});
