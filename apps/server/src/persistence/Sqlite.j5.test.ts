import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerOwnership from "../serverOwnership.ts";
import { runMigrations } from "./Migrations.ts";
import * as SqlitePersistence from "./Sqlite.ts";

const layerHome = ServerConfig.layerTest(process.cwd(), { prefix: "j5-sqlite-cli-" }).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.effect("does not migrate a J5 lane behind a running server", () =>
  Effect.gen(function* () {
    const { dbPath, serverRuntimeStatePath } = yield* ServerConfig.ServerConfig;
    yield* runMigrations().pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
    const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    yield* ServerOwnership.acquireServerOwnership(serverRuntimeStatePath).pipe(
      Effect.provide(ProcessRunner.layer),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provideService(HostProcess.Environment, {}),
    );

    const opened = yield* Effect.void.pipe(
      Effect.provide(SqlitePersistence.layerCliConfig),
      Effect.result,
    );

    assert.equal(opened._tag, "Failure");
    if (opened._tag === "Failure") {
      assert.instanceOf(opened.failure, SqlitePersistence.ServerOwnsDatabaseError);
    }
  }).pipe(Effect.scoped, Effect.provide(layerHome)),
);
