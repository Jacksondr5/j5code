import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { PeerClientPairingIssuer, PeerClientPairingRefused } from "../../peer/PeerClientPairing.ts";

export const LINK_PAIRING_NOT_SUPPORTED =
  "This server does not pair a device or a link through a link. Pair it from this server's Settings → Sharing & access.";

/**
 * Upstream mints a pairing credential for a full-access link that asks. That credential names no
 * person, so what it pairs reaches nothing (register D33); J5 refuses instead.
 */
export const layer = Layer.succeed(
  PeerClientPairingIssuer,
  PeerClientPairingIssuer.of({
    issue: Effect.fn("j5.a2a.linkPairingRefused.issue")(function () {
      return Effect.fail(
        new PeerClientPairingRefused({ reason: "policy", message: LINK_PAIRING_NOT_SUPPORTED }),
      );
    }),
  }),
);
