import { AuthSessionId, AuthStandardClientScopes } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";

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

it.effect("does not tell a linked server that it pairs through a link", () =>
  Effect.gen(function* () {
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const { capabilities } = yield* environment.getDescriptor;
    // The linking server asks only a peer that says it can (`PeerClientPairing.request`).
    assert.isUndefined(capabilities.linkClientPairing);
    assert.isUndefined(capabilities.linkPairingForLink);
    assert.isTrue(capabilities.peerLinks);
  }).pipe(
    Effect.provide(
      ServerEnvironment.layer.pipe(
        Layer.provide(ServerSecretStore.layer),
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "j5-link-pairing-" })),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
    Effect.provideService(HostProcess.Environment, {}),
  ),
);
