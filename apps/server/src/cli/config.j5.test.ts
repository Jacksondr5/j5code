import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import { createDevRunnerEnv } from "../../../../scripts/dev-runner.ts";
import { setProcessEnv, setProcessHome } from "../j5/test-support/processEnv.ts";
import { resolveBaseDir } from "../os-jank.ts";
import { resolveServerConfig } from "./config.ts";

const NO_FLAGS = {
  mode: Option.none(),
  port: Option.none(),
  host: Option.none(),
  baseDir: Option.none(),
  cwd: Option.none(),
  devUrl: Option.none(),
  noBrowser: Option.none(),
  bootstrapFd: Option.none(),
  autoBootstrapProjectFromCwd: Option.none(),
  logWebSocketEvents: Option.none(),
  tailscaleServeEnabled: Option.none(),
  tailscaleServePort: Option.none(),
  lan: Option.none(),
};

// J5's home: `J5CODE_HOME` and `~/.j5code`, never an installed T3 Code's (FORK.md cases 15, 25).
it.layer(NodeServices.layer)("cli config resolution in J5", (it) => {
  it.effect("opens the explicit disposable home carried by the dev runner", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "j5-dev-server-home-" });
      const baseDir = path.join(root, "candidate");
      const upstreamHome = path.join(root, "upstream");
      const env = yield* createDevRunnerEnv({
        mode: "dev",
        baseEnv: { T3CODE_HOME: upstreamHome },
        serverOffset: 0,
        webOffset: 0,
        t3Home: baseDir,
        browser: false,
        autoBootstrapProjectFromCwd: false,
        logWebSocketEvents: undefined,
        host: "127.0.0.1",
        port: 14622,
        devUrl: undefined,
      });
      const resolved = yield* resolveServerConfig(NO_FLAGS, Option.none(), {
        startupPresentation: "headless",
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: Object.fromEntries(
                  Object.entries(env).flatMap(([key, value]) =>
                    value === undefined ? [] : [[key, value]],
                  ),
                ),
              }),
            ),
            NetService.layer,
          ),
        ),
      );

      assert.equal(resolved.baseDir, baseDir);
      assert.equal(resolved.stateDir, path.join(baseDir, "userdata"));
      assert.equal(resolved.dbPath, path.join(baseDir, "userdata", "statev2.sqlite"));
      assert.isFalse(yield* fs.exists(upstreamHome));
    }),
  );

  it.effect("uses ~/.j5code for a bare server without touching ~/.t3", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-cli-config-default-home-" });
      yield* setProcessHome(home);
      const resolved = yield* resolveServerConfig(NO_FLAGS, Option.none(), {
        startupPresentation: "headless",
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
            NetService.layer,
          ),
        ),
        Effect.provideService(HostProcess.HomeDirectory, home),
      );

      assert.equal(resolved.baseDir, path.join(home, ".j5code"));
      assert.equal(resolved.stateDir, path.join(home, ".j5code", "userdata"));
      assert.equal(yield* fs.exists(path.join(home, ".j5code")), true);
      assert.equal(yield* fs.exists(path.join(home, ".t3")), false);
      assert.equal(
        yield* resolveBaseDir(undefined).pipe(
          Effect.provideService(HostProcess.HomeDirectory, home),
        ),
        path.join(home, ".j5code"),
      );
    }),
  );

  it.effect("ignores an ambient T3CODE_HOME so an installed T3 Code never leaks in", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-cli-config-upstream-home-" });
      const upstreamHome = path.join(home, "upstream-t3");
      // Set on both the process and the config provider so a fallback read
      // through either path would be caught.
      yield* setProcessEnv({ HOME: home, USERPROFILE: home, T3CODE_HOME: upstreamHome });
      const resolved = yield* resolveServerConfig(NO_FLAGS, Option.none(), {
        startupPresentation: "headless",
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { T3CODE_HOME: upstreamHome } })),
            NetService.layer,
          ),
        ),
        Effect.provideService(HostProcess.HomeDirectory, home),
      );

      assert.equal(resolved.baseDir, path.join(home, ".j5code"));
      assert.equal(resolved.stateDir, path.join(home, ".j5code", "userdata"));
      assert.equal(yield* fs.exists(upstreamHome), false);
    }),
  );
});
