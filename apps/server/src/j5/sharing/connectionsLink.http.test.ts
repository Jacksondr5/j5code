import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AuthOrchestrationReadScope, EnvironmentHttpApi } from "@t3tools/contracts";
import { LEVEL_PERMISSIONS } from "@t3tools/contracts/j5";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as AuthHttp from "../../auth/http.ts";
import * as PairingGrantStore from "../../auth/PairingGrantStore.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { gateEnvironmentAuth } from "./AccessGate.ts";
import { peopleLayer } from "./test-support/accessHarness.ts";

class AuthTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.auth) {}

// The server's auth as it composes it: upstream's, behind J5's gate, over J5's people.
const services = gateEnvironmentAuth(
  EnvironmentAuth.layer.pipe(
    Layer.provideMerge(peopleLayer),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provide(ServerEnvironment.layerIdentity),
    Layer.provideMerge(ManagedPolicy.layerTest()),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "j5-connections-link-" })),
  ),
).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer)),
);

const routes = HttpApiBuilder.layer(AuthTestApi).pipe(
  Layer.provide(AuthHttp.layer),
  Layer.provide(AuthHttp.layerAuthenticatedAuth),
  Layer.provideMerge(services),
  Layer.provideMerge(
    HttpPlatform.layer.pipe(
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      Layer.provideMerge(Etag.layerWeak),
    ),
  ),
);

// The web handler runs on its own runtime, so this needs wall-clock time.
it.live(
  "refuses a Connections link from a session that is no person's, and revokes it (People and access AC5)",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const memoMap = yield* Layer.makeMemoMap;
        const context = yield* Layer.buildWithMemoMap(services, memoMap, yield* Effect.scope);
        // The CLI's own session holds Manage access, and the gate leaves a service session whole.
        const { token, before } = yield* Effect.gen(function* () {
          const sessions = yield* SessionStore.SessionStore;
          const grants = yield* PairingGrantStore.PairingGrantStore;
          const issued = yield* sessions.issue({
            method: "bearer-access-token",
            subject: "cli-issued-session",
            scopes: LEVEL_PERMISSIONS.owner,
          });
          return { token: issued.token, before: (yield* grants.listActive()).length };
        }).pipe(Effect.provideContext(context));

        const random = yield* SecureRandom.SecureRandom;
        const response = yield* Effect.acquireUseRelease(
          Effect.sync(() => HttpRouter.toWebHandler(routes, { memoMap, disableLogger: true })),
          (environment) =>
            Effect.promise(async () => {
              const answer = await environment.handler(
                new Request("http://127.0.0.1/api/auth/pairing-token", {
                  method: "POST",
                  headers: {
                    host: "127.0.0.1",
                    authorization: `Bearer ${token}`,
                    "content-type": "application/json",
                  },
                  body: JSON.stringify({ scopes: [AuthOrchestrationReadScope] }),
                }),
                Context.make(SecureRandom.SecureRandom, random),
              );
              return { status: answer.status, body: await answer.text() };
            }),
          (environment) => Effect.promise(() => environment.dispose()),
        );
        expect(response.status).toBe(403);
        expect(response.body).toContain("Only an Owner's device can make a pairing link.");
        const after = yield* PairingGrantStore.PairingGrantStore.pipe(
          Effect.flatMap((grants) => grants.listActive()),
          Effect.provideContext(context),
        );
        expect(after.length).toBe(before);
      }),
    ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);
