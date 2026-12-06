import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runJ5A2AMigrations } from "../Migrations.ts";

it.effect("lets two people share a name, keeping the names recorded (People and access AC71)", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runJ5A2AMigrations({ toMigrationInclusive: 69 });
    yield* sql`
      INSERT INTO j5_a2a_human_person (person_id, is_local_operator, created_at, display_name, name_key)
      VALUES ('human:alex', 0, '2026-12-01T00:00:00.000Z', 'Alex Kim', 'alex kim')
    `;

    yield* runJ5A2AMigrations();

    yield* sql`
      INSERT INTO j5_a2a_human_person (person_id, is_local_operator, created_at, display_name)
      VALUES ('human:other-alex', 0, '2026-12-02T00:00:00.000Z', 'Alex Kim')
    `;
    assert.deepStrictEqual(
      yield* sql`SELECT person_id, display_name FROM j5_a2a_human_person ORDER BY created_at`,
      [
        { person_id: "human:alex", display_name: "Alex Kim" },
        { person_id: "human:other-alex", display_name: "Alex Kim" },
      ],
    );
    const personColumns = yield* sql<{ readonly name: string }>`
      SELECT name FROM pragma_table_info('j5_a2a_human_person')
    `;
    assert.notInclude(
      personColumns.map((column) => column.name),
      "name_key",
    );
    assert.deepStrictEqual(
      yield* sql`SELECT name FROM sqlite_master WHERE name = 'j5_a2a_human_person_name_key_idx'`,
      [],
    );
    const accountColumns = yield* sql<{ readonly name: string }>`
      SELECT name FROM pragma_table_info('j5_identity_account')
    `;
    assert.include(
      accountColumns.map((column) => column.name),
      "username",
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
