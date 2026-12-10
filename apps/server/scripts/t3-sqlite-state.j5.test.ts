import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { setProcessHome } from "../src/j5/test-support/processEnv.ts";
import { runSqliteState } from "./t3-sqlite-state.ts";

it.layer(NodeServices.layer)("t3-sqlite-state in J5", (it) => {
  it.effect("refuses mutation of either installed T3 or J5 home", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-sqlite-state-homes-" });
      yield* setProcessHome(home);
      for (const name of [".t3", ".j5code"]) {
        const baseDir = path.join(home, name);
        // The refusal comes before the database is opened; it only has to exist.
        yield* fs.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
        yield* fs.writeFileString(path.join(baseDir, "userdata", "statev2.sqlite"), "");
        const error = yield* runSqliteState({
          operation: "exec",
          baseDir,
          sql: "DELETE FROM fixtures",
        }).pipe(Effect.flip);
        assert.equal(error._tag, "SqliteStateSharedHomeMutationError");
      }
    }),
  );
});
