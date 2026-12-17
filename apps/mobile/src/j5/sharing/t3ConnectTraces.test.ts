import { expect, it, vi } from "vite-plus/test";

const expo = vi.hoisted(() => ({ extra: {} as Record<string, unknown> }));
vi.mock("expo-constants", () => ({
  default: {
    get expoConfig() {
      return { extra: expo.extra };
    },
  },
}));

const observability = {
  tracesUrl: "https://traces.example.test/v1/traces",
  tracesDataset: "mobile-traces",
  tracesToken: "public-ingest-token",
};
const connect = {
  clerk: { publishableKey: "pk_test_example", jwtTemplate: "relay" },
  relay: { url: "https://relay.example.test" },
};

it("sends connection traces only from a build that offers T3 Connect", async () => {
  const { resolveTracingConfig } = await import("../../features/observability/tracing");
  expo.extra = { observability };
  expect(resolveTracingConfig()).toBeNull();
  expo.extra = { observability, ...connect };
  expect(resolveTracingConfig()).toEqual(observability);
});
