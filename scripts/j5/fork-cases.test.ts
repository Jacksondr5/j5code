import { describe, expect, it } from "vite-plus/test";

import { brandOnlyFiles, loadCases, parseCase, surfaceProblems } from "./fork-cases.ts";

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
      "needs a `drop_when` other than never",
    ],
    ["YAML that does not parse", "metro.yml", `${VALID}what: [\n`, "fork/cases/metro.yml: "],
  ])("refuses %s", (_name, fileName, text, message) => {
    const parsed = parseCase(fileName, text);
    expect("errors" in parsed && parsed.errors.join("\n")).toContain(message);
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

it("counts a file as brand-only when every change is the rebrand, reflow included", () => {
  const diff = [
    "diff --git a/brand.ts b/brand.ts",
    "--- a/brand.ts",
    "+++ b/brand.ts",
    "@@ -1,2 +1,3 @@",
    '-const home = "~/.t3/userdata"; // T3 Code',
    '-run("t3@1.2");',
    '+const home = "~/.j5code/userdata";',
    "+// J5 Code",
    '+run("j5 1.2");',
    "diff --git a/guard.yml b/guard.yml",
    "--- a/guard.yml",
    "+++ b/guard.yml",
    "@@ -1 +1 @@",
    "-    if: always()",
    "+    if: github.repository == 'pingdotgg/t3code' && always()",
    "diff --git a/brand-and-more.ts b/brand-and-more.ts",
    "--- a/brand-and-more.ts",
    "+++ b/brand-and-more.ts",
    "@@ -1 +1,2 @@",
    '-label("T3 Code");',
    '+label("J5 Code");',
    "+installFindBar(window);",
  ].join("\n");
  expect(brandOnlyFiles(diff)).toEqual(new Set(["brand.ts"]));
});
