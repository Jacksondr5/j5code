import { EnvironmentId } from "@t3tools/contracts";
import type { SignInsNeeded } from "@t3tools/contracts/j5";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { J5ReadSource } from "./readSources.ts";
import { accessEndsTimeLabel, mergeSignInNeededSources } from "./signInsNeeded.ts";

const endsAt = DateTime.makeUnsafe("2026-12-15T20:58:00.000Z");
const source = (label: string, data: SignInsNeeded | null): J5ReadSource<SignInsNeeded> => ({
  environmentId: EnvironmentId.make(`env:${label}`),
  environmentLabel: label,
  connected: true,
  status: data === null ? "unsupported" : "ready",
  data,
  error: null,
  refreshing: false,
});

describe("mergeSignInNeededSources", () => {
  it("gives the reader's own item and an Owner's item per server, and skips the rest", () => {
    const person = { personId: "human:b", personName: "B", email: null, accessEndsAt: endsAt };
    const merged = mergeSignInNeededSources({
      isReady: true,
      sources: [
        source("Acme", {
          host: "connect.example.test",
          issuer: "https://connect.example.test",
          you: { account: "a@example.test", accessEndsAt: endsAt, firstOwner: false },
          people: [person],
        }),
        // A server from before this read, one with nothing to say, and one that left J5 Connect.
        source("Old", null),
        source("Quiet", {
          host: "connect.example.test",
          issuer: "https://connect.example.test",
          you: null,
          people: [],
        }),
        source("Left", { host: null, issuer: null, you: null, people: [] }),
      ],
    });
    expect(merged.own.map((item) => [item.environmentLabel, item.account])).toEqual([
      ["Acme", "a@example.test"],
    ]);
    expect(merged.others.map((item) => [item.environmentLabel, item.people])).toEqual([
      ["Acme", [person]],
    ]);
  });
});

describe("accessEndsTimeLabel", () => {
  it("names today or tomorrow by the reader's own day", () => {
    const local = DateTime.setZone(endsAt, DateTime.zoneMakeLocal());
    const sameDay = DateTime.toEpochMillis(DateTime.startOf(local, "day"));
    const dayBefore = DateTime.toEpochMillis(
      DateTime.subtract(DateTime.startOf(local, "day"), { hours: 1 }),
    );
    expect(accessEndsTimeLabel(endsAt, sameDay, undefined, "en-US")).toMatch(/^today at /);
    expect(accessEndsTimeLabel(endsAt, dayBefore, undefined, "en-US")).toMatch(/^tomorrow at /);
  });
});
