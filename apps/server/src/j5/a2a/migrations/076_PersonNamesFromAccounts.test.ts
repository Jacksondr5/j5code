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

it.effect("names everyone already bound by their account, exactly as sent (AC55, AC70)", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runJ5A2AMigrations({ toMigrationInclusive: 69 });
    const at = "2026-12-01T00:00:00.000Z";
    for (const [id, name] of [
      ["human:named", "Owner-given"],
      ["human:email", "Typed"],
      ["human:blank", "Kept"],
      ["human:unbound", "Local"],
    ] as const) {
      yield* sql`
        INSERT INTO j5_a2a_human_person (person_id, is_local_operator, created_at, display_name)
        VALUES (${id}, 0, ${at}, ${name})
      `;
    }
    for (const [account, person, email, name] of [
      ["account:named", "human:named", "dana@example.test", " Dana [ops] "],
      ["account:email", "human:email", "rowan.ito@example.test", null],
      ["account:blank", "human:blank", null, "  "],
      ["account:waiting", null, "new@example.test", "New"],
    ] as const) {
      yield* sql`
        INSERT INTO j5_identity_account (
          account_id, issuer, subject, email, name, person_id, bound_at
        ) VALUES (
          ${account}, 'https://connect.example.test', ${account}, ${email}, ${name}, ${person},
          ${person === null ? null : at}
        )
      `;
    }

    yield* runJ5A2AMigrations();

    assert.deepStrictEqual(
      yield* sql`SELECT person_id, display_name FROM j5_a2a_human_person ORDER BY person_id`,
      [
        { person_id: "human:blank", display_name: "Kept" },
        { person_id: "human:email", display_name: "rowan.ito" },
        { person_id: "human:named", display_name: " Dana [ops] " },
        { person_id: "human:unbound", display_name: "Local" },
      ],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
