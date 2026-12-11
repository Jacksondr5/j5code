import { assert, it } from "@effect/vitest";

import { resolveTier } from "./modelTier.ts";

it("resolves the bundled manifest to a Sonnet or Sol floor and a non-empty matrix", () => {
  assert.match(resolveTier("floor", "claude").join(), /^claude-sonnet-[\d-]+$/);
  assert.match(resolveTier("floor", "codex").join(), /^gpt-[\d.]+-sol$/);
  assert.isNotEmpty(resolveTier("matrix", "claude"));
  assert.isNotEmpty(resolveTier("matrix", "codex"));
});

it("picks N and N−1 per Sonnet-level family, leaving out sub-Sonnet and unparsed slugs", () => {
  const manifest = {
    providers: {
      claudeAgent: {
        models: [
          { slug: "claude-sonnet-5-5", status: "legacy" },
          { slug: "claude-sonnet-6", status: "current" },
          { slug: "claude-sonnet-5", status: "legacy" },
          { slug: "claude-haiku-6", status: "current" },
          { slug: "claude-opus-6-1", status: "current" },
          { slug: "claude-opus-6", status: "legacy" },
        ],
      },
      codex: {
        models: [
          { slug: "gpt-6.1-sol", status: "legacy" },
          { slug: "gpt-7-sol", status: "current" },
          { slug: "gpt-6-sol", status: "legacy" },
          { slug: "gpt-7-astra", status: "current" },
          { slug: "gpt-5.6-terra", status: "legacy" },
          { slug: "gpt-5.4-terra", status: "legacy" },
          { slug: "gpt-7-luna", status: "current" },
          { slug: "gpt-7-mini", status: "current" },
          { slug: "gpt-7-spark", status: "current" },
          { slug: "gpt-5.5", status: "legacy" },
          { slug: "gpt-5.3-codex-spark", status: "legacy" },
          { slug: "gpt-daybreak-blue-latest", status: "current" },
        ],
      },
    },
  };
  assert.deepStrictEqual(resolveTier("floor", "claude", manifest), ["claude-sonnet-5-5"]);
  assert.deepStrictEqual(resolveTier("floor", "codex", manifest), ["gpt-6.1-sol"]);
  assert.deepStrictEqual(resolveTier("matrix", "claude", manifest), [
    "claude-sonnet-6",
    "claude-sonnet-5-5",
    "claude-opus-6-1",
    "claude-opus-6",
  ]);
  assert.deepStrictEqual(resolveTier("matrix", "codex", manifest), [
    "gpt-7-sol",
    "gpt-6.1-sol",
    "gpt-7-astra",
    "gpt-5.6-terra",
    "gpt-5.4-terra",
  ]);
});

it("falls back to N for the floor when its family has no earlier generation", () => {
  const manifest = { providers: { codex: { models: [{ slug: "gpt-7-sol", status: "current" }] } } };
  assert.deepStrictEqual(resolveTier("floor", "codex", manifest), ["gpt-7-sol"]);
});
