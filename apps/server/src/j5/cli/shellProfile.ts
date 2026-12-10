import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  hasJ5PathLine,
  J5_PATH_MARKER,
  shellProfilePaths,
  withoutJ5PathLines,
} from "@t3tools/shared/j5/shellProfile";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { agentCliDirectory } from "./agentPath.ts";
import {
  launcherOwnsVersionsDir,
  pinnedRuntimeVersionsDir,
  readPosixLauncherTarget,
} from "../../cloud/pinnedRuntime.ts";

/**
 * What `j5 uninstall` removes besides a home: the `j5` link and PATH line, when the link belongs
 * to this home or is missing (an orphaned line). Another home's link and line are left alone.
 */
export const planShellCleanup = Effect.fn("j5.cli.plan_shell_cleanup")(function* (baseDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const environment = yield* HostProcess.Environment;
  const home = environment["HOME"];
  const nothing = { profiles: [] as Array<string>, installerLink: undefined as string | undefined };
  if ((yield* HostProcess.Platform) === "win32" || !home) return nothing;

  const launcher = path.join(agentCliDirectory(path, baseDir), "j5");
  const command = path.join(home, ".local/bin/j5");
  const target = yield* fs.readLink(command).pipe(Effect.option);
  // Installers now write a script that execs the runtime; older ones wrote a link.
  const resolved = Option.isSome(target)
    ? Option.some(path.resolve(path.dirname(command), target.value))
    : Option.fromUndefinedOr(yield* readPosixLauncherTarget(command));
  // The installer links into this home's runtime; the desktop app's install
  // command links to its script in this home's `bin`.
  const owned =
    Option.isSome(resolved) &&
    (launcherOwnsVersionsDir(path, pinnedRuntimeVersionsDir(path, baseDir), resolved.value) ||
      resolved.value === launcher);
  if (
    !owned &&
    (Option.isSome(target) || (yield* fs.exists(command).pipe(Effect.orElseSucceed(() => true))))
  ) {
    return nothing;
  }

  const profiles: Array<string> = [];
  const files = shellProfilePaths({
    home,
    zdotdir: environment["ZDOTDIR"],
    xdgConfigHome: environment["XDG_CONFIG_HOME"],
  });
  for (const file of files) {
    const contents = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
    if (hasJ5PathLine(contents)) profiles.push(file);
  }
  return { profiles, installerLink: owned ? command : undefined };
});

/** Removes J5's PATH line from each file. A file it can't edit is named and left as is. */
export const removeJ5PathLines = Effect.fn("j5.cli.remove_path_lines")(function* (
  files: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  for (const file of files) {
    const removed = yield* fs.readFileString(file).pipe(
      Effect.flatMap((contents) => fs.writeFileString(file, withoutJ5PathLines(contents))),
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    yield* Console.log(
      removed
        ? `Removed the PATH line from ${file}.`
        : `Could not edit ${file}; delete its line ending in "${J5_PATH_MARKER}" yourself.`,
    );
  }
});
