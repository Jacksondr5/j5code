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
  DpopConnectionCredential,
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

const TAILNET = {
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

/**
 * Saved servers' addresses, each answering its descriptor as the environment given (`null`: no
 * answer) and the suspension read as given; every request is recorded with its credential.
 */
const suspensionHarness = (
  hosts: Record<
    string,
    { readonly environmentId: string | null; readonly suspended?: unknown; readonly left?: unknown }
  >,
  credential?: ConnectionCredential,
) => {
  const asked: Array<string> = [];
  const layer = Layer.mergeAll(
    Layer.succeed(
      ConnectionCredentialStore.ConnectionCredentialStore,
      ConnectionCredentialStore.make({
        get: (id) =>
          Effect.succeedSome(
            credential ?? new BearerConnectionCredential({ token: `token-${id}` }),
          ),
        put: () => Effect.void,
        remove: () => Effect.void,
      }),
    ),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => {
          const url = new URL(request.url);
          asked.push(`${url.host}${url.pathname} ${request.headers.authorization ?? "-"}`);
          const host = hosts[url.host];
          const body =
            host === undefined || host.environmentId === null
              ? null
              : url.pathname === "/.well-known/t3/environment"
                ? {
                    environmentId: host.environmentId,
                    label: "Team server",
                    platform: { os: "linux", arch: "x64" },
                    serverVersion: "0.0.0-test",
                    capabilities: { repositoryIdentity: true },
                  }
                : {
                    suspended: host.suspended ?? null,
                    ...(host.left === undefined ? {} : { left: host.left }),
                  };
          return HttpClientResponse.fromWeb(
            request,
            body === null
              ? new Response(null, { status: 502 })
              : new Response(JSON.stringify(body), { status: 200 }),
          );
        }),
      ),
    ),
  );
  return { asked, layer };
};

const SUSPENDED = {
  server: "Team server",
  host: "connect.example.test",
  email: "ada@example.test",
  lastConfirmedAt: "2026-11-27T00:00:00.000Z",
};

it.effect(
  "asks a saved server with its stored token whether the person is suspended (J5 Connect AC31)",
  () =>
    Effect.gen(function* () {
      const suspended = suspensionHarness({
        "team.example": { environmentId: ENVIRONMENT, suspended: SUSPENDED },
      });
      const answer = yield* readSavedSuspension(ENTRY).pipe(Effect.provide(suspended.layer));
      assert.strictEqual(answer?.kind === "suspended" && answer.email, "ada@example.test");
      assert.strictEqual(answer?.httpBaseUrl, "https://team.example/");
      assert.deepStrictEqual(suspended.asked, [
        "team.example/.well-known/t3/environment -",
        `team.example${J5_IDENTITY_SUSPENSION_PATH} Bearer token-connection:team`,
      ]);

      const notSuspended = suspensionHarness({ "team.example": { environmentId: ENVIRONMENT } });
      assert.isNull(yield* readSavedSuspension(ENTRY).pipe(Effect.provide(notSuspended.layer)));

      // AC72: a device that leaving a J5 Connect signed out is told that instead. Its DPoP token
      // can't renew, so it is shown as it was stored.
      const left = suspensionHarness(
        {
          "team.example": {
            environmentId: ENVIRONMENT,
            left: { server: "Team server", host: "connect.example.test" },
          },
        },
        new DpopConnectionCredential({ accessToken: "dpop-token", expiresAtEpochMs: 0 }),
      );
      assert.deepStrictEqual(yield* readSavedSuspension(ENTRY).pipe(Effect.provide(left.layer)), {
        kind: "left",
        server: "Team server",
        host: "connect.example.test",
        httpBaseUrl: "https://team.example/",
      });
      assert.include(left.asked, `team.example${J5_IDENTITY_SUSPENSION_PATH} DPoP dpop-token`);
    }),
);

it.effect("sends the token only to an address that answers as the saved server", () =>
  Effect.gen(function* () {
    const elsewhere = suspensionHarness({
      "team.example": { environmentId: "environment:someone-else", suspended: SUSPENDED },
    });
    const answer = yield* readSavedSuspension(ENTRY).pipe(
      Effect.provide(elsewhere.layer),
      Effect.flip,
    );
    // No route answered as this server, which isn't "not suspended": the caller asks again later.
    assert.strictEqual(answer._tag, "SuspensionUnanswered");
    assert.deepStrictEqual(elsewhere.asked, ["team.example/.well-known/t3/environment -"]);
  }),
);

it.effect("asks a saved server's other routes when the first can't answer", () =>
  Effect.gen(function* () {
    const { asked, layer } = suspensionHarness({
      "team.example": { environmentId: null },
      "tailnet.example": { environmentId: ENVIRONMENT, suspended: SUSPENDED },
    });
    const answer = yield* readSavedSuspension({ ...ENTRY, alternateRoutes: [TAILNET] }).pipe(
      Effect.provide(layer),
    );
    assert.strictEqual(answer?.httpBaseUrl, "https://tailnet.example/");
    assert.deepStrictEqual(asked, [
      "team.example/.well-known/t3/environment -",
      "tailnet.example/.well-known/t3/environment -",
      `tailnet.example${J5_IDENTITY_SUSPENSION_PATH} Bearer token-connection:tailnet`,
    ]);
  }),
);
