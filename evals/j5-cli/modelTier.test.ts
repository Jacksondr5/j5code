import { assert, it } from "@effect/vitest";

import { resolveTier } from "./modelTier.ts";

it("resolves the bundled manifest to Sonnet-level N and N−1, leaving out sub-Sonnet models", () => {
  assert.deepStrictEqual(resolveTier("floor", "claude"), ["claude-sonnet-5"]);
  assert.deepStrictEqual(resolveTier("floor", "codex"), ["gpt-6-sol"]);
  assert.deepStrictEqual(resolveTier("matrix", "claude"), [
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-sonnet-5-5",
    "claude-sonnet-5",
    "claude-fable-5-2",
    "claude-fable-5-1",
  ]);
  assert.deepStrictEqual(resolveTier("matrix", "codex"), [
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-6-astra",
    "gpt-5.6-terra",
  ]);
});

it("moves N and N−1 forward when the manifest adds a generation", () => {
  const manifest = {
    providers: {
      claudeAgent: {
        models: [
          { slug: "claude-sonnet-5-5", status: "legacy" },
          { slug: "claude-sonnet-6", status: "current" },
          { slug: "claude-sonnet-5", status: "legacy" },
          { slug: "claude-haiku-6", status: "current" },
          // A preview newer than the current model is neither N nor N−1.
          { slug: "claude-opus-7", status: "preview" },
          { slug: "claude-opus-6-1", status: "current" },
          { slug: "claude-opus-6", status: "legacy" },
        ],
      },
      codex: {
        models: [
          { slug: "gpt-6.1-sol", status: "legacy" },
          { slug: "gpt-7-sol", status: "current" },
          { slug: "gpt-6-sol", status: "legacy" },
          { slug: "gpt-7-luna", status: "current" },
          { slug: "gpt-7-mini", status: "current" },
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
  assert.deepStrictEqual(resolveTier("matrix", "codex", manifest), ["gpt-7-sol", "gpt-6.1-sol"]);
});

it("falls back to N for the floor when its family has no earlier generation", () => {
  const manifest = { providers: { codex: { models: [{ slug: "gpt-7-sol", status: "current" }] } } };
  assert.deepStrictEqual(resolveTier("floor", "codex", manifest), ["gpt-7-sol"]);
});
