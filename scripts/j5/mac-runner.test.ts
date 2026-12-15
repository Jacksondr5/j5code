// @effect-diagnostics nodeBuiltinImport:off - runs the runner's guard script from a temporary folder.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import {
  MacRunnerRefusal,
  macRunnerConfigPath,
  parseArgs,
  parseMacRunnerConfig,
  remotePath,
} from "./mac-runner.ts";

const REPO = "Owner/repo";

const BASH = NodeChildProcess.spawnSync("bash", ["-c", "command -v bash"], {
  encoding: "utf8",
}).stdout.trim();

// Runs the guard as the runner does: a child of Runner.Worker, with a fake launchctl on PATH.
const runGuard = (env: Record<string, string>, allowedRepo: string | null = REPO) => {
  using folder = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "mac-runner-guard-"));
  const path = (...parts: ReadonlyArray<string>) => NodePath.join(folder.path, ...parts);
  for (const dir of ["bin", "state", "fakebin"]) NodeFS.mkdirSync(path(dir));
  const guard = path("bin", "mac-runner-guard.sh");
  NodeFS.copyFileSync(new URL("mac-runner-guard.sh", import.meta.url), guard);
  if (allowedRepo !== null) NodeFS.writeFileSync(path("bin", "allowed-repo"), `${allowedRepo}\n`);
  NodeFS.writeFileSync(
    path("fakebin", "launchctl"),
    `#!/bin/sh\necho "$*" >> '${path("launchctl.log")}'\n`,
    { mode: 0o755 },
  );
  NodeFS.copyFileSync(BASH, path("Runner.Worker"));
  NodeFS.chmodSync(path("Runner.Worker"), 0o755);
  const result = NodeChildProcess.spawnSync(
    path("Runner.Worker"),
    ["-c", `bash '${guard}'; echo "hook exit $?"`],
    { env: { PATH: `${path("fakebin")}:${process.env.PATH ?? ""}`, ...env }, encoding: "utf8" },
  );
  const read = (file: string) => (NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : "");
  return {
    allowed: result.stdout.includes("hook exit 0"),
    workerKilled: result.signal === "SIGKILL",
    stderr: result.stderr,
    launchctl: read(path("launchctl.log")),
    refused: read(path("state", "refused")),
  };
};

const dispatch = (ref: string) => ({
  GITHUB_REPOSITORY: REPO,
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: ref,
});

describe("mac-runner-guard.sh", () => {
  it.each([
    ["j5/main", dispatch("refs/heads/j5/main"), true],
    ["a release branch", dispatch("refs/heads/j5/release-0.0.56"), true],
    ["a preview branch", dispatch("refs/heads/j5/preview-connect"), true],
    ["a release tag", dispatch("refs/tags/v0.0.56"), true],
    ["a feature branch", dispatch("refs/heads/j5code/some-feature"), false],
    ["a branch that only starts like j5/main", dispatch("refs/heads/j5/main-x"), false],
    ["a pull request ref", dispatch("refs/pull/12/merge"), false],
    ["a tag without the v", dispatch("refs/tags/0.0.56"), false],
    [
      "a pull_request event",
      { ...dispatch("refs/heads/j5/main"), GITHUB_EVENT_NAME: "pull_request" },
      false,
    ],
    ["a push", { ...dispatch("refs/heads/j5/main"), GITHUB_EVENT_NAME: "push" }, false],
    ["a schedule", { ...dispatch("refs/heads/j5/main"), GITHUB_EVENT_NAME: "schedule" }, false],
    [
      "another repository",
      { ...dispatch("refs/heads/j5/main"), GITHUB_REPOSITORY: "fork/repo" },
      false,
    ],
    ["no environment", {}, false],
  ])("%s", (_name, env, allowed) => {
    const result = runGuard(env);
    assert.strictEqual(result.allowed, allowed);
    // A refused job's worker dies before it can run always() or post steps, and the runner goes too.
    assert.strictEqual(result.workerKilled, !allowed);
    assert.strictEqual(result.launchctl.includes("bootout gui/"), !allowed);
    assert.strictEqual(result.refused !== "", !allowed);
  });

  it("refuses everything when no repository is configured", () => {
    const result = runGuard(dispatch("refs/heads/j5/main"), null);
    assert.isTrue(result.workerKilled);
    assert.include(result.stderr, "no repository is configured");
  });

  it("kills nothing when its parent is not the runner's worker", () => {
    using folder = NodeFS.mkdtempDisposableSync(
      NodePath.join(NodeOS.tmpdir(), "mac-runner-guard-"),
    );
    const guard = NodePath.join(folder.path, "mac-runner-guard.sh");
    NodeFS.copyFileSync(new URL("mac-runner-guard.sh", import.meta.url), guard);
    const result = NodeChildProcess.spawnSync(
      "bash",
      ["-c", `bash '${guard}'; echo "hook exit $?"`],
      {
        env: { PATH: process.env.PATH ?? "" },
        encoding: "utf8",
      },
    );
    assert.include(result.stdout, "hook exit 1");
  });
});

describe("macRunnerConfigPath", () => {
  it("is under the config home unless a path is named", () => {
    assert.strictEqual(macRunnerConfigPath({}, "/h"), "/h/.config/j5code/mac-runner.json");
    assert.strictEqual(
      macRunnerConfigPath({ XDG_CONFIG_HOME: "/x" }, "/h"),
      "/x/j5code/mac-runner.json",
    );
    assert.strictEqual(
      macRunnerConfigPath({ J5_MAC_RUNNER_CONFIG: "~/m.json" }, "/h"),
      "/h/m.json",
    );
  });
});

describe("parseMacRunnerConfig", () => {
  const parse = (text: string | undefined) => parseMacRunnerConfig({ path: "/cfg.json", text });

  it("needs only the SSH destination", () => {
    assert.deepEqual(parse(JSON.stringify({ ssh: "mac" })), {
      path: "/cfg.json",
      ssh: "mac",
      runnerDir: "~/j5-mac-runner",
      repo: "Jacksondr5/j5code",
    });
    assert.deepEqual(parse(JSON.stringify({ ssh: "m", runnerDir: "/opt/r", repo: "a/b" })), {
      path: "/cfg.json",
      ssh: "m",
      runnerDir: "/opt/r",
      repo: "a/b",
    });
  });

  it.each([
    ["no file", undefined, "there is no file"],
    ["bad JSON", "{", "is not valid JSON"],
    ["no ssh", "{}", "ssh is required"],
    ["an ssh option", JSON.stringify({ ssh: "-oProxyCommand=x" }), "not an option"],
    ["an unknown key", JSON.stringify({ ssh: "m", host: "x" }), "host is not a setting"],
    [
      "a relative runner folder",
      JSON.stringify({ ssh: "m", runnerDir: "runner" }),
      "runnerDir must be",
    ],
    [
      "a quote in the runner folder",
      JSON.stringify({ ssh: "m", runnerDir: "~/a'b" }),
      "runnerDir must be",
    ],
    [
      "the home folder itself",
      JSON.stringify({ ssh: "m", runnerDir: "~/" }),
      "a folder of its own",
    ],
    ["a malformed repo", JSON.stringify({ ssh: "m", repo: "a/b; x" }), "owner/name"],
  ])("refuses %s", (_name, text, message) => {
    assert.throws(() => parse(text), MacRunnerRefusal, message);
  });
});

describe("remotePath", () => {
  it("expands ~/ on the Mac and quotes the rest", () => {
    assert.strictEqual(remotePath("~/j5 runner"), `"$HOME"/'j5 runner'`);
    assert.strictEqual(remotePath("/opt/r"), `'/opt/r'`);
  });
});

describe("parseArgs", () => {
  it("runs two jobs unless told otherwise", () => {
    assert.deepEqual(parseArgs(["start"]), { command: "start", jobs: 2 });
    assert.deepEqual(parseArgs(["start", "--jobs", "1"]), { command: "start", jobs: 1 });
    assert.deepEqual(parseArgs(["stop"]), { command: "stop", jobs: 2 });
  });

  it.each([
    [[]],
    [["run"]],
    [["start", "--jobs"]],
    [["start", "--jobs", "0"]],
    [["stop", "--jobs", "1"]],
  ])("refuses %j", (argv) => {
    assert.throws(() => parseArgs(argv), MacRunnerRefusal);
  });
});
