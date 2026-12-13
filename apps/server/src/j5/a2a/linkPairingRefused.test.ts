import { AuthSessionId, AuthStandardClientScopes } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { PeerClientPairingIssuer } from "../../peer/PeerClientPairing.ts";
import { layer, LINK_PAIRING_NOT_SUPPORTED } from "./linkPairingRefused.ts";

it.effect("refuses the pairings upstream would mint for a full-access link", () =>
  Effect.gen(function* () {
    const issuer = yield* PeerClientPairingIssuer;
    const fullAccessLink = {
      sessionId: AuthSessionId.make("session:link"),
      label: "J5 Code · Laptop",
      access: "full-access",
      peerLink: true,
    } as const;
    for (const request of [
      { clientLabel: "Phone", scopes: AuthStandardClientScopes },
      { clientLabel: "Phone", scopes: [], link: { access: "full-access" } },
    ] as const) {
      const refused = yield* issuer.issue(fullAccessLink, request).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "PeerClientPairingRefused");
      assert.strictEqual(refused.message, LINK_PAIRING_NOT_SUPPORTED);
    }
  }).pipe(Effect.provide(layer)),
);
