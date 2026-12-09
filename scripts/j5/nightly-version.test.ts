import { describe, expect, it } from "vite-plus/test";

import { resolveNightlyCore } from "./nightly-version.ts";

describe("resolveNightlyCore", () => {
  it.each([
    ["the committed version is the latest stable", "0.0.55", "v0.0.55", "0.0.56"],
    ["the committed version is behind the latest stable", "0.0.54", "v0.0.55", "0.0.56"],
    ["the committed version is ahead of the latest stable", "0.1.0", "v0.0.55", "0.1.0"],
    ["there is no stable release yet", "0.0.55", undefined, "0.0.56"],
    ["versions order by number, not text", "0.0.9", "v0.0.10", "0.0.11"],
    ["the committed version carries a prerelease", "0.1.0-beta.1", "v0.0.55", "0.1.0"],
  ])("when %s", (_case, committed, latestStable, expected) => {
    expect(resolveNightlyCore(committed, latestStable)).toBe(expected);
  });

  it("rejects a version that is not x.y.z", () => {
    expect(() => resolveNightlyCore("0.1", "v0.0.55")).toThrow("Invalid version '0.1'.");
  });
});
