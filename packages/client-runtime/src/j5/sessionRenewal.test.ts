import { assert, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";
import { J5_IDENTITY_SUSPENSION_PATH, J5_SESSION_RENEW_PATH } from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, HttpClientResponse } from "effect/http";

import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
  type ConnectionCredential,
} from "../connection/catalog.ts";
import * as ConnectionCredentialStore from "../connection/credentialStore.ts";
import { BearerConnectionTarget } from "../connection/model.ts";
import { readSavedSuspension, renewSavedSession } from "./sessionRenewal.ts";

const ENVIRONMENT = EnvironmentId.make("environment:remote");
const ENTRY: ConnectionCatalogEntry = {
  target: new BearerConnectionTarget({
    environmentId: ENVIRONMENT,
    label: "Team server",
    connectionId: "connection:team",
  }),
  profile: Option.some(
    new BearerConnectionProfile({
      connectionId: "connection:team",
      environmentId: ENVIRONMENT,
      label: "Team server",
      httpBaseUrl: "https://team.example/",
      wsBaseUrl: "wss://team.example/",
    }),
  ),
  enabled: true,
};

const tokenOf = (credential: ConnectionCredential | undefined) =>
  credential?._tag === "BearerConnectionCredential" ? credential.token : undefined;

/** A saved token, and a server that answers the renewal route as given. */
const harness = (answer: { readonly status: number; readonly body: unknown }) => {
  const stored = new Map<string, ConnectionCredential>([
    ["connection:team", new BearerConnectionCredential({ token: "old-token" })],
  ]);
  const asked: Array<{ readonly url: string; readonly authorization: string | undefined }> = [];
  const layer = Layer.mergeAll(
    Layer.succeed(
      ConnectionCredentialStore.ConnectionCredentialStore,
      ConnectionCredentialStore.make({
        get: (id) => Effect.succeed(Option.fromNullishOr(stored.get(id))),
        put: (id, credential) => Effect.sync(() => void stored.set(id, credential)),
        remove: (id) => Effect.sync(() => void stored.delete(id)),
      }),
    ),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => {
          asked.push({ url: request.url, authorization: request.headers.authorization });
          return HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify(answer.body), { status: answer.status }),
          );
        }),
      ),
    ),
  );
  return { stored, asked, layer };
};

it.effect("stores the token a saved server renews its session with", () =>
  Effect.gen(function* () {
    const { stored, asked, layer } = harness({
      status: 200,
      body: { renewed: true, token: "new-token", expiresAt: "2026-11-01T00:00:00.000Z" },
    });
    assert.isTrue(yield* renewSavedSession(ENTRY).pipe(Effect.provide(layer)));
    assert.deepStrictEqual(asked, [
      { url: `https://team.example${J5_SESSION_RENEW_PATH}`, authorization: "Bearer old-token" },
    ]);
    assert.strictEqual(tokenOf(stored.get("connection:team")), "new-token");
  }),
);

it.effect("leaves the token as it is when the server will not renew it", () =>
  Effect.gen(function* () {
    for (const answer of [
      { status: 401, body: { error: "not_renewable" } },
      { status: 200, body: { renewed: false } },
    ]) {
      const { stored, layer } = harness(answer);
      assert.isFalse(yield* renewSavedSession(ENTRY).pipe(Effect.provide(layer)));
      assert.strictEqual(tokenOf(stored.get("connection:team")), "old-token");
    }
  }),
);

it.effect(
  "asks a saved server with its stored token whether the person is suspended (J5 Connect AC31)",
  () =>
    Effect.gen(function* () {
      const suspended = {
        server: "Team server",
        host: "connect.example.test",
        email: "ada@example.test",
        lastConfirmedAt: "2026-11-27T00:00:00.000Z",
      };
      const { asked, layer } = harness({ status: 200, body: { suspended } });
      const answer = yield* readSavedSuspension(ENTRY).pipe(Effect.provide(layer));
      assert.strictEqual(answer?.email, "ada@example.test");
      assert.strictEqual(answer?.httpBaseUrl, "https://team.example/");
      assert.deepStrictEqual(asked, [
        {
          url: `https://team.example${J5_IDENTITY_SUSPENSION_PATH}`,
          authorization: "Bearer old-token",
        },
      ]);

      const notSuspended = harness({ status: 200, body: { suspended: null } });
      assert.isNull(yield* readSavedSuspension(ENTRY).pipe(Effect.provide(notSuspended.layer)));
      const unpaired = harness({ status: 401, body: {} });
      assert.isNull(yield* readSavedSuspension(ENTRY).pipe(Effect.provide(unpaired.layer)));
    }),
);

it.effect("asks a saved server's other routes when the first can't answer", () =>
  Effect.gen(function* () {
    const tailnet = {
      target: new BearerConnectionTarget({
        environmentId: ENVIRONMENT,
        label: "Team server",
        connectionId: "connection:tailnet",
      }),
      profile: Option.some(
        new BearerConnectionProfile({
          connectionId: "connection:tailnet",
          environmentId: ENVIRONMENT,
          label: "Team server",
          httpBaseUrl: "https://tailnet.example/",
          wsBaseUrl: "wss://tailnet.example/",
        }),
      ),
    };
    const asked: Array<string> = [];
    const layer = Layer.mergeAll(
      Layer.succeed(
        ConnectionCredentialStore.ConnectionCredentialStore,
        ConnectionCredentialStore.make({
          get: (id) =>
            Effect.succeed(Option.some(new BearerConnectionCredential({ token: `token-${id}` }))),
          put: () => Effect.void,
          remove: () => Effect.void,
        }),
      ),
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            asked.push(`${request.url} ${request.headers.authorization}`);
            const reached = request.url.startsWith("https://tailnet.example");
            return HttpClientResponse.fromWeb(
              request,
              reached
                ? new Response(
                    JSON.stringify({
                      suspended: {
                        server: "Team server",
                        host: null,
                        email: null,
                        lastConfirmedAt: null,
                      },
                    }),
                    { status: 200 },
                  )
                : new Response(null, { status: 502 }),
            );
          }),
        ),
      ),
    );
    const answer = yield* readSavedSuspension({ ...ENTRY, alternateRoutes: [tailnet] }).pipe(
      Effect.provide(layer),
    );
    assert.strictEqual(answer?.httpBaseUrl, "https://tailnet.example/");
    assert.deepStrictEqual(asked, [
      `https://team.example${J5_IDENTITY_SUSPENSION_PATH} Bearer token-connection:team`,
      `https://tailnet.example${J5_IDENTITY_SUSPENSION_PATH} Bearer token-connection:tailnet`,
    ]);
  }),
);
