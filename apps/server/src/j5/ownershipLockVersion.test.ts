import { assert, it } from "@effect/vitest";

import {
  J5_FIRST_OWNERSHIP_LOCK_VERSION,
  predatesJ5OwnershipLock,
} from "./ownershipLockVersion.ts";

it.each([
  ["0.0.49", true],
  ["0.0.49-nightly.20261014.5", true],
  [J5_FIRST_OWNERSHIP_LOCK_VERSION, false],
  ["0.0.50", false],
] as const)("a J5 service at %s predates the ownership lock: %s", (version, refused) => {
  assert.equal(predatesJ5OwnershipLock(version), refused);
});
