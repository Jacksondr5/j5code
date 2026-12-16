import { describe, expect, it } from "vite-plus/test";

import {
  brandOnlyFiles,
  growthProblem,
  loadCases,
  parseCase,
  surfaceGrowth,
  surfaceProblems,
} from "./fork-cases.ts";

const fixtures = loadCases(`${import.meta.dirname}/fixtures/fork-cases`);

const VALID = `what: Metro ignores the test home.
seam: One blockList entry.
home: apps/mobile/src/j5/
decision: zone-2
issue: 964
drop_when: never
paths:
  - apps/mobile/metro.config.js
`;

describe("parseCase", () => {
  it("reads every real converted case", () => {
    expect(fixtures.errors).toEqual([]);
    expect(fixtures.cases.map((c) => [c.slug, c.number])).toEqual([
      ["059-provider-compatibility-version", "059"],
      ["097-mobile-timeline-delegate", "097"],
      ["113-metro-ignores-test-home", "113"],
      ["134-pairing-credential-person", "134"],
      ["codex-no-native-subagents", null],
    ]);
  });

  it.each([
    ["a file name that is not a slug", "Metro.yml", VALID, "name it <slug>.yml"],
    ["an unknown key", "metro.yml", `${VALID}dates: 2026-12-09\n`, "unknown key `dates`"],
    [
      "a missing field",
      "metro.yml",
      VALID.replace("seam: One blockList entry.\n", ""),
      "missing `seam`",
    ],
    [
      "text over its cap",
      "metro.yml",
      VALID.replace("Metro ignores", "x".repeat(200)),
      "`what` is 215 characters, over its 200",
    ],
    [
      "a decision that is not a register entry",
      "metro.yml",
      VALID.replace("zone-2", "decision 15"),
      "`decision` is a register entry",
    ],
    [
      "an issue that is not a number",
      "metro.yml",
      VALID.replace("964", "soon"),
      "`issue` is an issue or PR number",
    ],
    [
      "no paths",
      "metro.yml",
      VALID.replace("  - apps/mobile/metro.config.js\n", ""),
      "missing `paths`",
    ],
    [
      "a temporary patch kept forever",
      "metro.yml",
      `${VALID}upstream: https://github.com/pingdotgg/t3code/pull/1\n`,
      "a temporary patch (`upstream`) needs a `drop_when`: the upstream change that retires it.",
    ],
    [
      "a shim kept forever",
      "metro.yml",
      `${VALID}shim: true\n`,
      "a shim needs a `drop_when`: the J5 version",
    ],
    [
      "a shim marker that is not true",
      "metro.yml",
      `${VALID}shim: yes please\n`,
      "`shim` is true, or left out",
    ],
    ["an empty upstream link", "metro.yml", `${VALID}upstream:\n`, "`upstream` must be text"],
    ["YAML that does not parse", "metro.yml", `${VALID}what: [\n`, "fork/cases/metro.yml: "],
  ])("refuses %s", (_name, fileName, text, message) => {
    const parsed = parseCase(fileName, text);
    expect("errors" in parsed && parsed.errors.join("\n")).toContain(message);
  });

  it("takes a shim retired at a J5 version", () => {
    const shim = VALID.replace("drop_when: never", "drop_when: J5 0.2.0");
    expect(parseCase("metro.yml", `${shim}shim: true\n`)).toHaveProperty("case.shim", true);
  });

  it("takes `none` for a case with no issue of its own", () => {
    expect(parseCase("metro.yml", VALID.replace("964", "none"))).toHaveProperty(
      "case.issue",
      "none",
    );
  });
});

describe("surfaceProblems", () => {
  const surface = {
    pin: "0".repeat(40),
    pinPaths: new Set([
      "apps/mobile/metro.config.js",
      "apps/mobile/src/features/threads/ThreadFeed.tsx",
      "apps/mobile/src/features/threads/ThreadQueueControl.tsx",
      "apps/mobile/src/features/threads/ThreadRow.tsx",
      "apps/mobile/src/features/threads/Brand.tsx",
      "apps/mobile/src/lib/filePreview.test.ts",
      "SECURITY.md",
    ]),
    modified: new Map([
      ["apps/mobile/metro.config.js", "M"],
      ["apps/mobile/src/features/threads/ThreadFeed.tsx", "M"],
      ["apps/mobile/src/features/threads/ThreadRow.tsx", "M"],
      ["apps/mobile/src/features/threads/Brand.tsx", "M"],
      ["SECURITY.md", "D"],
    ]),
  };
  const cases = fixtures.cases.filter((c) => c.slug.startsWith("097") || c.slug.startsWith("113"));

  it("names each disagreement with what to do", () => {
    expect(
      surfaceProblems({
        cases,
        surface,
        brandOnly: new Set(["apps/mobile/src/features/threads/Brand.tsx"]),
        exists: (path) => path !== "apps/mobile/metro.config.js",
      }),
    ).toEqual([
      "fork/cases/097-mobile-timeline-delegate.yml: apps/mobile/src/features/threads/ThreadQueueControl.tsx equals the pin. Remove it from `paths`.",
      "fork/cases/097-mobile-timeline-delegate.yml: apps/mobile/src/lib/filePreview.test.ts equals the pin. Remove it from `paths`.",
      "fork/cases/113-metro-ignores-test-home.yml: `home` apps/mobile/metro.config.js does not exist. Point it at the J5 code.",
      "apps/mobile/src/features/threads/ThreadRow.tsx differs from the pin and no case lists it. Add it to the `paths` of the case whose seam it is, or write fork/cases/<slug>.yml for a new one. Cases already in apps/mobile/src/features/threads/: 097-mobile-timeline-delegate.",
      "SECURITY.md is deleted and no case lists it. Add it to the `paths` of the case whose seam it is, or write fork/cases/<slug>.yml for a new one. No case touches anything near it.",
    ]);
  });

  it("refuses a path that is not upstream's", () => {
    const [c] = cases;
    expect(
      surfaceProblems({
        cases: [{ ...c!, paths: ["apps/mobile/src/j5/a2a/timeline.tsx"] }],
        surface: { ...surface, modified: new Map() },
        brandOnly: new Set(),
        exists: () => true,
      }),
    ).toEqual([
      "fork/cases/097-mobile-timeline-delegate.yml: apps/mobile/src/j5/a2a/timeline.tsx is not a file at the pin. `paths` lists upstream files only, spelled from the repository root.",
    ]);
  });
});

const fileDiff = (path: string, ...lines: ReadonlyArray<string>) =>
  [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...lines].join("\n");

it.each([
  [
    "a display rebrand, reflowed",
    true,
    [
      "@@ -1,2 +1,3 @@",
      '-label("Open T3 Code"); // T3',
      "-done();",
      '+label("Open J5 Code");',
      "+// J5",
      "+done();",
    ],
  ],
  [
    "a rebrand in two hunks",
    true,
    ["@@ -1 +1 @@", '-"T3 Code"', '+"J5 Code"', "@@ -9 +9 @@", "-T3 is ready.", "+J5 is ready."],
  ],
  [
    "a rewritten phrase from the table",
    true,
    [
      "@@ -1 +1 @@",
      "-Use `npx t3@latest` if `t3` is missing or outdated",
      "+Run J5 Code's installer if `j5` is missing or outdated",
    ],
  ],
  [
    "a rebrand beside a J5 line",
    false,
    ["@@ -1 +1,2 @@", '-label("T3 Code");', '+label("J5 Code");', "+installFindBar(window);"],
  ],
  [
    "a statement moved across hunks",
    false,
    [
      "@@ -1 +1 @@",
      '-"T3 Code"; validate();',
      '+"J5 Code";',
      "@@ -9 +9 @@",
      "-T3",
      "+J5 validate();",
    ],
  ],
  [
    "a repository guard",
    false,
    [
      "@@ -1 +1 @@",
      "-    if: always()",
      "+    if: github.repository == 'pingdotgg/t3code' && always()",
    ],
  ],
  [
    "the home path",
    false,
    ["@@ -1 +1 @@", '-const home = "~/.t3/userdata";', '+const home = "~/.j5code/userdata";'],
  ],
  ["the host", false, ["@@ -1 +1 @@", '-"https://app.t3.codes"', '+"https://app.j5.codes"']],
  ["an env name", false, ["@@ -1 +1 @@", "-T3CODE_HOME", "+J5CODE_HOME"]],
  ["a reflow with no brand", false, ["@@ -1,2 +1 @@", "-a(", "-b);", "+a(b);"]],
  ["a binary file", false, ["Binary files a/icon.png and b/icon.png differ"]],
  ["a mode change", false, ["old mode 100644", "new mode 100755"]],
  ["a `--` line inside a hunk", false, ["@@ -1,2 +1 @@", "--- T3 setup", "-T3 Code", "+J5 Code"]],
])("brand-only: %s is %s", (_name, brandOnly, lines) => {
  expect(brandOnlyFiles(fileDiff("file.ts", ...lines)).has("file.ts")).toBe(brandOnly);
});

describe("growth", () => {
  it.each([
    ["a new modified file", [{ path: "a", before: 0, after: 4 }], { files: 1, lines: 4 }, false],
    [
      "more lines in a modified file",
      [{ path: "a", before: 2, after: 3 }],
      { files: 0, lines: 1 },
      false,
    ],
    ["the same lines moved", [{ path: "a", before: 4, after: 4 }], { files: 0, lines: 0 }, true],
    [
      "a file back to the pin beside a new one",
      [
        { path: "a", before: 9, after: 0 },
        { path: "b", before: 0, after: 2 },
      ],
      { files: 0, lines: -7 },
      true,
    ],
    [
      "fewer files, more lines",
      [
        { path: "a", before: 1, after: 0 },
        { path: "b", before: 2, after: 5 },
      ],
      { files: -1, lines: 2 },
      false,
    ],
  ])("%s", (_name, rows, growth, passes) => {
    expect(surfaceGrowth(rows)).toEqual(growth);
    expect(growthProblem(growth, false) === null).toBe(passes);
    expect(growthProblem(growth, true)).toBeNull();
  });

  it("says how to pass", () => {
    expect(growthProblem({ files: 1, lines: 4 }, false)).toBe(
      "Fork surface since the base: +1 modified upstream files, +4 lines of J5's diff in them. Shrink it, or add the `fork-surface-increase` label to the PR and re-run J5 CI's failed job (locally: FORK_SURFACE_INCREASE=1). Per file: vp run fork:why",
    );
  });
});
