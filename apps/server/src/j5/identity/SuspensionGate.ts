import type { AuthSessionId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as SqlClient from "effect/sql/SqlClient";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import { PersonAccess, type SessionIdentity } from "../sharing/PersonAccess.ts";
import { SUSPENDED_DIAGNOSTIC, mcpClientSuspended, sessionSuspension } from "./suspension.ts";

/**
 * A suspended person has no access (J5 Connect AC31): every route and socket refuses their
 * devices and the MCP clients they approved, and their open sockets close. Nothing is revoked, so
 * the suspension lifting gives everything back. Composed under the access gate (`AccessGate`).
 */

const refusedAsSuspended = () =>
  new EnvironmentAuth.ServerAuthInvalidCredentialError({ diagnostic: SUSPENDED_DIAGNOSTIC });

const unreadable = (cause: unknown) =>
  new EnvironmentAuth.ServerAuthSessionCredentialValidationError({ cause });

/**
 * Authenticates a device only to tell it why it is refused: the session when its person is
 * suspended, and `null` when not, so it never stands in for upstream's sign-in.
 */
export class SuspendedDevices extends Context.Service<
  SuspendedDevices,
  {
    readonly authenticate: (
      request: HttpServerRequest.HttpServerRequest,
    ) => Effect.Effect<
      SessionIdentity | null,
      EnvironmentAuth.ServerAuthCredentialError | EnvironmentAuth.ServerAuthInternalError
    >;
    /**
     * The session a request's token names, when that token is genuine but its session was
     * revoked or has expired, so a device that leaving signed out can be told so (J5 Connect
     * AC72). Only sessions leaving ended have anything to tell.
     */
    readonly revokedSession: (
      request: HttpServerRequest.HttpServerRequest,
    ) => Effect.Effect<AuthSessionId | null>;
  }
>()("t3/j5/identity/SuspensionGate/SuspendedDevices") {}

const authLayer = Layer.effect(
  EnvironmentAuth.EnvironmentAuth,
  Effect.gen(function* () {
    const inner = yield* EnvironmentAuth.EnvironmentAuth;
    const sql = yield* SqlClient.SqlClient;
    const sessions = yield* Effect.serviceOption(SessionStore.SessionStore);

    const refuseSuspended = <S extends SessionIdentity>(session: S) =>
      sessionSuspension(sql, session).pipe(
        Effect.mapError(unreadable),
        Effect.filterOrFail((suspension) => suspension === null, refusedAsSuspended),
        Effect.as(session),
      );

    /**
     * Whether the session a request carries is suspended, read without upstream's proof check,
     * which would spend a proof upstream's session state has already checked.
     */
    const requestSuspended = Effect.fn("j5.identity.suspensionGate.requestSuspended")(function* (
      request: HttpServerRequest.HttpServerRequest,
    ) {
      if (Option.isNone(sessions)) return false;
      const credential = EnvironmentAuth.selectRequestCredential(
        request,
        sessions.value.cookieName,
        sessions.value.legacyCookieName,
      );
      if (credential === undefined) return false;
      // Upstream just accepted this credential, so a failed second read is a fault, and the device
      // is told it is signed out rather than let in.
      const session = yield* Effect.option(sessions.value.verify(credential.token));
      if (Option.isNone(session)) return true;
      const suspension = yield* sessionSuspension(sql, session.value).pipe(
        Effect.mapError(unreadable),
      );
      return suspension !== null;
    });

    return EnvironmentAuth.EnvironmentAuth.of({
      ...inner,
      authenticateHttpRequest: Effect.fn("EnvironmentAuth.EnvironmentAuth.authenticateHttpRequest")(
        function (request) {
          return inner.authenticateHttpRequest(request).pipe(Effect.flatMap(refuseSuspended));
        },
      ),
      authenticateWebSocketUpgrade: Effect.fn(
        "EnvironmentAuth.EnvironmentAuth.authenticateWebSocketUpgrade",
      )(function (request, use) {
        return inner
          .authenticateWebSocketUpgrade(request, use)
          .pipe(Effect.flatMap(refuseSuspended));
      }),
      // A suspended device is told it is signed out, so the client shows its pairing page, where
      // J5 says why (`J5_IDENTITY_SUSPENSION_PATH`).
      getSessionState: Effect.fn("EnvironmentAuth.EnvironmentAuth.getSessionState")(
        function* (request) {
          const state = yield* inner.getSessionState(request);
          if (!state.authenticated || !(yield* requestSuspended(request))) return state;
          return { authenticated: false, auth: state.auth };
        },
      ),
      // Refused, not revoked: the approval comes back with the suspension's lift.
      authenticateMcpClient: Effect.fn("EnvironmentAuth.EnvironmentAuth.authenticateMcpClient")(
        function* (request) {
          const client = yield* inner.authenticateMcpClient(request);
          const suspended = yield* mcpClientSuspended(sql, client.sessionId).pipe(
            Effect.mapError(unreadable),
          );
          if (suspended) return yield* refusedAsSuspended();
          return client;
        },
      ),
    });
  }),
);

/**
 * Closes a socket once its session's person is suspended, and an MCP client's open stream once
 * its approver is, beside upstream's own reasons.
 */
const sessionStoreLayer = Layer.effect(
  SessionStore.SessionStore,
  Effect.gen(function* () {
    const inner = yield* SessionStore.SessionStore;
    const sql = yield* SqlClient.SqlClient;
    const people = yield* PersonAccess;

    const suspendedLater = Effect.fn("j5.identity.suspensionGate.suspendedLater")(function* (
      sessionId: AuthSessionId,
    ) {
      // Subscribed before the first read, so a suspension between the two is not missed.
      const changes = yield* people.subscribeChanges;
      const [row] = yield* sql<{ readonly subject: string }>`
          SELECT subject FROM auth_sessions WHERE session_id = ${sessionId}
        `;
      if (row === undefined) return yield* Effect.never;
      const session = { sessionId, subject: row.subject };
      // An MCP client's event stream and webhooks outlive the request that opened them.
      while (
        (yield* sessionSuspension(sql, session)) === null &&
        !(yield* mcpClientSuspended(sql, sessionId))
      ) {
        yield* PubSub.take(changes);
      }
    }, Effect.scoped);

    // A failed read closes the socket, as upstream's own does: the client connects again, and
    // its upgrade is checked afresh.
    const closedOnFailure = (sessionId: AuthSessionId) =>
      suspendedLater(sessionId).pipe(
        Effect.mapError(
          (cause) => new SessionStore.SessionCredentialVerificationError({ sessionId, cause }),
        ),
      );

    return SessionStore.SessionStore.of({
      ...inner,
      streamChanges: inner.streamChanges,
      awaitInvalidation: Effect.fn("SessionStore.SessionStore.awaitInvalidation")(
        function (sessionId, proofKeyThumbprint) {
          return Effect.raceFirst(
            inner.awaitInvalidation(sessionId, proofKeyThumbprint),
            closedOnFailure(sessionId),
          );
        },
      ),
    });
  }),
);

const suspendedDevicesLayer = Layer.effect(
  SuspendedDevices,
  Effect.gen(function* () {
    const inner = yield* EnvironmentAuth.EnvironmentAuth;
    const sql = yield* SqlClient.SqlClient;
    const sessions = yield* Effect.serviceOption(SessionStore.SessionStore);
    return SuspendedDevices.of({
      revokedSession: Effect.fn("j5.identity.suspendedDevices.revokedSession")(function* (request) {
        if (Option.isNone(sessions)) return null;
        const credential = EnvironmentAuth.selectRequestCredential(
          request,
          sessions.value.cookieName,
          sessions.value.legacyCookieName,
        );
        if (credential === undefined) return null;
        const verified = yield* Effect.result(sessions.value.verify(credential.token));
        if (verified._tag === "Success") return null;
        // Expiry is checked before revocation, and a phone's token often expires while it's away.
        const { failure } = verified;
        return failure._tag === "SessionTokenRevokedError" ||
          failure._tag === "SessionTokenExpiredError"
          ? failure.sessionId
          : null;
      }),
      authenticate: Effect.fn("j5.identity.suspendedDevices.authenticate")(function* (request) {
        const session = yield* inner.authenticateHttpRequest(request);
        const suspension = yield* sessionSuspension(sql, session).pipe(Effect.mapError(unreadable));
        return suspension === null
          ? null
          : { sessionId: session.sessionId, subject: session.subject };
      }),
    });
  }),
);

/**
 * Upstream's auth and session store with suspension refused, and the one way a suspended device
 * learns why. Built over upstream's own, under the access gate.
 */
export const layerSuspensionGate = Layer.mergeAll(
  authLayer,
  sessionStoreLayer,
  suspendedDevicesLayer,
);
