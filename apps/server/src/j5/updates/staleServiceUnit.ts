import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { bootServiceUnitPath } from "../../cloud/bootService.ts";
import { acquireServiceSelectionLock } from "../../cloud/serviceSelectionLock.ts";
import {
  compareExactServiceVersions,
  decodeServiceUnit,
  isExactServiceVersion,
  SERVICE_STATE_FILE,
  SERVICE_UNIT_ENV,
  serviceUnitBaseDirOf,
} from "../../cloud/serviceProtocol.ts";
import * as ServiceLauncherClient from "../../cloud/serviceLauncherClient.ts";
import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";
import { forkParked } from "../../serverActivation.ts";
import { readServiceState } from "../../serviceLauncher.ts";

// J5 launchers from the `j5` rename until 0.0.54 report protocol 4 but never repoint the
// unit, so it stays on their runtime. Delete this module once pre-0.0.54 J5 launchers age out;
// upstream's own repair is pingdotgg/t3code#52168.

// Every 0.0.54 build, nightlies included, carries the launcher's own repoint.
const FIRST_REPOINTING_LAUNCHER = "0.0.54-0";

// Copied from upstream's SERVICE_UNIT_PROGRAMS in serviceLauncher.ts: systemd and launchd only.
const SERVICE_UNIT_PROGRAMS = [
  /^(ExecStart=.*?[\\/]runtime[\\/]versions[\\/])([^\\/\s"]+)([\\/]j5)(?=["\s])/m,
  /(<string>[^<]*?[\\/]runtime[\\/]versions[\\/])([^\\/<]+)([\\/]j5<\/string>\s*<string>__service-launcher<\/string>)/,
] as const;

class StaleServiceUnitError extends Schema.TaggedError<StaleServiceUnitError>()(
  "StaleServiceUnitError",
  { step: Schema.String, cause: Schema.Defect() },
) {}

const fail = (step: string) => (cause: unknown) => new StaleServiceUnitError({ step, cause });

/** Upstream's repointServiceUnit, only for a launcher that cannot repoint itself. A unit names
 * the runtime whose launcher the service runs. Never moves a unit back to an older runtime. */
function repointServiceUnit(contents: string, version: string) {
  for (const program of SERVICE_UNIT_PROGRAMS) {
    const match = program.exec(contents);
    if (match === null) continue;
    const [, prefix = "", current = "", suffix = ""] = match;
    if (
      !isExactServiceVersion(current) ||
      compareExactServiceVersions(current, FIRST_REPOINTING_LAUNCHER) >= 0 ||
      compareExactServiceVersions(current, version) >= 0
    ) {
      return undefined;
    }
    return {
      fromVersion: current,
      contents: contents.replace(program, () => `${prefix}${version}${suffix}`),
    };
  }
  return undefined;
}

/** Points the unit at the selected runtime, as a newer launcher does after a commit. */
export const repointStaleServiceUnit = Effect.fn("j5.updates.repoint_stale_service_unit")(
  function* (input: {
    readonly baseDir: string;
    readonly unitPath: string;
    readonly reload: Effect.Effect<void, StaleServiceUnitError>;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // The lease the launcher and `j5 service install` take for unit writes.
    yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () => acquireServiceSelectionLock(input.unitPath),
        catch: fail("locking the unit"),
      }),
      (release) =>
        Effect.try({ try: release, catch: fail("unlocking the unit") }).pipe(Effect.ignore),
    );
    // A trial's target is not selected until the launcher commits it.
    const { activeVersion } = yield* Effect.tryPromise({
      try: () => readServiceState(path.join(input.baseDir, "runtime", SERVICE_STATE_FILE)),
      catch: fail("reading the service state"),
    });
    const contents = decodeServiceUnit(yield* fs.readFile(input.unitPath));
    const unitBaseDir = serviceUnitBaseDirOf(contents);
    const real = (directory: string) =>
      fs.realPath(directory).pipe(Effect.orElseSucceed(() => path.resolve(directory)));
    if (unitBaseDir === undefined || (yield* real(unitBaseDir)) !== (yield* real(input.baseDir))) {
      return undefined;
    }
    const repointed = repointServiceUnit(contents, activeVersion);
    if (repointed === undefined) return undefined;
    const { mode } = yield* fs.stat(input.unitPath);
    const next = `${input.unitPath}.j5-repoint`;
    yield* fs.writeFileString(next, repointed.contents, { mode: mode & 0o777 });
    yield* fs.rename(next, input.unitPath);
    yield* input.reload;
    return { fromVersion: repointed.fromVersion, toVersion: activeVersion };
  },
  Effect.scoped,
);

/** The new launcher runs from the next service restart. Task Scheduler is not supported here. */
const repairStaleServiceUnit = Effect.fn("j5.updates.repair_stale_service_unit")(function* (
  baseDir: string,
) {
  const launcher = yield* ServiceLauncherClient.ServiceLauncherClient;
  const platform = yield* HostProcess.Platform;
  const unitName = (yield* HostProcess.Environment)[SERVICE_UNIT_ENV]?.trim();
  if (!launcher.managed || !unitName) return;
  if (platform !== "linux" && platform !== "darwin") return;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const defaultUnitPath = yield* bootServiceUnitPath();
  if (defaultUnitPath === undefined) return;
  // launchd reads the plist again at bootstrap; systemd keeps a loaded copy.
  const reload =
    platform === "linux"
      ? runner
          .run({
            command: "systemctl",
            args: ["--user", "daemon-reload"],
            timeout: Duration.seconds(30),
          })
          .pipe(
            Effect.mapError(fail("reloading systemd")),
            Effect.flatMap((result) =>
              result.code === 0
                ? Effect.void
                : Effect.fail(fail("reloading systemd")(`exited with ${result.code}`)),
            ),
          )
      : Effect.void;
  const repointed = yield* repointStaleServiceUnit({
    baseDir,
    unitPath: path.join(path.dirname(defaultUnitPath), path.basename(unitName)),
    reload,
  });
  if (repointed === undefined) return;
  yield* Effect.logWarning(
    `The service unit ran j5@${repointed.fromVersion}'s launcher; pointed it at j5@${repointed.toVersion}. Restart the service (\`j5 service restart\`) to use the new launcher.`,
  );
});

// After activation: a trial child reads the version its launcher committed.
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { baseDir } = yield* ServerConfig.ServerConfig;
    yield* repairStaleServiceUnit(baseDir).pipe(
      Effect.provide(ProcessRunner.layer),
      Effect.ignoreCause({
        log: "Warn",
        message: "Could not point the service unit at the selected runtime",
      }),
      forkParked,
    );
  }),
);
