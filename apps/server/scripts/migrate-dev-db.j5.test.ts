import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  J5_A2A_MIGRATIONS_TABLE,
  migrationEntries,
  runJ5A2AMigrations,
} from "../src/j5/a2a/Migrations.ts";
import { setProcessHome } from "../src/j5/test-support/processEnv.ts";
import { runMigrations } from "../src/persistence/Migrations.ts";
import { dropResumableFamilies, runMigrateDevDb } from "./migrate-dev-db.ts";

const withDatabase = <A, E, R>(
  databasePath: string,
  effect: Effect.Effect<A, E, R | SqlClient.SqlClient>,
) => effect.pipe(Effect.provide(NodeSqliteClient.layer({ filename: databasePath })));

/** A migrated, empty install; upstream's fixture data isn't needed for J5's cases. */
const createFixtureSource = Effect.fn("createJ5MigrateDevDbFixtureSource")(function* (
  baseDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const databasePath = path.join(baseDir, "userdata", "statev2.sqlite");
  yield* fs.makeDirectory(path.dirname(databasePath), { recursive: true });
  yield* withDatabase(databasePath, runMigrations());
  return databasePath;
});

it.layer(NodeServices.layer)("migrate-dev-db in J5", (it) => {
  it.effect("runs J5's migrations before standing down J5 state", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sourceDir = yield* fs.makeTempDirectoryScoped({ prefix: "migrate-dev-db-j5-" });
      const destDir = yield* fs.makeTempDirectoryScoped({ prefix: "migrate-dev-db-j5-dest-" });
      const source = yield* createFixtureSource(sourceDir);
      // A live install a migration behind: its Crews table predates retired_with_captain (22),
      // a column the stand-down writes.
      yield* withDatabase(source, runJ5A2AMigrations({ toMigrationInclusive: 21 }));

      const result = yield* runMigrateDevDb(
        { baseDir: destDir, source, projects: 5, threadsPerProject: 10 },
        { sharedHome: sourceDir },
      );

      assert.deepStrictEqual(
        result.executedJ5Migrations,
        migrationEntries.filter(([id]) => id > 21).map(([id, name]) => `${id}_${name}`),
      );
      const [latest] = yield* withDatabase(
        result.databasePath,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql<{ id: number }>`
            SELECT MAX(migration_id) AS id FROM ${sql(J5_A2A_MIGRATIONS_TABLE)}`;
        }),
      );
      assert.equal(latest?.id, migrationEntries.at(-1)?.[0]);
    }),
  );

  it.effect("copies a child table that sqlite_master lists before its parent", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sourceDir = yield* fs.makeTempDirectoryScoped({ prefix: "migrate-dev-db-fk-" });
      const destDir = yield* fs.makeTempDirectoryScoped({ prefix: "migrate-dev-db-fk-dest-" });
      const source = yield* createFixtureSource(sourceDir);
      yield* withDatabase(
        source,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          // A migration that rebuilds a parent (create, copy, drop, rename) moves it after its
          // children in sqlite_master, as J5's 008_LifecycleClosure did to j5_a2a_exchange.
          yield* sql`CREATE TABLE fk_parent (id TEXT PRIMARY KEY)`;
          yield* sql`CREATE TABLE fk_child (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES fk_parent(id))`;
          yield* sql`CREATE TABLE fk_parent_new (id TEXT PRIMARY KEY)`;
          yield* sql`DROP TABLE fk_parent`;
          yield* sql`ALTER TABLE fk_parent_new RENAME TO fk_parent`;
          yield* sql`INSERT INTO fk_parent (id) VALUES ('parent-1')`;
          yield* sql`INSERT INTO fk_child (id, parent_id) VALUES ('child-1', 'parent-1')`;
        }),
      );

      const result = yield* runMigrateDevDb(
        { baseDir: destDir, source, projects: 5, threadsPerProject: 10 },
        { sharedHome: sourceDir },
      );

      const children = yield* withDatabase(
        result.databasePath,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql<{ id: string }>`SELECT id FROM fk_child`;
        }),
      );
      assert.deepStrictEqual(
        children.map((row) => row.id),
        ["child-1"],
      );
    }),
  );

  it.effect("fails loudly when the thread filter orphans a row", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sourceDir = yield* fs.makeTempDirectoryScoped({ prefix: "migrate-dev-db-orphan-" });
      const destDir = yield* fs.makeTempDirectoryScoped({ prefix: "migrate-dev-db-orphan-dest-" });
      const source = yield* createFixtureSource(sourceDir);
      yield* withDatabase(
        source,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO orchestration_v2_projection_threads
            (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
            VALUES ('archived-thread', 'project-kept', 'archived-thread', 'codex', 'full-access', 'default',
              '2026-08-01', '2026-08-05', '{"archivedAt":"2026-08-01"}')`;
          // No thread_id column, so the snapshot copies it whole while its archived parent stays behind.
          yield* sql`CREATE TABLE thread_notes (
            id TEXT PRIMARY KEY,
            about TEXT NOT NULL REFERENCES orchestration_v2_projection_threads(thread_id))`;
          yield* sql`INSERT INTO thread_notes (id, about) VALUES ('note-1', 'archived-thread')`;
        }),
      );

      const error = yield* runMigrateDevDb(
        { baseDir: destDir, source, projects: 5, threadsPerProject: 10 },
        { sharedHome: sourceDir },
      ).pipe(Effect.flip);
      // Upstream wraps only the copy's SQL failures in the snapshot phase error.
      assert.equal(error._tag, "MigrateDevDbOrphanedRowsError");
      if (error._tag === "MigrateDevDbOrphanedRowsError") {
        assert.include(error.references, "thread_notes -> orchestration_v2_projection_threads");
      }
    }),
  );

  it.effect("fails loudly on a J5 migration slot collision", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sourceDir = yield* fs.makeTempDirectoryScoped({ prefix: "migrate-dev-db-j5-slot-" });
      const destDir = yield* fs.makeTempDirectoryScoped({
        prefix: "migrate-dev-db-j5-slot-dest-",
      });
      const source = yield* createFixtureSource(sourceDir);
      yield* withDatabase(
        source,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* runJ5A2AMigrations();
          yield* sql`UPDATE ${sql(J5_A2A_MIGRATIONS_TABLE)}
            SET name = 'SomebodyElsesMigration' WHERE migration_id = 1`;
        }),
      );

      const error = yield* runMigrateDevDb(
        { baseDir: destDir, source, projects: 5, threadsPerProject: 10 },
        { sharedHome: sourceDir },
      ).pipe(Effect.flip);
      assert.equal(error._tag, "MigrateDevDbSlotCollisionError");
      if (error._tag === "MigrateDevDbSlotCollisionError") {
        assert.equal(error.codeName, "EpicCommunicationLedger");
      }
    }),
  );

  it.effect("refuses to rebuild either installed T3 or J5 home", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "migrate-dev-db-homes-" });
      yield* setProcessHome(home);
      for (const name of [".t3", ".j5code"]) {
        const baseDir = path.join(home, name);
        const source = yield* createFixtureSource(baseDir);
        const error = yield* runMigrateDevDb({
          baseDir,
          source,
          projects: 5,
          threadsPerProject: 10,
        }).pipe(Effect.flip);
        assert.equal(error._tag, "MigrateDevDbSharedHomeError");
        // Dropping resumable threads in place refuses it too, before it opens the file.
        const refused = yield* Effect.flip(dropResumableFamilies(source));
        assert.equal(refused._tag, "MigrateDevDbSharedHomeError");
      }
    }),
  );
});
