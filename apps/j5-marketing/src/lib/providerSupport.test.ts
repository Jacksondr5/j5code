import { describe, expect, it } from "vite-plus/test";

import { PROVIDERS, providerGaps } from "./providerSupport";

describe("PROVIDERS", () => {
  it("gives a provider a hero caveat exactly when the tables show a gap for it", () => {
    for (const provider of PROVIDERS) {
      const gaps = providerGaps(provider.id);
      expect([provider.id, provider.caveat !== undefined]).toEqual([provider.id, gaps.length > 0]);
      if (provider.tone === "limits") expect(gaps, provider.id).not.toEqual([]);
    }
  });
});
