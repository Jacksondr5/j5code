import { describe, expect, it } from "vite-plus/test";

import { environmentOffline } from "./environmentOffline";

describe("environmentOffline", () => {
  it.each([
    ["connected", null, false],
    ["connecting", null, false],
    ["reconnecting", null, false],
    ["reconnecting", "Could not reach the server", true],
    ["available", null, true],
    ["error", "Connection refused", true],
    ["offline", null, true],
  ] as const)(
    "%s with error %s counts as offline: %s",
    (connectionState, connectionError, offline) => {
      expect(environmentOffline({ connectionState, connectionError })).toBe(offline);
    },
  );

  it("keeps a host that has yet to approve this device online", () => {
    expect(
      environmentOffline({
        connectionState: "reconnecting",
        connectionError: "Approve this device on the host",
        connectionAwaitingApproval: true,
      }),
    ).toBe(false);
  });

  it("knows nothing about a missing environment", () => {
    expect(environmentOffline(null)).toBe(false);
  });
});
