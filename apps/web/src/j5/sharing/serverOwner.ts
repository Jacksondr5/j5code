import type { EnvironmentId } from "@t3tools/contracts";

// `access.ts`, which owns the connection runtime, hands the read over when it loads, as it does
// for `threadOperability.ts`. Until then, and for a server that cannot say, the person is read as
// an Owner, which is upstream's behavior; the server refuses what is not theirs.
let ownsServer: (environmentId: EnvironmentId) => boolean = () => true;

/** Called once by `access.ts` with the read of whether this connection's person owns a server. */
export function provideServerOwner(read: (environmentId: EnvironmentId) => boolean) {
  ownsServer = read;
}

/** `useOwnedEnvironmentIds().has(environmentId)` for code that runs outside a render. */
export function readOwnsServer(environmentId: EnvironmentId): boolean {
  return ownsServer(environmentId);
}
