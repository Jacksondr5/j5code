import { describe, expect, it } from "vite-plus/test";

import { loadCases, type ForkCase } from "./fork-cases.ts";
import { branchImpact, lookup, type LookupContext, renderJson, renderText } from "./fork-why.ts";

const { cases } = loadCases(`${import.meta.dirname}/fixtures/fork-cases`);

const UPSTREAM = [
  "apps/mobile/metro.config.js",
  "apps/mobile/src/features/threads/ThreadFeed.tsx",
  "apps/mobile/src/features/threads/ThreadQueueControl.tsx",
  "apps/mobile/src/features/threads/ThreadRow.tsx",
  "apps/mobile/src/features/threads/Brand.tsx",
  "apps/mobile/src/lib/filePreview.test.ts",
  "apps/server/src/auth/PairingGrantStore.ts",
  "apps/server/src/provider/providerCompatibility.ts",
  "apps/server/src/provider/CodexManagedRuntime.ts",
  "apps/server/src/provider/CodexManagedRuntime.test.ts",
  "apps/server/src/provider/CodexDeveloperInstructions.ts",
  "apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts",
  "apps/web/src/components/ThreadFeed.tsx",
  "packages/provider-core/src/server/orchestrationInstructions.ts",
];

function context(over: Partial<LookupContext> = {}): LookupContext {
  const modified = new Map(
    UPSTREAM.filter((path) => path !== "apps/web/src/components/ThreadFeed.tsx").map((path) => [
      path,
      "M",
    ]),
  );
  return {
    root: "/work/j5code",
    cases,
    surface: { pin: "0".repeat(40), pinPaths: new Set(UPSTREAM), modified },
    known: new Set([...UPSTREAM, "apps/server/src/j5/upstreamVersion.ts"]),
    brandOnly: (paths) => new Set(paths.filter((path) => path.endsWith("Brand.tsx"))),
    mentions: (text) =>
      text === "useJ5Timeline" ? ["apps/mobile/src/features/threads/ThreadRow.tsx"] : [],
    ...over,
  };
}

const slugs = (arg: string, ctx = context()) => lookup(ctx, arg).matches.map((m) => m.case.slug);

describe("lookup", () => {
  it.each([
    "apps/mobile/metro.config.js",
    "./apps/mobile/metro.config.js",
    "/work/j5code/apps/mobile/metro.config.js",
    "apps/mobile/metro.config.js:12:3",
    "apps\\mobile\\metro.config.js",
    "/another/checkout/apps/mobile/metro.config.js",
    "mobile/metro.config.js",
    "metro.config.js",
    "apps/mobile/metro.config",
    "113",
    "0113",
    "113-metro-ignores-test-home",
    "metro-ignores-test-home",
  ])("finds case 113 from %s", (arg) => {
    expect(slugs(arg)).toEqual(["113-metro-ignores-test-home"]);
  });

  it("says whether a file is upstream's, modified, and recorded", () => {
    expect(lookup(context(), "apps/mobile/metro.config.js").lines).toEqual([
      "apps/mobile/metro.config.js: upstream's, modified by J5. Listed by 113-metro-ignores-test-home.",
    ]);
    expect(lookup(context(), "apps/web/src/components/ThreadFeed.tsx").lines).toEqual([
      "apps/web/src/components/ThreadFeed.tsx: upstream's, unchanged from the pin.",
    ]);
    expect(lookup(context(), "apps/server/src/j5/upstreamVersion.ts").lines).toEqual([
      "apps/server/src/j5/upstreamVersion.ts: J5's own file, not at the pin. Fork cases cover upstream files only.",
    ]);
    expect(lookup(context(), "apps/mobile/src/features/threads/Brand.tsx").lines).toEqual([
      "apps/mobile/src/features/threads/Brand.tsx: upstream's, modified only by the rebrand (register D25). No case needed.",
    ]);
    expect(lookup(context(), "apps/mobile/src/features/threads/ThreadRow.tsx").lines).toEqual([
      "apps/mobile/src/features/threads/ThreadRow.tsx: upstream's and modified by J5, but NO case lists it, so the fork-surface check fails. Add it to a case. Nearest cases, in apps/mobile/src/features/threads/: 097-mobile-timeline-delegate.",
    ]);
  });

  it("answers a short name with every file it can mean", () => {
    const result = lookup(context(), "ThreadFeed.tsx");
    expect(result.lines).toHaveLength(2);
    expect(result.matches.map((m) => m.case.slug)).toEqual(["097-mobile-timeline-delegate"]);
  });

  it("answers a directory or glob with every case under it, and the files no case lists", () => {
    expect(slugs("features/threads")).toEqual(["097-mobile-timeline-delegate"]);
    expect(slugs("apps")).toHaveLength(5);
    expect(slugs("apps/server/src/provider")).toEqual([
      "059-provider-compatibility-version",
      "codex-no-native-subagents",
    ]);
    expect(slugs("apps/server/src/provider/Codex*")).toEqual(["codex-no-native-subagents"]);
    expect(slugs("*Pairing*")).toEqual(["134-pairing-credential-person"]);
    expect(lookup(context(), "apps/mobile/src/features").lines).toEqual([
      "apps/mobile/src/features/: 4 files, 4 upstream files modified by J5, 1 case.",
      "Modified by J5 but listed by NO case (the fork-surface check fails): apps/mobile/src/features/threads/ThreadRow.tsx.",
    ]);
  });

  it("answers a keyword from the cases' text and from their files' J5 diff", () => {
    expect(slugs("PairingGrantStore")).toEqual(["134-pairing-credential-person"]);
    expect(lookup(context(), "threads").lines[0]).toBe('"threads": 1 case.');
    expect(slugs("PAIRING_TOKEN")).toEqual(["134-pairing-credential-person"]);
    expect(slugs("pairing_token")).toEqual(["134-pairing-credential-person"]);
    expect(lookup(context(), "useJ5Timeline").lines).toContain(
      "J5's diff mentions it in files NO case lists (the fork-surface check fails): apps/mobile/src/features/threads/ThreadRow.tsx.",
    );
    expect(
      slugs(
        "useJ5Timeline",
        context({ mentions: () => ["apps/server/src/auth/PairingGrantStore.ts"] }),
      ),
    ).toEqual(["097-mobile-timeline-delegate", "134-pairing-credential-person"]);
  });

  it.each([
    [
      "apps/server/src/nope.ts",
      "No file or directory apps/server/src/nope.ts at the pin or in the tree. Nearest cases, in apps/server/src/: 059-provider-compatibility-version, 134-pairing-credential-person, codex-no-native-subagents.",
    ],
    ["metr0", "No case mentions it. Nearest: 113-metro-ignores-test-home."],
    [
      "apps/server/src/auth/*.go",
      "No file matches apps/server/src/auth/*.go. Nearest cases, in apps/server/src/auth/: 134-pairing-credential-person.",
    ],
    [
      "100",
      "No case numbered 100; a retired case has no file. Nearest numbers: 097-mobile-timeline-delegate, 113-metro-ignores-test-home, 134-pairing-credential-person.",
    ],
  ])("names the nearest cases when %s matches nothing", (arg, line) => {
    const result = lookup(context(), arg);
    expect(result.matches).toEqual([]);
    expect(result.lines).toContain(line);
  });
});

describe("output", () => {
  const many: ReadonlyArray<ForkCase> = Array.from({ length: 6 }, (_, index) => ({
    ...cases[2]!,
    slug: `metro-${index}`,
    text: `what: Metro ${index}\n`,
  }));

  it("prints whole case files for a few matches, and slugs with their `what` for many", () => {
    expect(renderText(lookup(context(), "113"))).toContain(
      `--- fork/cases/113-metro-ignores-test-home.yml\n${cases[2]!.text}`,
    );
    const broad = renderText(lookup(context({ cases: many }), "metro"));
    expect(broad).toContain("metro-5: Metro's watcher ignores");
    expect(broad).not.toContain("---");
  });

  it("prints the same JSON shape for every query", () => {
    const keys = (arg: string) =>
      (JSON.parse(renderJson(lookup(context(), arg))) as Array<Record<string, unknown>>).map((c) =>
        Object.keys(c),
      );
    const shape = [
      "slug",
      "number",
      "file",
      "what",
      "seam",
      "home",
      "decision",
      "issue",
      "drop_when",
      "upstream",
      "shim",
      "paths",
      "files",
    ];
    expect(keys("113")).toEqual([shape]);
    expect(keys("metro")).toEqual([shape]);
    expect(JSON.parse(renderJson(lookup(context(), "metro.config.js")))[0].files).toEqual([
      { path: "apps/mobile/metro.config.js", upstream: true, modified: true },
    ]);
  });
});

it("measures a branch by how much J5's diff from the pin grows in upstream files", () => {
  const result = branchImpact(context(), "abcdef0123456789", [
    { path: "apps/mobile/metro.config.js", before: 2, after: 5 },
    { path: "apps/mobile/src/features/threads/ThreadRow.tsx", before: 0, after: 4 },
    { path: "apps/web/src/components/ThreadFeed.tsx", before: 30, after: 0 },
  ]);
  expect(result.lines).toEqual([
    "Upstream impact since abcdef0123: 3 upstream files. Each line: the change in J5's diff from the pin (lines then -> now), the file, its cases.",
    "  +3 (2 -> 5)  apps/mobile/metro.config.js  113-metro-ignores-test-home",
    "  +4 (0 -> 4)  apps/mobile/src/features/threads/ThreadRow.tsx  NO CASE (the fork-surface check fails)",
    "  -30 (30 -> 0)  apps/web/src/components/ThreadFeed.tsx  equals the pin now",
    "Fork surface since the base: 0 modified upstream files, -23 lines of J5's diff in them.",
  ]);
});
