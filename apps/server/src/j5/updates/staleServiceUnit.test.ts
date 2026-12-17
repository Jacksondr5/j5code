import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { repointStaleServiceUnit } from "./staleServiceUnit.ts";

const OLD = "0.0.49-nightly.20261010.2";
const ACTIVE = "0.0.55-nightly.20261207.41";
const TARGET = "0.0.55-nightly.20261209.43";
const REPOINTING = "0.0.54-nightly.20261125.27";

const systemdUnit = (home: string, version: string) =>
  [
    "[Service]",
    `Environment=J5CODE_HOME=${home}`,
    "Environment=T3_BOOT_SERVICE_UNIT=j5code.service",
    `ExecStart=${home}/runtime/versions/${version}/j5 __service-launcher`,
    "",
  ].join("\n");

const launchdPlist = (home: string, version: string) =>
  [
    "<plist><dict>",
    "<key>J5CODE_HOME</key>",
    `<string>${home}</string>`,
    "<key>ProgramArguments</key>",
    "<array>",
    `<string>${home}/runtime/versions/${version}/j5</string>`,
    "<string>__service-launcher</string>",
    "</array>",
    "</dict></plist>",
    "",
  ].join("\n");

it.layer(NodeServices.layer)("a unit an old launcher left behind", (it) => {
  it.effect(
    "points this home's unit at the selected runtime, never a trial's target or an older one",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "j5-stale-unit-" });
        const unitPath = path.join(home, "j5code.service");
        yield* fs.makeDirectory(path.join(home, "runtime"));
        const pending = {
          id: "update-1",
          fromVersion: ACTIVE,
          targetVersion: TARGET,
          dbPath: path.join(home, "userdata/statev2.sqlite"),
          status: "pending",
        };

        const cases = [
          {
            name: "systemd, idle",
            render: systemdUnit,
            unitVersion: OLD,
            update: undefined,
            expected: ACTIVE,
          },
          {
            name: "launchd, idle",
            render: launchdPlist,
            unitVersion: OLD,
            update: undefined,
            expected: ACTIVE,
          },
          {
            name: "during a trial",
            render: systemdUnit,
            unitVersion: OLD,
            update: pending,
            expected: ACTIVE,
          },
          {
            name: "already current",
            render: systemdUnit,
            unitVersion: ACTIVE,
            update: undefined,
            expected: undefined,
          },
          {
            name: "newer than selected",
            render: systemdUnit,
            unitVersion: TARGET,
            update: undefined,
            expected: undefined,
          },
          {
            name: "a launcher that repoints itself",
            render: systemdUnit,
            unitVersion: REPOINTING,
            update: undefined,
            expected: undefined,
          },
          {
            name: "another home's unit",
            render: systemdUnit,
            unitVersion: OLD,
            update: undefined,
            expected: undefined,
            unitHome: "/home/someone/.j5code",
          },
        ];
        for (const testCase of cases) {
          yield* fs.writeFileString(
            path.join(home, "runtime/service-state.json"),
            JSON.stringify({ protocol: 4, activeVersion: ACTIVE, update: testCase.update }),
          );
          const before = testCase.render(testCase.unitHome ?? home, testCase.unitVersion);
          yield* fs.writeFileString(unitPath, before, { mode: 0o644 });
          let reloads = 0;
          const result = yield* repointStaleServiceUnit({
            baseDir: home,
            unitPath,
            reload: Effect.sync(() => void reloads++),
          });

          const after = yield* fs.readFileString(unitPath);
          if (testCase.expected === undefined) {
            assert.isUndefined(result, testCase.name);
            assert.equal(after, before, testCase.name);
            assert.equal(reloads, 0, testCase.name);
          } else {
            assert.deepStrictEqual(result, { fromVersion: OLD, toVersion: testCase.expected });
            assert.equal(after, testCase.render(home, testCase.expected), testCase.name);
            assert.equal(reloads, 1, testCase.name);
            assert.equal((yield* fs.stat(unitPath)).mode & 0o777, 0o644, testCase.name);
          }
        }
      }),
  );
});
