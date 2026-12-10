import { assert, it } from "@effect/vitest";

import { j5GuestReadTests } from "./guest-access-tests.ts";

it("runs the guest access tests when a file that decides a guest's access changes", () => {
  const guest = "apps/server/src/j5/sharing/GuestArtifacts.test.ts";
  const crew = "apps/server/src/j5/a2a/crewAccessRpc.test.ts";
  const cases: Array<[string, Array<string>]> = [
    ["packages/contracts/src/j5.ts", [guest]],
    ["apps/server/src/j5/a2a/clientReadRpc.ts", [guest, crew]],
    ["apps/server/src/j5/sharing/AccessGate.ts", [guest]],
    ["apps/server/src/j5/sharing/PersonAccess.ts", [guest, crew]],
    ["apps/server/src/j5/sharing/connectionWriter.ts", [guest, crew]],
    ["apps/server/src/j5/a2a/clientActionRpc.ts", [crew]],
    ["packages/contracts/src/orchestration.ts", []],
  ];
  for (const [file, tests] of cases) {
    assert.deepStrictEqual(j5GuestReadTests([file]), tests, file);
  }
});
