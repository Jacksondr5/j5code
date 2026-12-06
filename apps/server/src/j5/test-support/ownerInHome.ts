import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../../config.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import { cliEnvironmentAuth } from "../sharing/AccessGate.ts";
import { PersonAccess } from "../sharing/PersonAccess.ts";

/**
 * Adds an Owner with no account, called `name`, to the home at `baseDir`, as `j5 pair` finds one:
 * in its `userdata`, or in `dev` for a home a dev server holds.
 */
export const ownerInHome = (
  baseDir: string,
  name: string,
  variant: "userdata" | "dev" = "userdata",
) => {
  const config = Layer.effect(
    ServerConfig.ServerConfig,
    Effect.gen(function* () {
      const base = yield* ServerConfig.ServerConfig;
      const paths = yield* ServerConfig.deriveServerPaths(
        baseDir,
        variant === "dev" ? new URL("http://localhost/") : undefined,
      );
      yield* ServerConfig.ensureServerDirectories(paths);
      return { ...base, ...paths };
    }),
  ).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), baseDir)));
  const migrated = SqlitePersistence.layerConfig.pipe(Layer.provide(config));
  const people = cliEnvironmentAuth(EnvironmentAuth.layerRuntime).pipe(Layer.provide(config));
  return Effect.gen(function* () {
    yield* Effect.scoped(Layer.build(migrated));
    yield* Effect.gen(function* () {
      const access = yield* PersonAccess;
      const owner = yield* access.createPerson({ displayName: name });
      yield* access.setLevel({
        personId: owner.personId,
        scope: { kind: "server" },
        level: "owner",
      });
    }).pipe(Effect.provide(people), Effect.scoped);
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)), Effect.orDie);
};
