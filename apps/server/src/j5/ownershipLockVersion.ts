import { compareExactServiceVersions } from "../cloud/serviceProtocol.ts";

/** The first J5 release whose server takes upstream's ownership lock (FORK.md case 84). */
export const J5_FIRST_OWNERSHIP_LOCK_VERSION = "0.0.50-nightly.20261018.6";

/** J5's versions are its own line, so upstream's stable 0.1.0 cutoff would refuse every J5 service. */
export const predatesJ5OwnershipLock = (version: string): boolean =>
  compareExactServiceVersions(version, J5_FIRST_OWNERSHIP_LOCK_VERSION) < 0;
