import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as PeerClientPairing from "../../peer/PeerClientPairing.ts";

/**
 * Automatic client pairing through a linked environment (`pairClient` / `pairLink`) is not
 * supported in J5 Code, so the peer-side HTTP route always refuses with 403.
 */
export const layerUnsupportedPeerClientPairingIssuer = Layer.succeed(
  PeerClientPairing.PeerClientPairingIssuer,
  PeerClientPairing.PeerClientPairingIssuer.of({
    issue: Effect.fn("PeerClientPairing.PeerClientPairingIssuer.issue")(function* () {
      return yield* new PeerClientPairing.PeerClientPairingRefused({
        reason: "disabled",
        message: "Automatic pairing through a linked environment is not supported in J5 Code.",
      });
    }),
  }),
);
