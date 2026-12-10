// Tests of a guest's access that no test beside these files selects (FORK.md case 93).
const triggers = {
  "apps/server/src/j5/sharing/GuestArtifacts.test.ts": [
    "packages/contracts/src/j5.ts",
    "apps/server/src/j5/a2a/clientReadRpc.ts",
    "apps/server/src/j5/sharing/AccessGate.ts",
    "apps/server/src/j5/sharing/PersonAccess.ts",
    "apps/server/src/j5/sharing/connectionWriter.ts",
  ],
  "apps/server/src/j5/a2a/crewAccessRpc.test.ts": [
    "apps/server/src/j5/a2a/clientReadRpc.ts",
    "apps/server/src/j5/a2a/clientActionRpc.ts",
    "apps/server/src/j5/sharing/PersonAccess.ts",
    "apps/server/src/j5/sharing/connectionWriter.ts",
  ],
};

export const j5GuestReadTests = (files: ReadonlyArray<string>) =>
  Object.entries(triggers)
    .filter(([, sources]) => sources.some((file) => files.includes(file)))
    .map(([test]) => test);
