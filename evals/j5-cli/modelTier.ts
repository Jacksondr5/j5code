/**
 * Picks the models a run uses from the server's model manifest, so the eval follows new releases
 * without code changes. Policy: evals run on Sonnet-level models and above, newest (N) and the
 * generation before it (N−1).
 */
import bundledManifest from "../../apps/server/src/provider/model-manifest.json" with { type: "json" };

export type Harness = "claude" | "codex";
export const TIERS = ["floor", "matrix"] as const;
export type Tier = (typeof TIERS)[number];
export const isTier = (value: string): value is Tier => TIERS.some((tier) => tier === value);

type Manifest = {
  readonly providers: Readonly<
    Record<string, { readonly models: ReadonlyArray<{ slug: string; status?: string }> }>
  >;
};

// Slugs that don't match (gpt-5.5, gpt-5.3-codex-spark, daybreak previews) belong to no family.
const HARNESSES = {
  claude: {
    provider: "claudeAgent",
    slug: /^claude-(?<family>[a-z]+)-(?<version>\d+(?:-\d+)*)$/,
    floor: "sonnet",
  },
  codex: {
    provider: "codex",
    slug: /^gpt-(?<version>\d+(?:\.\d+)*)-(?<family>[a-z]+)$/,
    floor: "sol",
  },
} as const;
const BELOW_SONNET = new Set(["haiku", "luna", "mini", "spark"]);

const compareVersions = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

/** Each Sonnet-level family's N (newest current, or newest if none is current) and N−1. */
const families = (harness: Harness, manifest: Manifest) => {
  const { provider, slug } = HARNESSES[harness];
  const parsed = (manifest.providers[provider]?.models ?? []).flatMap((model) => {
    const groups = slug.exec(model.slug)?.groups;
    if (!groups?.family || !groups.version || BELOW_SONNET.has(groups.family)) return [];
    const version = groups.version.split(/[-.]/).map(Number);
    return [
      { slug: model.slug, current: model.status === "current", family: groups.family, version },
    ];
  });
  return [...Map.groupBy(parsed, (model) => model.family)].map(([family, members]) => {
    const newest = members.toSorted((a, b) => compareVersions(b.version, a.version));
    const n = newest.find((model) => model.current) ?? newest[0]!;
    const n1 = newest.find((model) => compareVersions(model.version, n.version) < 0);
    return { family, n: n.slug, n1: n1?.slug };
  });
};

/** `floor`: N−1 (or N) of Sonnet on Claude, Sol on Codex. `matrix`: N and N−1 of every family. */
export const resolveTier = (
  tier: Tier,
  harness: Harness,
  manifest: Manifest = bundledManifest,
): ReadonlyArray<string> => {
  const resolved = families(harness, manifest);
  if (tier === "matrix") return resolved.flatMap(({ n, n1 }) => (n1 ? [n, n1] : [n]));
  const floor = resolved.find(({ family }) => family === HARNESSES[harness].floor);
  if (!floor) throw new Error(`The model manifest has no ${HARNESSES[harness].floor} model.`);
  return [floor.n1 ?? floor.n];
};
