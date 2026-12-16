import {
  J5_IDENTITY_SUSPENSION_PATH,
  J5_SESSION_RENEW_PATH,
  SessionRenewal,
  SuspensionAnswerJson,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { BearerConnectionCredential, type ConnectionCatalogEntry } from "../connection/catalog.ts";
import { ConnectionCredentialStore } from "../connection/credentialStore.ts";
import type { BearerConnectionTarget, PreparedHttpAuthorization } from "../connection/model.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { credentialConnectionId, routeHttpBaseUrl, usableRoutes } from "../connection/routes.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { environmentEndpointUrl } from "../environment/endpoint.ts";
import { executeJ5Request } from "./http.ts";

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
 * One direct route's answer, with the credential stored for it, a bearer token or a key-bound
 * (DPoP) one as a paired phone holds; `null` when it can't answer. The credential leaves only
 * once the address answers as this environment, as a connection checks first: a saved LAN address
 * can belong to another machine on another network.
 */
const suspensionAt = Effect.fn("j5.sessionRenewal.suspensionAt")(function* (input: {
  readonly target: BearerConnectionTarget;
  readonly connectionId: string;
  readonly httpBaseUrl: string;
}) {
  const descriptor = yield* fetchRemoteEnvironmentDescriptor({
    httpBaseUrl: input.httpBaseUrl,
    timeoutMs: DESCRIPTOR_TIMEOUT_MS,
  });
  if (descriptor.environmentId !== input.target.environmentId) return null;
  const credentials = yield* ConnectionCredentialStore;
  const stored = Option.getOrNull(yield* credentials.get(input.connectionId));
  const httpAuthorization: PreparedHttpAuthorization | null =
    stored?._tag === "BearerConnectionCredential"
      ? { _tag: "Bearer", token: stored.token }
      : stored?._tag === "DpopConnectionCredential"
        ? {
            _tag: "Dpop",
            accessToken: stored.accessToken,
            expiresAtEpochMs: stored.expiresAtEpochMs,
            directConnection: { connectionId: input.connectionId, httpBaseUrl: input.httpBaseUrl },
          }
        : null;
  if (httpAuthorization === null) return null;
  // The connection's own HTTP path signs a DPoP request and renews its token as the socket does.
  const response = yield* executeJ5Request(
    {
      environmentId: input.target.environmentId,
      label: input.target.label,
      httpBaseUrl: input.httpBaseUrl,
      socketUrl: input.httpBaseUrl,
      httpAuthorization,
      target: input.target,
      descriptor,
    },
    HttpClientRequest.get(J5_IDENTITY_SUSPENSION_PATH),
    DESCRIPTOR_TIMEOUT_MS,
  ).pipe(
    // A session leaving ended can't renew, so its stored token is shown as it is (AC72).
    Effect.catch((error) =>
      stored?._tag === "DpopConnectionCredential"
        ? HttpClient.HttpClient.pipe(
            Effect.flatMap((client) =>
              client.execute(
                HttpClientRequest.get(
                  environmentEndpointUrl(input.httpBaseUrl, J5_IDENTITY_SUSPENSION_PATH),
                ).pipe(HttpClientRequest.setHeader("authorization", `DPoP ${stored.accessToken}`)),
              ),
            ),
            Effect.filterOrFail(
              (response) => response.status === 200,
              () => error,
            ),
          )
        : Effect.fail(error),
    ),
  );
  const answer = yield* decodeSuspension(response);
  return { suspended: answer.suspended, left: answer.left ?? null, httpBaseUrl: input.httpBaseUrl };
});

/**
 * Whether a saved server refuses its stored token as a suspended person's (J5 Connect AC31) or as
 * one leaving signed out (AC72), asked with that token: a refused connection has no prepared one.
 * The first usable bearer route to answer decides; `null` for neither, or no route to ask.
 */
export const readSavedSuspension = Effect.fn("j5.sessionRenewal.readSavedSuspension")(function* (
  entry: ConnectionCatalogEntry,
) {
  let asked = false;
  for (const route of usableRoutes(entry)) {
    const bearer = bearerOf(route);
    if (bearer === null || bearer.httpBaseUrl === null) continue;
    if (route.target._tag !== "BearerConnectionTarget") continue;
    if (route.target.environmentId !== entry.target.environmentId) continue;
    asked = true;
    const answer = yield* suspensionAt({
      target: route.target,
      connectionId: bearer.connectionId,
      httpBaseUrl: bearer.httpBaseUrl,
    }).pipe(
      Effect.timeout(SUSPENSION_TIMEOUT),
      Effect.orElseSucceed(() => null),
    );
    if (answer === null) continue;
    if (answer.suspended !== null) {
      return { kind: "suspended" as const, ...answer.suspended, httpBaseUrl: answer.httpBaseUrl };
    }
    return answer.left === null
      ? null
      : { kind: "left" as const, ...answer.left, httpBaseUrl: answer.httpBaseUrl };
  }
  // No answer is not "not suspended": the caller may ask again later.
  if (asked) return yield* new SuspensionUnanswered();
  return null;
});

/** No saved route of the server answered whether the person is suspended. */
export class SuspensionUnanswered extends Schema.TaggedError<SuspensionUnanswered>()(
  "SuspensionUnanswered",
  {},
) {}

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
