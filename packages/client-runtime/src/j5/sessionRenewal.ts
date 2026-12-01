import {
  J5_IDENTITY_SUSPENSION_PATH,
  J5_SESSION_RENEW_PATH,
  SessionRenewal,
  SuspensionAnswerJson,
} from "@t3tools/contracts/j5";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { BearerConnectionCredential, type ConnectionCatalogEntry } from "../connection/catalog.ts";
import { ConnectionCredentialStore } from "../connection/credentialStore.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { credentialConnectionId, routeHttpBaseUrl, usableRoutes } from "../connection/routes.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";

/**
 * Renews a saved bearer token's session that J5 ended for a change of its person's level (People
 * and access AC17): asks the renewal route with the old token, stores the new one and connects
 * again, once. A token the server will not renew is left for the person to pair again. The
 * browser's own server renews through its cookie instead, in the web client's sign-in gate.
 */

const decodeRenewal = HttpClientResponse.schemaBodyJson(SessionRenewal);
const decodeSuspension = HttpClientResponse.schemaBodyJson(SuspensionAnswerJson);

/**
 * The bearer connection a saved entry stores its token under, and where it is reached. A T3
 * Connect route proves itself with DPoP, whose sessions are never renewed.
 */
const bearerOf = (entry: Pick<ConnectionCatalogEntry, "target" | "profile">) =>
  entry.target._tag === "BearerConnectionTarget" &&
  Option.getOrNull(entry.profile)?._tag === "BearerConnectionProfile" &&
  (Option.getOrNull(entry.profile) as { readonly authorization?: string }).authorization ===
    undefined
    ? {
        connectionId: credentialConnectionId(entry.target.connectionId),
        httpBaseUrl: routeHttpBaseUrl({ target: entry.target, profile: entry.profile }),
      }
    : null;

/** Renews a saved server's session with its stored token; `true` when a new one was stored. */
export const renewSavedSession = Effect.fn("j5.sessionRenewal.renewSavedSession")(function* (
  entry: ConnectionCatalogEntry,
) {
  const bearer = bearerOf(entry);
  if (bearer === null || bearer.httpBaseUrl === null) return false;
  const credentials = yield* ConnectionCredentialStore;
  const stored = Option.getOrNull(yield* credentials.get(bearer.connectionId));
  // A DPoP credential renews with the host itself and J5's renewal route refuses it.
  if (stored?._tag !== "BearerConnectionCredential") return false;
  const client = yield* HttpClient.HttpClient;
  const response = yield* client.execute(
    HttpClientRequest.post(new URL(J5_SESSION_RENEW_PATH, bearer.httpBaseUrl).toString()).pipe(
      HttpClientRequest.bearerToken(stored.token),
    ),
  );
  if (response.status !== 200) return false;
  const renewal = yield* decodeRenewal(response);
  if (!renewal.renewed || renewal.token === undefined) return false;
  yield* credentials.put(
    bearer.connectionId,
    new BearerConnectionCredential({ token: renewal.token }),
  );
  return true;
});

const SUSPENSION_TIMEOUT = "10 seconds";
const DESCRIPTOR_TIMEOUT_MS = 5_000;

/**
 * One bearer route's answer, with the token stored for it; `null` when it can't answer. The token
 * leaves only once the address answers as this environment, as a connection checks first: a
 * saved LAN address can belong to another machine on another network.
 */
const suspensionAt = Effect.fn("j5.sessionRenewal.suspensionAt")(function* (bearer: {
  readonly environmentId: EnvironmentId;
  readonly connectionId: string;
  readonly httpBaseUrl: string;
}) {
  const descriptor = yield* fetchRemoteEnvironmentDescriptor({
    httpBaseUrl: bearer.httpBaseUrl,
    timeoutMs: DESCRIPTOR_TIMEOUT_MS,
  });
  if (descriptor.environmentId !== bearer.environmentId) return null;
  const credentials = yield* ConnectionCredentialStore;
  const stored = Option.getOrNull(yield* credentials.get(bearer.connectionId));
  if (stored?._tag !== "BearerConnectionCredential") return null;
  const client = yield* HttpClient.HttpClient;
  const response = yield* client.execute(
    HttpClientRequest.get(new URL(J5_IDENTITY_SUSPENSION_PATH, bearer.httpBaseUrl).toString()).pipe(
      HttpClientRequest.bearerToken(stored.token),
    ),
  );
  if (response.status !== 200) return null;
  const answer = yield* decodeSuspension(response);
  return { suspended: answer.suspended, httpBaseUrl: bearer.httpBaseUrl };
});

/**
 * Whether a saved server refuses its stored token because the person is suspended (J5 Connect
 * AC31), asked with that token as the renewal is: a refused connection has no prepared one to ask
 * with. Each usable bearer route is asked in turn, and the first to answer decides. `null` for a
 * person not suspended, or a server no route can ask.
 */
export const readSavedSuspension = Effect.fn("j5.sessionRenewal.readSavedSuspension")(function* (
  entry: ConnectionCatalogEntry,
) {
  for (const route of usableRoutes(entry)) {
    const bearer = bearerOf(route);
    if (bearer === null || bearer.httpBaseUrl === null) continue;
    const answer = yield* suspensionAt({
      environmentId: entry.target.environmentId,
      connectionId: bearer.connectionId,
      httpBaseUrl: bearer.httpBaseUrl,
    }).pipe(
      Effect.timeout(SUSPENSION_TIMEOUT),
      Effect.orElseSucceed(() => null),
    );
    if (answer === null) continue;
    return answer.suspended === null
      ? null
      : { ...answer.suspended, httpBaseUrl: answer.httpBaseUrl };
  }
  return null;
});

/**
 * Follows one saved server's connection, renewing each time it is refused for authentication. It
 * ends when the server is removed, which frees its place among those followed.
 */
const follow = Effect.fn("j5.sessionRenewal.follow")(function* (
  environmentId: Parameters<EnvironmentRegistry["Service"]["stateChanges"]>[0],
) {
  const registry = yield* EnvironmentRegistry;
  yield* registry.stateChanges(environmentId).pipe(
    Stream.filter(
      (state) =>
        state.phase === "blocked" &&
        state.lastFailure?._tag === "ConnectionBlockedError" &&
        state.lastFailure.reason === "authentication",
    ),
    Stream.mapEffect(() =>
      Effect.gen(function* () {
        const entry = (yield* SubscriptionRef.get(registry.entries)).get(environmentId);
        if (entry === undefined) return;
        if (yield* renewSavedSession(entry)) yield* registry.retryNow(environmentId);
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("J5 could not renew a saved server's session", {
            environmentId,
            cause,
          }),
        ),
      ),
    ),
    Stream.runDrain,
    Effect.ignore,
  );
});

/**
 * For the web client's connection runtime: follows every saved server reached with a bearer token
 * while the runtime lives.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* EnvironmentRegistry;
    const following = yield* FiberMap.make<string>();
    yield* SubscriptionRef.changes(registry.entries).pipe(
      Stream.runForEach((entries) =>
        Effect.gen(function* () {
          for (const [environmentId, entry] of entries) {
            if (bearerOf(entry) === null) continue;
            yield* FiberMap.run(following, environmentId, follow(environmentId), {
              onlyIfMissing: true,
            });
          }
        }),
      ),
      Effect.forkScoped,
    );
  }),
);
