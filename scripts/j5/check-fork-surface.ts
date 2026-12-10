// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - a synchronous CI check run as a standalone Node script.
// Fails when fork/cases and `git diff <pin>` disagree: a modified upstream file no case lists
// (brand-only files excepted), a case path that equals the pin or is not upstream's, or a case
// file with an unknown key, a missing field or text over its cap. It also fails when the branch
// grows the fork surface (modified upstream files, or lines of J5's diff in them) since its base,
// unless FORK_SURFACE_INCREASE=1, which J5 CI sets from the `fork-surface-increase` label.
//
//   node scripts/j5/check-fork-surface.ts [--base <ref>]   default base: the merge base with origin/j5/main
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  branchBase,
  CASES_DIR,
  growthProblem,
  loadCases,
  readBranchRows,
  readBrandOnly,
  readPins,
  readSurface,
  repoRoot,
  surfaceGrowth,
  surfaceProblems,
} from "./fork-cases.ts";

if (import.meta.main) {
  const args = process.argv.slice(2);
  const baseIndex = args.indexOf("--base");
  if (
    args.length !== (baseIndex === -1 ? 0 : 2) ||
    (baseIndex !== -1 && args[baseIndex + 1] === undefined)
  ) {
    console.error("Usage: node scripts/j5/check-fork-surface.ts [--base <ref>]");
    process.exit(2);
  }
  const root = repoRoot();
  const { pin } = readPins(root);
  const { cases, errors } = loadCases(NodePath.join(root, CASES_DIR));
  const surface = readSurface(root, pin);
  const listed = new Set(cases.flatMap((c) => c.paths));
  const unlisted = [...surface.modified]
    .filter(([path, status]) => status === "M" && !listed.has(path))
    .map(([path]) => path);
  const brandOnly = readBrandOnly(root, pin, unlisted);
  const problems = [
    ...errors,
    ...surfaceProblems({
      cases,
      surface,
      brandOnly,
      exists: (path) => NodeFS.existsSync(NodePath.join(root, path)),
    }),
  ];
  const base = branchBase(root, baseIndex === -1 ? undefined : args[baseIndex + 1]);
  const growth = growthProblem(
    surfaceGrowth(readBranchRows(root, surface, base)),
    process.env.FORK_SURFACE_INCREASE === "1",
  );
  if (growth !== null) problems.push(growth);
  if (problems.length > 0) {
    console.error(`Fork surface: ${problems.length} problems against the pin ${pin.slice(0, 10)}.`);
    for (const problem of problems) console.error(`- ${problem}`);
    console.error("Look a file or case up with: vp run fork:why <path | keyword | case>");
    console.error(
      "How to shape an edit to an upstream file: docs/j5/process/editing-upstream-files.md",
    );
    process.exit(1);
  }
  console.log(
    `Fork surface: ${cases.length} cases list the ${surface.modified.size - brandOnly.size} upstream files J5 changes; ${brandOnly.size} more change only by the rebrand.`,
  );
}
