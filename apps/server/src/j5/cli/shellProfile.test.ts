import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { J5_PATH_MARKER } from "@t3tools/shared/j5/shellProfile";

import { posixLauncherScript } from "../../cloud/pinnedRuntime.ts";
import { planShellCleanup, removeJ5PathLines } from "./shellProfile.ts";

// A person's home with an installed J5: the installer's link, a profile
// carrying J5's line, and one without.
const makeHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "j5-shell-cleanup-" });
  const baseDir = path.join(home, ".j5code");
  const command = path.join(home, ".local/bin/j5");
  const executable = path.join(baseDir, "runtime/versions/1.0.0/j5");
  yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
  yield* fs.writeFileString(executable, "");
  yield* fs.makeDirectory(path.dirname(command), { recursive: true });
  yield* fs.symlink(executable, command);
  const before = "alias ll='ls -l'\nexport EDITOR=vim\n";
  yield* fs.writeFileString(
    path.join(home, ".zshrc"),
    `${before}export PATH="$PATH:${home}/.local/bin" ${J5_PATH_MARKER}\n`,
  );
  yield* fs.writeFileString(path.join(home, ".bashrc"), before);
  return { home, baseDir, command, before };
});

const plan = (home: string, baseDir: string) =>
  planShellCleanup(baseDir).pipe(Effect.provideService(HostProcess.Environment, { HOME: home }));

it.layer(NodeServices.layer)("j5 uninstall's shell cleanup", (it) => {
  it.effect("takes the installer's link and only J5's line, however uninstall was started", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { home, baseDir, command, before } = yield* makeHome;

      const { profiles, installerLink } = yield* plan(home, baseDir);
      assert.equal(installerLink, command);
      assert.deepStrictEqual(profiles, [path.join(home, ".zshrc")]);
      // Installers now write a launcher script, not a link; it is the installer's too.
      const executable = yield* fs.realPath(command);
      yield* fs.remove(command);
      yield* fs.writeFileString(command, posixLauncherScript(executable), { mode: 0o755 });
      assert.equal((yield* plan(home, baseDir)).installerLink, command);

      yield* removeJ5PathLines(profiles);
      assert.equal(yield* fs.readFileString(path.join(home, ".zshrc")), before);
      assert.equal(yield* fs.readFileString(path.join(home, ".bashrc")), before);
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );

  it.effect("takes the link the desktop app's install command made", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { home, baseDir, command } = yield* makeHome;
      yield* fs.remove(command);
      yield* fs.symlink(path.join(baseDir, "bin/j5"), command);

      const { profiles, installerLink } = yield* plan(home, baseDir);
      assert.equal(installerLink, command);
      assert.deepStrictEqual(profiles, [path.join(home, ".zshrc")]);
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );

  it.effect("leaves another home's j5 and its line alone", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { home } = yield* makeHome;
      // An agent uninstalling its scratch home while the real install stays.
      assert.deepStrictEqual(yield* plan(home, path.join(home, "scratch/.j5code")), {
        profiles: [],
        installerLink: undefined,
      });
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );

  it.effect("takes an orphaned line once no j5 is left, including from .profile", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "j5-shell-cleanup-orphan-" });
      const profile = path.join(home, ".profile");
      const before = "export NAME=Ren\u00e9\n";
      yield* fs.writeFileString(
        profile,
        `${before}export PATH="$PATH:${home}/.local/bin" ${J5_PATH_MARKER}\n`,
      );

      const { profiles } = yield* plan(home, path.join(home, ".j5code"));
      assert.deepStrictEqual(profiles, [profile]);

      yield* removeJ5PathLines(profiles);
      assert.equal(yield* fs.readFileString(profile), before);
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );
});
