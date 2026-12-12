import { describe, expect, it } from "vite-plus/test";

import { isLaterRelease } from "./providerSupport";

describe("isLaterRelease", () => {
  it("compares each part as a number, so the nightly marks drop once a later stable ships", () => {
    expect(isLaterRelease("0.0.56", "0.0.55")).toBe(true);
    expect(isLaterRelease("0.1.0", "0.0.55")).toBe(true);
    expect(isLaterRelease("0.0.100", "0.0.55")).toBe(true);
    expect(isLaterRelease("0.0.55", "0.0.55")).toBe(false);
    expect(isLaterRelease("0.0.9", "0.0.55")).toBe(false);
  });
});
