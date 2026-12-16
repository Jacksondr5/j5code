import { assert, it } from "@effect/vitest";

import { unconfirmedLeave } from "./cliConnect.ts";

const warning = {
  host: "connect.example.test",
  issuer: "https://connect.example.test",
  clientId: "client-1",
  signedOut: [
    { name: "Ada", email: "ada@example.test" },
    { name: null, email: "grace@example.test" },
  ],
  waiting: 1,
  invitations: 2,
};

it("j5 auth connect warns, and asks for --yes, only when the command would leave (AC7, AC66)", () => {
  const leave = unconfirmedLeave(warning, null);
  assert.isNotNull(leave);
  assert.include(leave!.join("\n"), "  Ada (ada@example.test)\n  grace@example.test");
  assert.include(leave!.at(-1)!, "--yes");
  // Signing in registers a new client, so it leaves even the J5 Connect the server trusts.
  assert.isNotNull(unconfirmedLeave(warning, { issuer: warning.issuer, clientId: null }));
  assert.isNotNull(unconfirmedLeave(warning, { issuer: warning.issuer, clientId: "client-2" }));
  // Joining the client the server already trusts, or with nothing joined, leaves nothing.
  assert.isNull(unconfirmedLeave(warning, { issuer: warning.issuer, clientId: "client-1" }));
  assert.isNull(unconfirmedLeave(null, null));
});
