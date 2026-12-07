import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { heldNameKey } from "../../sharing/heldNames.ts";
import { runJ5A2AMigrations } from "../Migrations.ts";

it.effect(
  "records the names people hold and held before, folded as the server folds them (People and access AC78)",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runJ5A2AMigrations({ toMigrationInclusive: 76 });
      const at = "2026-12-01T00:00:00.000Z";
      yield* sql`
        INSERT INTO j5_a2a_human_person (person_id, is_local_operator, created_at, display_name, removed_at)
        VALUES
          ('human:alex', 0, ${at}, 'Alex Kim', NULL),
          ('human:gone', 0, ${at}, '[alex  KIM]', ${at}),
          ('human:mailed', 0, ${at}, '"Mo Ito"＠old.example', NULL),
          ('human:nested', 0, ${at}, '"alex@example.test"@new.example', NULL),
          ('human:renamed', 0, ${at}, 'Sam', NULL),
          ('human:unnamed', 1, ${at}, NULL, NULL)
      `;
      yield* sql`
        INSERT INTO j5_a2a_message_author (
          thread_id, message_id, person_id, display_name, level, stored_prefix, created_at
        ) VALUES ('thread:a', 'message:a', 'human:renamed', 'Ｐｒｉｙａ', 'collaborator', '', ${at})
      `;

      yield* sql`
        INSERT INTO j5_a2a_message_author (
          thread_id, message_id, person_id, display_name, level, told_json, stored_prefix,
          created_at
        ) VALUES (
          'thread:a', 'message:b', 'human:unnamed', NULL, 'owner',
          ${JSON.stringify([
            { personId: "human:unnamed", level: "owner", label: "an owner" },
            { personId: "human:listed", level: "collaborator", label: "Rowan (QA) (collaborator)" },
          ])},
          '', ${at}
        )
      `;
      yield* runJ5A2AMigrations();

      const rows = yield* sql<{ readonly name_key: string; readonly person_id: string }>`
        SELECT name_key, person_id FROM j5_a2a_person_name ORDER BY person_id, name_key
      `;
      assert.deepStrictEqual(rows, [
        { name_key: "alex kim", person_id: "human:alex" },
        { name_key: "alex kim", person_id: "human:gone" },
        { name_key: "rowan (qa)", person_id: "human:listed" },
        { name_key: "mo ito", person_id: "human:mailed" },
        { name_key: "alex", person_id: "human:nested" },
        { name_key: "priya", person_id: "human:renamed" },
        { name_key: "sam", person_id: "human:renamed" },
      ]);
      // Folded as the server folds a name it records.
      assert.deepStrictEqual(
        ["Alex Kim", "[alex  KIM]", "Ｐｒｉｙａ", "Sam", '"Mo Ito"＠old.example'].map(heldNameKey),
        ["alex kim", "alex kim", "priya", "sam", "mo ito"],
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
