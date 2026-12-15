// @effect-diagnostics nodeBuiltinImport:off - lists changed files with one synchronous git call.
import * as NodeChildProcess from "node:child_process";

const root = new URL("../..", import.meta.url);

// The same files check-changed.ts lists: changes since the merge base, plus untracked files.
const changedFiles = (base: string) =>
  [
    ["diff", "--name-only", "--no-renames", base, "--"],
    ["ls-files", "--others", "--exclude-standard"],
  ].flatMap((args) =>
    NodeChildProcess.execFileSync("git", args, { cwd: root, encoding: "utf8" })
      .split("\n")
      .filter(Boolean),
  );

// i18n:check scans these apps' sources, and the shared packages their gt.config.json files
// include, against their committed catalogs.
const touchesTranslations = (files: ReadonlyArray<string>) =>
  files.some(
    (file) =>
      /^(apps\/(web|mobile|desktop)|packages\/(client-runtime|shared))\//.test(file) ||
      file === "scripts/i18n-check.ts",
  );

// J5's own steps in check:changed (fork case fork-tools), run against the same merge base.
export const j5CheckSteps = (base: string) => [
  {
    name: "fork surface",
    args: ["exec", "node", "scripts/j5/check-fork-surface.ts", "--base", base],
  },
  ...(touchesTranslations(changedFiles(base))
    ? [{ name: "i18n catalogs", args: ["run", "i18n:check"] }]
    : []),
];
