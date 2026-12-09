// @effect-diagnostics globalConsole:off - a CI step run as a standalone Node script.
// Picks the x.y.z of J5 Nightly's `x.y.z-nightly.<date>.<run>` version.
//
//   node scripts/j5/nightly-version.ts <committed-version> [<latest-stable-version>]
//
// A committed version newer than the latest stable is the next release as is,
// so committing 0.1.0 after 0.0.55 makes 0.1.0 nightlies. Otherwise it is the
// patch after the newer of the two, as upstream's resolve-nightly-release.ts does.

const CORE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

type Core = readonly [number, number, number];

const parseCore = (version: string): Core => {
  const match = CORE.exec(version);
  if (!match) throw new Error(`Invalid version '${version}'.`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

const compareCores = (a: Core, b: Core) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

export function resolveNightlyCore(committed: string, latestStable: string | undefined): string {
  const ownCore = parseCore(committed);
  if (latestStable) {
    const stable = parseCore(latestStable);
    if (compareCores(ownCore, stable) > 0) return ownCore.join(".");
    return `${stable[0]}.${stable[1]}.${stable[2] + 1}`;
  }
  return `${ownCore[0]}.${ownCore[1]}.${ownCore[2] + 1}`;
}

if (import.meta.main) {
  const [committed, latestStable] = process.argv.slice(2);
  if (!committed) {
    console.error("Usage: nightly-version.ts <committed-version> [<latest-stable-version>]");
    process.exit(2);
  }
  console.log(resolveNightlyCore(committed, latestStable || undefined));
}
