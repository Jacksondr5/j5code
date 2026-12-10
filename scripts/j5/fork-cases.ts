// @effect-diagnostics nodeBuiltinImport:off - synchronous git and file reads for two small CLIs.
// The fork's record of J5's edits to upstream files: one `fork/cases/<slug>.yml` per case, checked
// against `git diff <pin>` by check-fork-surface.ts and searched by fork-why.ts.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { fromYaml } from "@t3tools/shared/schemaYaml";
import * as Schema from "effect/Schema";

import { brandFree, withJ5Phrases } from "./rekey-branded-translations.ts";

export const CASES_DIR = "fork/cases";

const REQUIRED = ["what", "seam", "home", "decision", "issue", "drop_when", "paths"] as const;
const KEYS = new Set<string>([...REQUIRED, "upstream"]);
const CAPS = { what: 200, seam: 200 } as const;
const FILE_NAME = /^(?:(\d+[a-z]?)-)?[a-z0-9]+(?:-[a-z0-9]+)*\.yml$/;

export interface ForkCase {
  readonly slug: string;
  readonly number: string | null;
  readonly file: string;
  readonly text: string;
  readonly what: string;
  readonly seam: string;
  readonly home: string;
  readonly decision: string;
  /** `none` only for a case that came from an advance with no issue or PR of its own. */
  readonly issue: number | "none";
  readonly drop_when: string;
  readonly upstream: string | null;
  readonly paths: ReadonlyArray<string>;
}

const decodeYaml = Schema.decodeUnknownSync(fromYaml(Schema.Unknown));

/** A case file's fields, or every reason it is not a valid case. */
export function parseCase(
  fileName: string,
  text: string,
): { readonly case: ForkCase } | { readonly errors: ReadonlyArray<string> } {
  const file = `${CASES_DIR}/${fileName}`;
  const name = FILE_NAME.exec(fileName);
  if (name === null) {
    return { errors: [`${file}: name it <slug>.yml, lowercase words joined by dashes.`] };
  }
  let data: unknown;
  try {
    data = decodeYaml(text);
  } catch (error) {
    return { errors: [`${file}: ${error instanceof Error ? error.message : String(error)}`] };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { errors: [`${file}: expected the fields ${REQUIRED.join(", ")}.`] };
  }
  const fields = data as Record<string, unknown>;
  const errors: string[] = [];
  for (const key of Object.keys(fields)) {
    if (!KEYS.has(key)) {
      errors.push(`${file}: unknown key \`${key}\`. A case has only ${[...KEYS].join(", ")}.`);
    }
  }
  for (const key of REQUIRED) {
    if (fields[key] === undefined || fields[key] === null) {
      errors.push(`${file}: missing \`${key}\`.`);
    }
  }
  for (const key of ["what", "seam", "home", "decision", "drop_when", "upstream"] as const) {
    const value = fields[key];
    if (value !== undefined && value !== null && (typeof value !== "string" || value === "")) {
      errors.push(`${file}: \`${key}\` must be text.`);
    }
  }
  for (const [key, cap] of Object.entries(CAPS)) {
    const value = fields[key];
    if (typeof value === "string" && value.length > cap) {
      errors.push(
        `${file}: \`${key}\` is ${value.length} characters, over its ${cap}. Say only what J5 needs here; git keeps the history.`,
      );
    }
  }
  const decision = fields.decision;
  if (typeof decision === "string" && !/^(?:D\d+|zone-2)$/.test(decision)) {
    errors.push(`${file}: \`decision\` is a register entry such as D42, or zone-2.`);
  }
  const issue = fields.issue;
  if (
    issue !== undefined &&
    issue !== null &&
    issue !== "none" &&
    !(Number.isInteger(issue) && Number(issue) > 0)
  ) {
    errors.push(`${file}: \`issue\` is an issue or PR number on Jacksondr5/j5code.`);
  }
  if (typeof fields.upstream === "string" && fields.drop_when === "never") {
    errors.push(
      `${file}: a temporary patch (\`upstream\`) needs a \`drop_when\` other than never.`,
    );
  }
  const paths = fields.paths;
  if (
    paths !== undefined &&
    paths !== null &&
    !(
      Array.isArray(paths) &&
      paths.length > 0 &&
      paths.every((path) => typeof path === "string" && path !== "")
    )
  ) {
    errors.push(`${file}: \`paths\` is a list of the upstream files this case edits.`);
  }
  if (errors.length > 0) return { errors };
  return {
    case: {
      slug: fileName.slice(0, -".yml".length),
      number: name[1] ?? null,
      file,
      text,
      what: fields.what as string,
      seam: fields.seam as string,
      home: fields.home as string,
      decision: fields.decision as string,
      issue: fields.issue as number | "none",
      drop_when: fields.drop_when as string,
      upstream: (fields.upstream as string | undefined) ?? null,
      paths: fields.paths as ReadonlyArray<string>,
    },
  };
}

export function loadCases(dir: string): {
  readonly cases: ReadonlyArray<ForkCase>;
  readonly errors: ReadonlyArray<string>;
} {
  const cases: ForkCase[] = [];
  const errors: string[] = [];
  const names = NodeFS.existsSync(dir) ? NodeFS.readdirSync(dir).toSorted() : [];
  for (const name of names) {
    const parsed = parseCase(name, NodeFS.readFileSync(NodePath.join(dir, name), "utf8"));
    if ("case" in parsed) cases.push(parsed.case);
    else errors.push(...parsed.errors);
  }
  return { cases, errors };
}

/** What the tree looks like against the pin: upstream's files, and J5's status for each it changed. */
export interface Surface {
  readonly pin: string;
  readonly pinPaths: ReadonlySet<string>;
  /** `git diff --name-status <pin>` letters for files that exist at the pin: M, D or T. */
  readonly modified: ReadonlyMap<string, string>;
}

const parentOf = (path: string) => {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
};

/** Cases that list a file in the nearest directory above `path` that any case touches, short of the root. */
export function nearestCases(
  cases: ReadonlyArray<ForkCase>,
  path: string,
): { readonly dir: string; readonly cases: ReadonlyArray<ForkCase> } {
  for (let dir = parentOf(path); dir !== ""; dir = parentOf(dir)) {
    const near = cases.filter((c) => c.paths.some((p) => p.startsWith(`${dir}/`)));
    if (near.length > 0) return { dir, cases: near };
  }
  return { dir: "", cases: [] };
}

const nearestLine = (cases: ReadonlyArray<ForkCase>, path: string) => {
  const near = nearestCases(cases, path);
  if (near.cases.length === 0) return "No case touches anything near it.";
  const shown = near.cases.slice(0, 6).map((c) => c.slug);
  const more =
    near.cases.length > shown.length ? ` and ${near.cases.length - shown.length} more` : "";
  return `Cases already in ${near.dir}/: ${shown.join(", ")}${more}.`;
};

/**
 * Every way the cases disagree with the tree. `brandOnly` holds the modified files no case lists
 * whose whole diff from the pin is the rebrand; `exists` says whether a case's `home` is there.
 */
export function surfaceProblems(input: {
  readonly cases: ReadonlyArray<ForkCase>;
  readonly surface: Surface;
  readonly brandOnly: ReadonlySet<string>;
  readonly exists: (path: string) => boolean;
}): ReadonlyArray<string> {
  const { cases, surface } = input;
  const problems: string[] = [];
  for (const c of cases) {
    if (!input.exists(c.home)) {
      problems.push(`${c.file}: \`home\` ${c.home} does not exist. Point it at the J5 code.`);
    }
    for (const path of c.paths) {
      if (!surface.pinPaths.has(path)) {
        problems.push(
          `${c.file}: ${path} is not a file at the pin. \`paths\` lists upstream files only, spelled from the repository root.`,
        );
      } else if (!surface.modified.has(path)) {
        problems.push(`${c.file}: ${path} equals the pin. Remove it from \`paths\`.`);
      }
    }
  }
  const listed = new Set(cases.flatMap((c) => c.paths));
  for (const [path, status] of surface.modified) {
    if (listed.has(path) || input.brandOnly.has(path)) continue;
    const change = status === "D" ? "is deleted" : "differs from the pin";
    problems.push(
      `${path} ${change} and no case lists it. Add it to the \`paths\` of the case whose seam it is, or write ${CASES_DIR}/<slug>.yml for a new one. ${nearestLine(cases, path)}`,
    );
  }
  return problems;
}

const sameText = (removed: ReadonlyArray<string>, added: ReadonlyArray<string>) => {
  const flat = (lines: ReadonlyArray<string>) => lines.join("\n").replace(/\s+/g, " ").trim();
  return brandFree(withJ5Phrases(flat(removed))) === brandFree(flat(added));
};

/** Files in a `git diff -U0` whose every change is the rebrand (register D25), ignoring reflow. */
export function brandOnlyFiles(diff: string): ReadonlySet<string> {
  const files = new Map<string, { removed: string[]; added: string[] }>();
  let current: { removed: string[]; added: string[] } | undefined;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = { removed: [], added: [] };
      files.set(line.slice(line.indexOf(" b/") + 3), current);
    } else if (current === undefined || line.startsWith("--- ") || line.startsWith("+++ ")) {
      continue;
    } else if (line.startsWith("-")) current.removed.push(line.slice(1));
    else if (line.startsWith("+")) current.added.push(line.slice(1));
  }
  return new Set([...files].filter(([, f]) => sameText(f.removed, f.added)).map(([path]) => path));
}

export const gitIn =
  (root: string) =>
  (args: ReadonlyArray<string>): string =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });

export const repoRoot = () => gitIn(process.cwd())(["rev-parse", "--show-toplevel"]).trim();

/** The `Current pin:` and `Released pin:` lines FORK.md keeps (j5-stable.yml parses them too). */
export function readPins(root: string): { readonly pin: string; readonly released: string | null } {
  const text = NodeFS.readFileSync(NodePath.join(root, "FORK.md"), "utf8");
  const pin = /^Current pin: `([0-9a-f]{40})`/m.exec(text)?.[1];
  if (pin === undefined) throw new Error("FORK.md has no `Current pin:` line.");
  return { pin, released: /^Released pin: `([0-9a-f]{40})`/m.exec(text)?.[1] ?? null };
}

const nulSplit = (out: string) => out.split("\0").filter((part) => part !== "");

export function readSurface(root: string, pin: string): Surface {
  const git = gitIn(root);
  try {
    git(["cat-file", "-e", `${pin}^{commit}`]);
  } catch {
    throw new Error(`The pin ${pin} is not in this clone. Run: git fetch upstream ${pin}`);
  }
  const pinPaths = new Set(nulSplit(git(["ls-tree", "-r", "-z", "--name-only", pin])));
  const modified = new Map<string, string>();
  const statuses = nulSplit(git(["diff", "--no-renames", "--name-status", "-z", pin]));
  for (let index = 0; index + 1 < statuses.length; index += 2) {
    const status = statuses[index]!;
    const path = statuses[index + 1]!;
    if (pinPaths.has(path) && status !== "A") modified.set(path, status);
  }
  return { pin, pinPaths, modified };
}

/** Of these modified files, the ones whose diff from the pin is only the rebrand. */
export function readBrandOnly(
  root: string,
  pin: string,
  paths: ReadonlyArray<string>,
): ReadonlySet<string> {
  if (paths.length === 0) return new Set();
  return brandOnlyFiles(
    gitIn(root)([
      "-c",
      "core.quotePath=false",
      "diff",
      "--no-renames",
      "--no-color",
      "--no-ext-diff",
      "-U0",
      pin,
      "--",
      ...paths,
    ]),
  );
}
