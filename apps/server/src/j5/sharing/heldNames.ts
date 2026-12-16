import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { personNameInLine } from "./authorLabel.ts";
import { personNameKey } from "./personNames.ts";

/**
 * The names each person has ever held, so that a name two people have shared, now or before, is
 * told to agents with the person id (People and access AC78). A name is folded as an agent reads
 * it: two names the author's line would show alike, or that differ only in case, are one name.
 */

export const heldNameKey = (name: string) => personNameKey(personNameInLine(name));

/** Records that a person holds a name. Every way a person is named calls it. */
export const recordHeldName = (sql: SqlClient.SqlClient, personId: string, name: string) => {
  const key = heldNameKey(name);
  return key === ""
    ? Effect.void
    : sql`
        INSERT INTO j5_a2a_person_name (name_key, person_id) VALUES (${key}, ${personId})
        ON CONFLICT DO NOTHING
      `.pipe(Effect.asVoid);
};

/** Which of these names more than one person has ever held, as `heldNameKey`s. */
export const sharedNameKeys = Effect.fn("j5.sharing.heldNames.sharedNameKeys")(function* (
  sql: SqlClient.SqlClient,
  names: ReadonlyArray<string | null>,
) {
  const keys = [
    ...new Set(names.flatMap((name) => (name === null ? [] : [heldNameKey(name)]))),
  ].filter((key) => key !== "");
  if (keys.length === 0) return new Set<string>();
  const rows = yield* sql<{ readonly name_key: string }>`
    SELECT name_key FROM j5_a2a_person_name
    WHERE name_key IN ${sql.in(keys)}
    GROUP BY name_key HAVING COUNT(*) > 1
  `;
  return new Set(rows.map((row) => row.name_key));
});

/** Whether more than one person has ever held this name. */
export const nameShared = (sql: SqlClient.SqlClient, name: string | null) =>
  sharedNameKeys(sql, [name]).pipe(
    Effect.map((shared) => name !== null && shared.has(heldNameKey(name))),
  );
