import { PeerLinkError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  PeerClientPairing,
  PeerClientPairingIssuer,
  PeerClientPairingRefused,
} from "../../peer/PeerClientPairing.ts";

const message = "J5 Code does not pair devices or link servers through another server's link.";
const refuse = () => Effect.fail(new PeerLinkError({ reason: "disabled", message }));

export const layer = Layer.succeed(PeerClientPairing, {
  request: refuse,
  requestForLink: refuse,
});

export const layerIssuer = Layer.succeed(PeerClientPairingIssuer, {
  issue: Effect.fn("PeerClientPairingIssuer.issue")(() =>
    Effect.fail(new PeerClientPairingRefused({ reason: "disabled", message })),
  ),
});
