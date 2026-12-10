// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - a synchronous CI check run as a standalone Node script.
// Fails when fork/cases and `git diff <pin>` disagree: a modified upstream file no case lists
// (brand-only files excepted), a case path that equals the pin or is not upstream's, or a case
// file with an unknown key, a missing field or text over its cap.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  CASES_DIR,
  loadCases,
  readBrandOnly,
  readPins,
  readSurface,
  repoRoot,
  surfaceProblems,
} from "./fork-cases.ts";

if (import.meta.main) {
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
  if (problems.length > 0) {
    console.error(`Fork surface: ${problems.length} problems against the pin ${pin.slice(0, 10)}.`);
    for (const problem of problems) console.error(`- ${problem}`);
    console.error("Look a file or case up with: vp run fork:why <path | keyword | case>");
    process.exit(1);
  }
  console.log(
    `Fork surface: ${cases.length} cases list the ${surface.modified.size - brandOnly.size} upstream files J5 changes; ${brandOnly.size} more change only by the rebrand.`,
  );
}
