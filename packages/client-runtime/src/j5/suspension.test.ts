import { describe, expect, it } from "vite-plus/test";

import { pickedSuspended } from "./suspension.ts";

const person = (personId: string) => ({
  personId,
  personName: personId,
  email: null,
  lastConfirmedAt: null,
});

describe("pickedSuspended", () => {
  it("keeps the one person left picked when they were unticked among several", () => {
    const unticked = new Set(["human:b"]);
    expect(pickedSuspended([person("human:a"), person("human:b")], unticked)).toEqual([
      person("human:a"),
    ]);
    // A recovers and leaves the list: B has no box to tick, so B is who Remove acts on.
    expect(pickedSuspended([person("human:b")], unticked)).toEqual([person("human:b")]);
  });
});
