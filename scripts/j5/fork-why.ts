// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - a synchronous lookup CLI run with node.
// Answers "is this upstream's, and which fork case covers it?" from fork/cases and `git diff <pin>`.
//
//   vp run fork:why <path | dir | glob>   the file's status against the pin and every case listing it
//   vp run fork:why <keyword | symbol>    cases whose text, or whose files' J5 diff, mentions it
//   vp run fork:why <case>                a case by slug or number (`71`)
//   vp run fork:why                       this branch's upstream impact, for the PR description
//   vp run fork:why pin                   the current and released pins
//
// Every query takes --json: the matching cases as an array of whole case objects.
// The branch query takes --base <ref> (default: the merge base with origin/j5/main).
import * as NodePath from "node:path";

import {
  CASES_DIR,
  type ForkCase,
  gitIn,
  loadCases,
  nearestCases,
  readBrandOnly,
  readPins,
  readSurface,
  repoRoot,
  type Surface,
} from "./fork-cases.ts";

/** Above this many matching cases, a query lists slugs and `what` lines instead of whole files. */
const FULL_LIMIT = 5;

export interface LookupContext {
  readonly root: string;
  readonly cases: ReadonlyArray<ForkCase>;
  readonly surface: Surface;
  /** Every path at the pin or in the tree. */
  readonly known: ReadonlySet<string>;
  readonly brandOnly: (paths: ReadonlyArray<string>) => ReadonlySet<string>;
  /** Modified upstream files whose diff from the pin mentions the text. */
  readonly mentions: (text: string) => ReadonlyArray<string>;
}

export interface FileStatus {
  readonly path: string;
  readonly upstream: boolean;
  readonly modified: boolean;
}

export interface Lookup {
  readonly lines: ReadonlyArray<string>;
  readonly matches: ReadonlyArray<{
    readonly case: ForkCase;
    readonly files: ReadonlyArray<FileStatus>;
  }>;
  /** Print every match in full however many there are (a file's cases). */
  readonly full: boolean;
}

const stem = (path: string) => path.replace(/\.[^./]+$/, "");
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function normalize(arg: string, root: string) {
  let query = arg.replaceAll("\\", "/").replace(/:\d+(?::\d+)?$/, "");
  if (query.startsWith(`${root}/`)) query = query.slice(root.length + 1);
  return query.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
}

/** The repository paths a spelling can mean: exact, a tail of the path, a longer path, no extension. */
function filesSpelled(query: string, known: ReadonlySet<string>): ReadonlyArray<string> {
  if (known.has(query)) return [query];
  // A bare word such as `skills` or `Sidebar` is a keyword, not a file name.
  if (!/[./]/.test(query)) return [];
  const all = [...known];
  const tails = all.filter((path) => path.endsWith(`/${query}`));
  if (tails.length > 0) return tails;
  const longest = all
    .filter((path) => query.endsWith(`/${path}`))
    .toSorted((a, b) => b.length - a.length)[0];
  if (longest !== undefined) return [longest];
  return all.filter((path) => stem(path) === query || stem(path).endsWith(`/${query}`));
}

function pathsUnder(query: string, known: ReadonlySet<string>): ReadonlyArray<string> {
  const all = [...known];
  const exact = all.filter((path) => path.startsWith(`${query}/`));
  if (exact.length > 0 || !query.includes("/")) return exact;
  return all.filter((path) => path.includes(`/${query}/`));
}

const statusOf = (ctx: LookupContext, path: string): FileStatus => ({
  path,
  upstream: ctx.surface.pinPaths.has(path),
  modified: ctx.surface.modified.has(path),
});

function nearestLine(ctx: LookupContext, path: string) {
  const near = nearestCases(ctx.cases, path);
  if (near.cases.length === 0) return "No case touches anything near it.";
  return `Nearest cases, in ${near.dir}/: ${near.cases.map((c) => c.slug).join(", ")}.`;
}

const listOf = (paths: ReadonlyArray<string>) =>
  paths.length > 10
    ? `${paths.slice(0, 10).join(", ")} and ${paths.length - 10} more`
    : paths.join(", ");

/** Modified upstream files in `paths` that no case lists and that are more than the rebrand. */
function unrecorded(ctx: LookupContext, paths: ReadonlyArray<string>) {
  const listed = new Set(ctx.cases.flatMap((c) => c.paths));
  const candidates = paths.filter((p) => ctx.surface.modified.has(p) && !listed.has(p));
  const brand = ctx.brandOnly(candidates.filter((p) => ctx.surface.modified.get(p) === "M"));
  return candidates.filter((p) => !brand.has(p));
}

function matchesFor(ctx: LookupContext, paths: ReadonlyArray<string>) {
  const wanted = new Set(paths);
  return ctx.cases
    .map((c) => ({
      case: c,
      files: c.paths.filter((p) => wanted.has(p)).map((p) => statusOf(ctx, p)),
    }))
    .filter((match) => match.files.length > 0);
}

function fileLookup(ctx: LookupContext, paths: ReadonlyArray<string>): Lookup {
  const lines: string[] = [];
  const missing = unrecorded(ctx, paths);
  for (const path of paths) {
    const status = ctx.surface.modified.get(path);
    const cases = ctx.cases.filter((c) => c.paths.includes(path)).map((c) => c.slug);
    if (!ctx.surface.pinPaths.has(path)) {
      lines.push(`${path}: J5's own file, not at the pin. Fork cases cover upstream files only.`);
    } else if (status === undefined) {
      lines.push(`${path}: upstream's, unchanged from the pin.`);
    } else if (cases.length > 0) {
      const change = status === "D" ? "deleted by J5" : "modified by J5";
      lines.push(`${path}: upstream's, ${change}. Listed by ${cases.join(", ")}.`);
    } else if (missing.includes(path)) {
      lines.push(
        `${path}: upstream's and modified by J5, but NO case lists it, so the fork-surface check fails. Add it to a case. ${nearestLine(ctx, path)}`,
      );
    } else {
      lines.push(
        `${path}: upstream's, modified only by the rebrand (register D25). No case needed.`,
      );
    }
  }
  return { lines, matches: matchesFor(ctx, paths), full: true };
}

function areaLookup(
  ctx: LookupContext,
  label: string,
  paths: ReadonlyArray<string>,
  near = paths[0]!,
): Lookup {
  const matches = matchesFor(ctx, paths);
  const lines = [
    `${label}: ${plural(paths.length, "file")}, ${plural(paths.filter((p) => ctx.surface.modified.has(p)).length, "upstream file")} modified by J5, ${plural(matches.length, "case")}.`,
  ];
  const missing = unrecorded(ctx, paths);
  if (missing.length > 0) {
    lines.push(
      `Modified by J5 but listed by NO case (the fork-surface check fails): ${listOf(missing)}.`,
    );
  }
  if (matches.length === 0) lines.push(`No case lists a file there. ${nearestLine(ctx, near)}`);
  return { lines, matches, full: false };
}

const editDistance = (a: string, b: string) => {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        previous[j]! + 1,
        row[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = row;
  }
  return previous[b.length]!;
};

function keywordLookup(ctx: LookupContext, keyword: string): Lookup {
  const needle = keyword.toLowerCase();
  const byText = ctx.cases.filter((c) => c.text.toLowerCase().includes(needle));
  const mentioned = /^\d+$/.test(keyword) ? [] : ctx.mentions(keyword);
  const byDiff = matchesFor(ctx, mentioned).filter((match) => !byText.includes(match.case));
  const matches = [...byText.map((c) => ({ case: c, files: [] })), ...byDiff];
  const lines = [`"${keyword}": ${plural(matches.length, "case")}.`];
  if (byDiff.length > 0) {
    lines.push(
      `J5's diff in their files mentions it: ${byDiff.map((m) => m.case.slug).join(", ")}.`,
    );
  }
  const missing = unrecorded(ctx, mentioned);
  if (missing.length > 0) {
    lines.push(
      `J5's diff mentions it in files NO case lists (the fork-surface check fails): ${listOf(missing)}.`,
    );
  }
  if (matches.length === 0) {
    const limit = Math.max(1, Math.floor(needle.length / 4));
    const near = ctx.cases
      .map((c) => ({
        slug: c.slug,
        distance: Math.min(
          ...`${c.slug} ${c.what} ${c.seam}`
            .toLowerCase()
            .split(/[^a-z0-9_]+/)
            .filter((word) => word.length >= 3)
            .map((word) => editDistance(word.slice(0, needle.length + limit), needle)),
        ),
      }))
      .filter((c) => c.distance <= limit)
      .toSorted((a, b) => a.distance - b.distance)
      .slice(0, FULL_LIMIT);
    lines.push(
      near.length > 0
        ? `No case mentions it. Nearest: ${near.map((c) => c.slug).join(", ")}.`
        : "No case mentions it, and no case is a near spelling. Try a path, or a shorter word.",
    );
  }
  return { lines, matches, full: false };
}

export function lookup(ctx: LookupContext, arg: string): Lookup {
  const number = arg.replace(/^0+(?=\d)/, "");
  const byCase = ctx.cases.find(
    (c) =>
      c.number?.replace(/^0+(?=\d)/, "") === number ||
      c.slug === arg ||
      c.slug.replace(/^\d+[a-z]?-/, "") === arg,
  );
  if (byCase !== undefined)
    return { lines: [], matches: [{ case: byCase, files: [] }], full: true };
  const query = normalize(arg, ctx.root);
  if (/[*?[]/.test(query)) {
    const pattern = query.includes("/") ? query : `**/${query}`;
    const paths = [...ctx.known].filter((path) => NodePath.matchesGlob(path, pattern));
    if (paths.length > 0) return areaLookup(ctx, query, paths);
    return { lines: [`No file matches ${query}.`], matches: [], full: false };
  }
  const files = filesSpelled(query, ctx.known);
  if (files.length > FULL_LIMIT) return areaLookup(ctx, `*/${query}`, files);
  if (files.length > 0) return fileLookup(ctx, files);
  const under = pathsUnder(query, ctx.known);
  if (under.length > 0) return areaLookup(ctx, `${query}/`, under, `${query}/`);
  if (query.includes("/")) {
    return {
      lines: [
        `No file or directory ${query} at the pin or in the tree. ${nearestLine(ctx, query)}`,
      ],
      matches: [],
      full: false,
    };
  }
  if (/^\d+$/.test(arg)) {
    const near = ctx.cases
      .filter((c) => c.number !== null)
      .toSorted(
        (a, b) =>
          Math.abs(parseInt(a.number!) - Number(arg)) - Math.abs(parseInt(b.number!) - Number(arg)),
      )
      .slice(0, 3)
      .map((c) => c.slug);
    const found = keywordLookup(ctx, arg);
    return {
      ...found,
      lines: [
        `No case numbered ${arg}; a retired case has no file. Nearest numbers: ${near.join(", ") || "none"}.`,
        ...found.lines.filter((line) => !line.startsWith("No case mentions it")),
      ],
    };
  }
  return keywordLookup(ctx, arg);
}

const signed = (count: number) => (count > 0 ? `+${count}` : `${count}`);

/**
 * The upstream files this branch touches, with how many lines of J5's diff from the pin each had at
 * the base and has now, and their cases: the PR's "Upstream impact".
 */
export function branchImpact(
  ctx: LookupContext,
  base: string,
  rows: ReadonlyArray<{ readonly path: string; readonly before: number; readonly after: number }>,
): Lookup {
  const upstreamRows = rows.filter((row) => ctx.surface.pinPaths.has(row.path));
  const missing = unrecorded(
    ctx,
    upstreamRows.map((row) => row.path),
  );
  const net = upstreamRows.reduce((sum, row) => sum + row.after - row.before, 0);
  const lines = [
    `Upstream impact since ${base.slice(0, 10)}: ${plural(upstreamRows.length, "upstream file")}. Each line: the change in J5's diff from the pin (lines then -> now), the file, its cases.`,
  ];
  for (const row of upstreamRows) {
    const cases = ctx.cases.filter((c) => c.paths.includes(row.path)).map((c) => c.slug);
    const note = !ctx.surface.modified.has(row.path)
      ? "equals the pin now"
      : cases.length > 0
        ? cases.join(", ")
        : missing.includes(row.path)
          ? "NO CASE (the fork-surface check fails)"
          : "rebrand only";
    lines.push(
      `  ${signed(row.after - row.before)} (${row.before} -> ${row.after})  ${row.path}  ${note}`,
    );
  }
  lines.push(`Net lines J5's diff from the pin gains in upstream files: ${signed(net)}.`);
  return {
    lines,
    matches: matchesFor(
      ctx,
      upstreamRows.map((row) => row.path),
    ),
    full: false,
  };
}

export function renderText(result: Lookup): string {
  const out = [...result.lines];
  const { matches } = result;
  if (matches.length > 0 && !result.full && matches.length > FULL_LIMIT) {
    out.push("", ...matches.map((m) => `${m.case.slug}: ${m.case.what}`));
    out.push("", `Run vp run fork:why <slug> for one in full.`);
  } else {
    for (const { case: c } of matches) out.push("", `--- ${c.file}`, c.text.trimEnd());
  }
  return `${out.join("\n")}\n`;
}

export function renderJson(result: Lookup): string {
  return `${JSON.stringify(
    result.matches.map(({ case: c, files }) => ({
      slug: c.slug,
      number: c.number,
      file: c.file,
      what: c.what,
      seam: c.seam,
      home: c.home,
      decision: c.decision,
      issue: c.issue,
      drop_when: c.drop_when,
      upstream: c.upstream,
      paths: c.paths,
      files,
    })),
    null,
    2,
  )}\n`;
}

function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const baseIndex = args.indexOf("--base");
  const base = baseIndex === -1 ? undefined : args[baseIndex + 1];
  const rest = args.filter(
    (arg, index) =>
      arg !== "--json" && (baseIndex === -1 || (index !== baseIndex && index !== baseIndex + 1)),
  );
  if (
    rest.length > 1 ||
    rest.some((arg) => arg.startsWith("--")) ||
    (baseIndex !== -1 && base === undefined)
  ) {
    console.error(
      "Usage: vp run fork:why [<path | dir | glob | keyword | case> | pin] [--json] [--base <ref>]",
    );
    process.exit(2);
  }
  const root = repoRoot();
  const pins = readPins(root);
  if (rest[0] === "pin") {
    console.log(
      json
        ? JSON.stringify({ pin: pins.pin, released: pins.released })
        : `Current pin: ${pins.pin}\nReleased pin: ${pins.released ?? "none"}`,
    );
    return;
  }
  const git = gitIn(root);
  const loaded = loadCases(NodePath.join(root, CASES_DIR));
  for (const error of loaded.errors) console.error(`skipped: ${error}`);
  const surface = readSurface(root, pins.pin);
  const tree = git(["ls-files", "-z"])
    .split("\0")
    .filter((path) => path !== "");
  const ctx: LookupContext = {
    root,
    cases: loaded.cases,
    surface,
    known: new Set([...surface.pinPaths, ...tree]),
    brandOnly: (paths) => readBrandOnly(root, pins.pin, paths),
    mentions: (text) =>
      git([
        "diff",
        "--no-renames",
        "--name-only",
        "-z",
        "--diff-filter=MD",
        "-G",
        text.replace(/[\\^$.|?*+()[\]{}]/g, "\\$&"),
        pins.pin,
      ])
        .split("\0")
        .filter((path) => path !== ""),
  };
  let result: Lookup;
  if (rest[0] === undefined) {
    const from = base ?? git(["merge-base", "HEAD", "origin/j5/main"]).trim();
    const touched = git(["diff", "--no-renames", "--name-only", "-z", from])
      .split("\0")
      .filter((path) => surface.pinPaths.has(path));
    const forkLines = (...refs: ReadonlyArray<string>) => {
      const counts = new Map<string, number>();
      if (touched.length === 0) return counts;
      for (const line of git([
        "diff",
        "--no-renames",
        "--numstat",
        "-z",
        pins.pin,
        ...refs,
        "--",
        ...touched,
      ]).split("\0")) {
        const [added = "", removed = "", path = ""] = line.split("\t");
        if (path !== "") counts.set(path, (Number(added) || 0) + (Number(removed) || 0));
      }
      return counts;
    };
    const before = forkLines(from);
    const after = forkLines();
    result = branchImpact(
      ctx,
      from,
      touched.map((path) => ({ path, before: before.get(path) ?? 0, after: after.get(path) ?? 0 })),
    );
  } else {
    result = lookup(ctx, rest[0]);
  }
  process.stdout.write(json ? renderJson(result) : renderText(result));
}

if (import.meta.main) {
  main();
}
