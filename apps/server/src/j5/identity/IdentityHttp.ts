import { AuthAccessWriteScope } from "@t3tools/contracts";
import {
  INVITATION_ADDRESS_REFUSAL,
  INVITATION_ENDED_REFUSAL,
  INVITATION_USED_REFUSAL,
  type InvitationOutcome,
  J5_IDENTITY_CALLBACK_PATH,
  J5_IDENTITY_INVITATION_SIGN_IN_PATH,
  J5_INVITATION_ACCOUNT_FRAGMENT,
  J5_INVITATION_OUTCOME_PARAM,
  J5_INVITATION_PERSON_FRAGMENT,
  LinkTokenRequest,
  J5_IDENTITY_CLI_JOIN_PATH,
  J5_IDENTITY_CLI_LEAVE_PATH,
  J5_IDENTITY_CLI_LEAVE_WARNING_PATH,
  J5_IDENTITY_CLI_RETURN_URLS_PATH,
  J5_IDENTITY_CLI_START_JOIN_PATH,
  J5_IDENTITY_DESCRIBE_PATH,
  J5_IDENTITY_SIGN_IN_PATH,
  J5_SIGN_IN_APP_PARAM,
  J5_SIGN_IN_CLIENT_PARAM,
  J5_SIGN_IN_DESKTOP_CLIENT,
  isJ5AppLinkScheme,
  J5_JOIN_OUTCOME_PARAM,
  J5_IDENTITY_SUSPENSION_PATH,
  J5_SIGN_IN_OUTCOME_PARAM,
  JoinConnectRequest,
  JoinedConnectJson,
  type JoinOutcome,
  ReturnUrlsRequest,
  StartJoinRequest,
  type SignInOutcome,
  type AddSignInOutcome,
  J5_ADD_SIGN_IN_NAME_PARAM,
  J5_ADD_SIGN_IN_PARAM,
  J5_IDENTITY_REQUEST_PATH,
  J5_SIGN_IN_TICKET_FRAGMENT,
  SignInRequestQuery,
  SignInRequestStatusJson,
  SuspensionAnswerJson,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { isServerAuthCredentialError } from "../../auth/EnvironmentAuth.ts";
import { annotateEnvironmentRequest } from "../../auth/http.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { requestUrl } from "../../requestUrl.ts";
import {
  authenticate,
  jsonError,
  readJsonBody,
  requestFailure,
  requireScope,
  respondableTags,
} from "../a2a/httpSupport.ts";
import { CLI_SESSION_SUBJECT } from "../sharing/cliPairing.ts";
import { PersonAccess } from "../sharing/PersonAccess.ts";
import { replayCallback } from "./callbackReplay.ts";
import { Identity } from "./Identity.ts";
import { SuspendedDevices } from "./SuspensionGate.ts";

const NO_STORE = { "cache-control": "no-store", "referrer-policy": "no-referrer" } as const;
const decodeJoin = Schema.decodeUnknownEffect(JoinConnectRequest);
const decodeReturnUrls = Schema.decodeUnknownEffect(ReturnUrlsRequest);
const decodeStartJoin = Schema.decodeUnknownEffect(StartJoinRequest);
const encodeJoined = Schema.encodeSync(JoinedConnectJson);
const decodeRequestQuery = Schema.decodeUnknownEffect(SignInRequestQuery);
const decodeInvitationToken = Schema.decodeUnknownEffect(LinkTokenRequest);
const encodeRequestStatus = Schema.encodeSync(SignInRequestStatusJson);
const encodeSuspension = Schema.encodeSync(SuspensionAnswerJson);

const redirect = (location: string) => HttpServerResponse.redirect(location, { headers: NO_STORE });

/** The query parameter J5 Connect's registration endpoint sends the browser back with. */
const REGISTRATION_PARAM = "j5-registration";

/** Where a join ends: the pairing page says how, to a browser that may not be paired. */
const toJoined = (outcome: JoinOutcome) =>
  redirect(`/pair?${new URLSearchParams({ [J5_JOIN_OUTCOME_PARAM]: outcome })}`);

/**
 * Back to the pairing page, which exchanges a credential as it does a link's. An outcome for a
 * sign-in an app started names the app, so the page's next try goes back to it too; a request's
 * ticket rides in the fragment, which no server or log sees.
 */
const toPairing = (
  outcome: SignInOutcome | { readonly credential: string },
  appScheme: string | null = null,
  ticket: string | null = null,
  desktop = false,
) =>
  redirect(
    typeof outcome === "string"
      ? `/pair?${new URLSearchParams({
          [J5_SIGN_IN_OUTCOME_PARAM]: outcome,
          ...(isJ5AppLinkScheme(appScheme) ? { [J5_SIGN_IN_APP_PARAM]: appScheme } : {}),
          ...(isJ5AppLinkScheme(appScheme) && desktop
            ? { [J5_SIGN_IN_CLIENT_PARAM]: J5_SIGN_IN_DESKTOP_CLIENT }
            : {}),
        })}${ticket === null ? "" : `#${new URLSearchParams({ [J5_SIGN_IN_TICKET_FRAGMENT]: ticket })}`}`
      : `/pair#token=${encodeURIComponent(outcome.credential)}`,
  );

/**
 * Where adding a sign-in to yourself comes back to: the pairing page, which sends a paired
 * browser on to People and tells the desktop app's system browser to close the tab.
 */
const toAddSignIn = (outcome: AddSignInOutcome, personName: string | null = null) =>
  redirect(
    `/pair?${new URLSearchParams({
      [J5_ADD_SIGN_IN_PARAM]: outcome,
      ...(personName === null ? {} : { [J5_ADD_SIGN_IN_NAME_PARAM]: personName }),
    })}`,
  );

/**
 * Where a sign-in through an invitation that made no new person comes back to: the pairing page,
 * told how in the query. The fragment, which no log holds, carries the account's email for `used`,
 * or the credential and the person's name for `here`.
 */
const toInvitation = (
  outcome: InvitationOutcome,
  fragment: Readonly<Record<string, string | null>> = {},
) => {
  const kept = Object.entries(fragment).filter(
    (entry): entry is [string, string] => entry[1] !== null,
  );
  return redirect(
    `/pair?${new URLSearchParams({ [J5_INVITATION_OUTCOME_PARAM]: outcome })}${
      kept.length === 0 ? "" : `#${new URLSearchParams(kept)}`
    }`,
  );
};

const toOutcome = (outcome: Effect.Success<ReturnType<Identity["Service"]["completeSignIn"]>>) => {
  switch (outcome.kind) {
    case "pair": {
      // The desktop app's lands on a page; a mobile app's auth session catches its link.
      const back = outcome.appPage ?? outcome.appLink;
      return back !== null ? redirect(back) : toPairing(outcome);
    }
    case "waiting":
    case "declined":
    case "ran-out":
      return toPairing(outcome.kind, outcome.appScheme, outcome.ticket, outcome.desktop);
    case "added":
      return toAddSignIn("added");
    case "taken":
      return toAddSignIn("taken", outcome.personName);
    case "add-failed":
      return toAddSignIn("failed");
    case "joined":
      return toJoined("joined");
    case "invitation-used":
      return toInvitation("used", { [J5_INVITATION_ACCOUNT_FRAGMENT]: outcome.email });
    case "invitation-ended":
      return toInvitation("ended");
    case "invitation-here":
      // Paired as themselves, then told who they are (J5 Connect AC171, AC172).
      return toInvitation("here", {
        token: outcome.credential,
        [J5_INVITATION_PERSON_FRAGMENT]: outcome.personName,
      });
  }
};

/**
 * Where a device signs in through J5 Connect, and where J5 Connect sends it back. Neither takes a
 * sign-in to J5: the state, nonce and PKCE verifier tie the two ends together, and the account J5
 * Connect vouches for decides the rest. The `j5 auth connect` commands join and leave through the
 * CLI's own short session, as `j5 pair` does.
 */
export const identityHttpRouteLayer = Layer.unwrap(
  Effect.gen(function* () {
    const wired = yield* Effect.serviceOption(Identity);
    const peopleWired = yield* Effect.serviceOption(PersonAccess);
    if (Option.isNone(wired) || Option.isNone(peopleWired)) return Layer.empty;
    const identity = wired.value;
    const people = peopleWired.value;

    const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
    // The name upstream's public descriptor already gives anyone who can reach the server.
    const serverLabel = Option.isNone(environment)
      ? Effect.succeed("")
      : environment.value.getDescriptor.pipe(Effect.map((descriptor) => descriptor.label));

    const describeRoute = HttpRouter.add(
      "GET",
      J5_IDENTITY_DESCRIBE_PATH,
      Effect.gen(function* () {
        const label = yield* serverLabel;
        const url = requestUrl(yield* HttpServerRequest.HttpServerRequest);
        if (Option.isNone(url))
          return HttpServerResponse.jsonUnsafe({ signIn: null, serverLabel: label });
        return yield* identity.describe(url.value.origin).pipe(
          Effect.map((description) =>
            HttpServerResponse.jsonUnsafe({ ...description, serverLabel: label }),
          ),
          Effect.catch((cause) =>
            Effect.logError("J5 identity describe failed", { cause }).pipe(
              Effect.as(HttpServerResponse.jsonUnsafe({ signIn: null, serverLabel: label })),
            ),
          ),
        );
      }),
    );

    // A page told to wait reads its request with the ticket it was given, and holds the read
    // open until an Owner decides; the ticket is all it has, as the device isn't paired yet.
    const requestRoute = HttpRouter.add(
      "POST",
      J5_IDENTITY_REQUEST_PATH,
      Effect.gen(function* () {
        const body = yield* readJsonBody;
        if (Result.isFailure(body)) return requestFailure("The request body must be JSON.");
        const decoded = yield* Effect.result(decodeRequestQuery(body.success));
        if (Result.isFailure(decoded)) return requestFailure("A request ticket is needed.");
        return yield* identity.requestStatus(decoded.success).pipe(
          Effect.map((status) =>
            HttpServerResponse.jsonUnsafe(encodeRequestStatus(status), { headers: NO_STORE }),
          ),
          Effect.catch((cause) =>
            Effect.logError("J5 sign-in request read failed", { cause }).pipe(
              Effect.as(jsonError(500, "request_failed", "Reading the request failed.")),
            ),
          ),
        );
      }),
    );

    const signInRoute = HttpRouter.add(
      "GET",
      J5_IDENTITY_SIGN_IN_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = requestUrl(request);
        if (Option.isNone(url)) return toPairing("failed");
        // `app` is the desktop or mobile app's link scheme, when it opened this in a browser.
        const appScheme = url.value.searchParams.get(J5_SIGN_IN_APP_PARAM);
        const desktop =
          url.value.searchParams.get(J5_SIGN_IN_CLIENT_PARAM) === J5_SIGN_IN_DESKTOP_CLIENT;
        return yield* identity.startSignIn({ origin: url.value.origin, appScheme, desktop }).pipe(
          Effect.map((location) => HttpServerResponse.redirect(location, { headers: NO_STORE })),
          Effect.catch((cause) =>
            Effect.logWarning("J5 sign-in could not start", { cause }).pipe(
              Effect.as(toPairing("failed", appScheme, null, desktop)),
            ),
          ),
        );
      }),
    );

    // A proxy may load the callback before the browser does: a repeat gets the same answer.
    const completeJoin = replayCallback(
      (input: {
        readonly registrationId: string;
        readonly state: string;
        readonly origin: string;
      }) => `${input.origin} ${input.registrationId}`,
      (input) =>
        identity
          .completeJoin(input)
          .pipe(
            Effect.map((step) =>
              step.kind === "sign-in"
                ? HttpServerResponse.redirect(step.url, { headers: NO_STORE })
                : toJoined(step.kind),
            ),
          ),
    );
    const completeSignIn = replayCallback(
      (input: { readonly state: string; readonly code: string; readonly origin: string }) =>
        `${input.origin} ${input.code}`,
      (input) => identity.completeSignIn(input).pipe(Effect.map(toOutcome)),
    );

    const callbackRoute = HttpRouter.add(
      "GET",
      J5_IDENTITY_CALLBACK_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = requestUrl(request);
        const state = Option.isSome(url) ? url.value.searchParams.get("state") : null;
        const code = Option.isSome(url) ? url.value.searchParams.get("code") : null;
        const registrationId = Option.isSome(url)
          ? url.value.searchParams.get(REGISTRATION_PARAM)
          : null;
        if (Option.isSome(url) && state !== null && registrationId !== null) {
          // Back from registering at J5 Connect: on to sign the owner in with the new client.
          return yield* completeJoin({ registrationId, state, origin: url.value.origin }).pipe(
            Effect.catch((cause) =>
              Effect.logWarning("J5 Connect join could not finish", { cause }).pipe(
                Effect.as(toJoined("failed")),
              ),
            ),
          );
        }
        // A failure goes back to what the sign-in was for: adding a sign-in, or an app's retry.
        const started = state === null ? null : yield* identity.signInStarted(state);
        const back = (outcome: "failed" | "unnamed") =>
          started?.purpose === "attach"
            ? toAddSignIn(outcome)
            : started?.purpose === "join"
              ? toJoined(outcome)
              : started?.invitation === true
                ? toInvitation(outcome)
                : toPairing(outcome, started?.appScheme ?? null, null, started?.desktop === true);
        const failed = back("failed");
        if (Option.isNone(url) || state === null || code === null) {
          // J5 Connect sends `error` back when the person cancelled or was refused there.
          const error = Option.isSome(url) ? url.value.searchParams.get("error") : null;
          if (Option.isSome(url) && state !== null && error !== null) {
            yield* identity.signInReturnedError({ state, origin: url.value.origin, error });
          }
          return failed;
        }
        return yield* completeSignIn({ state, code, origin: url.value.origin }).pipe(
          // The account gave nothing to name its person by (People and access AC81).
          Effect.catchTags({ AccountUnnamedError: () => Effect.succeed(back("unnamed")) }),
          Effect.catch((cause) =>
            Effect.logWarning("J5 sign-in could not finish", { cause }).pipe(Effect.as(failed)),
          ),
        );
      }),
    );

    // An invitation's page starts its sign-in with the token in the body, never in an address a
    // server logs; the invitation is all it trusts, as with a link (J5 Connect AC21, AC22).
    const invitationSignInRoute = HttpRouter.add(
      "POST",
      J5_IDENTITY_INVITATION_SIGN_IN_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = requestUrl(request);
        const body = yield* readJsonBody;
        if (Option.isNone(url) || Result.isFailure(body)) {
          return requestFailure("An invitation is needed.");
        }
        const decoded = yield* Effect.result(decodeInvitationToken(body.success));
        if (Result.isFailure(decoded)) return requestFailure("An invitation is needed.");
        return yield* identity
          .startInvitationSignIn({ token: decoded.success.token, origin: url.value.origin })
          .pipe(
            Effect.map((authorizationUrl) =>
              HttpServerResponse.jsonUnsafe({ authorizationUrl }, { headers: NO_STORE }),
            ),
            Effect.catchTags({
              InvitationUsedError: (error) =>
                Effect.succeed(jsonError(410, INVITATION_USED_REFUSAL, error.message)),
              InvitationEndedError: (error) =>
                Effect.succeed(jsonError(404, INVITATION_ENDED_REFUSAL, error.message)),
              // The invitation was copied at an address the J5 Connect doesn't send back to.
              AddressNotRegisteredError: (error) =>
                Effect.succeed(jsonError(409, INVITATION_ADDRESS_REFUSAL, error.message)),
            }),
            Effect.catch((cause) =>
              Effect.logWarning("J5 invitation sign-in could not start", { cause }).pipe(
                Effect.as(jsonError(500, "sign_in_failed", "Signing in could not start.")),
              ),
            ),
          );
      }),
    );

    /** Only the `j5` CLI's own session, which holds Manage access, joins or leaves here. */
    const cliSession = Effect.gen(function* () {
      const session = yield* authenticate;
      yield* requireScope(session, AuthAccessWriteScope);
      return session.subject === CLI_SESSION_SUBJECT;
    });

    const cliRefusal = (error: { readonly _tag: string; readonly message: string }) =>
      Effect.succeed(jsonError(400, error._tag, error.message));

    const cliJoinRoute = HttpRouter.add(
      "POST",
      J5_IDENTITY_CLI_JOIN_PATH,
      Effect.gen(function* () {
        yield* annotateEnvironmentRequest("j5.identity.cliJoin");
        if (!(yield* cliSession)) {
          return jsonError(403, "cli_session_required", "Only the j5 CLI joins here.");
        }
        const body = yield* readJsonBody;
        if (Result.isFailure(body)) return requestFailure("The request body must be JSON.");
        const decoded = yield* Effect.result(decodeJoin(body.success));
        if (Result.isFailure(decoded)) return requestFailure("The join flags are malformed.");
        return yield* identity
          .join({
            issuer: decoded.success.issuer,
            clientId: decoded.success.clientId,
            clientSecret: decoded.success.clientSecret,
            addresses: decoded.success.addresses ?? [],
          })
          .pipe(
            Effect.map((joined) => HttpServerResponse.jsonUnsafe(encodeJoined(joined))),
            Effect.catchTags({
              J5ConnectPolicyRefusedError: cliRefusal,
              OidcError: cliRefusal,
              ClientSecretRefusedError: cliRefusal,
              ReturnUrlsNotRegisteredError: cliRefusal,
              SignInSessionsLiveError: cliRefusal,
            }),
          );
      }).pipe(
        Effect.catchTags(respondableTags),
        Effect.catch((cause) =>
          Effect.logError("J5 Connect join failed", { cause }).pipe(
            Effect.as(jsonError(500, "join_failed", "Joining J5 Connect failed.")),
          ),
        ),
      ),
    );

    const cliStartJoinRoute = HttpRouter.add(
      "POST",
      J5_IDENTITY_CLI_START_JOIN_PATH,
      Effect.gen(function* () {
        yield* annotateEnvironmentRequest("j5.identity.cliStartJoin");
        if (!(yield* cliSession)) {
          return jsonError(403, "cli_session_required", "Only the j5 CLI joins here.");
        }
        const body = yield* readJsonBody;
        if (Result.isFailure(body)) return requestFailure("The request body must be JSON.");
        const decoded = yield* Effect.result(decodeStartJoin(body.success));
        if (Result.isFailure(decoded)) return requestFailure("The join flags are malformed.");
        // The server's own machine is its first owner's, so their account becomes the sign-in.
        const firstOwner = yield* people.firstOwner;
        return yield* identity
          .startJoin({
            issuer: decoded.success.issuer,
            returnAddress: decoded.success.returnAddress,
            addresses: decoded.success.addresses ?? [],
            personId: firstOwner.personId,
            sessionId: null,
          })
          .pipe(
            Effect.map((authorizationUrl) => HttpServerResponse.jsonUnsafe({ authorizationUrl })),
            Effect.catchTags({
              J5ConnectPolicyRefusedError: cliRefusal,
              OidcError: cliRefusal,
              JoinNeedsAddressError: cliRefusal,
              J5ConnectUnreachableError: cliRefusal,
            }),
          );
      }).pipe(
        Effect.catchTags(respondableTags),
        Effect.catch((cause) =>
          Effect.logError("J5 Connect join failed to start", { cause }).pipe(
            Effect.as(jsonError(500, "join_failed", "Joining J5 Connect failed.")),
          ),
        ),
      ),
    );

    const cliLeaveRoute = HttpRouter.add(
      "POST",
      J5_IDENTITY_CLI_LEAVE_PATH,
      Effect.gen(function* () {
        yield* annotateEnvironmentRequest("j5.identity.cliLeave");
        if (!(yield* cliSession)) {
          return jsonError(403, "cli_session_required", "Only the j5 CLI leaves here.");
        }
        return yield* identity
          .leave(null)
          .pipe(
            Effect.as(HttpServerResponse.jsonUnsafe({})),
            Effect.catchTags({ SignInSessionsLiveError: cliRefusal }),
          );
      }).pipe(
        Effect.catchTags(respondableTags),
        Effect.catch((cause) =>
          Effect.logError("J5 Connect leave failed", { cause }).pipe(
            Effect.as(jsonError(500, "leave_failed", "Leaving J5 Connect failed.")),
          ),
        ),
      ),
    );

    const cliLeaveWarningRoute = HttpRouter.add(
      "POST",
      J5_IDENTITY_CLI_LEAVE_WARNING_PATH,
      Effect.gen(function* () {
        yield* annotateEnvironmentRequest("j5.identity.cliLeaveWarning");
        if (!(yield* cliSession)) {
          return jsonError(403, "cli_session_required", "Only the j5 CLI asks here.");
        }
        return HttpServerResponse.jsonUnsafe(yield* identity.leaveWarning);
      }).pipe(
        Effect.catchTags(respondableTags),
        Effect.catch((cause) =>
          Effect.logError("J5 could not read what leaving J5 Connect ends", { cause }).pipe(
            Effect.as(jsonError(500, "internal_error", "Could not read who signs in.")),
          ),
        ),
      ),
    );

    const cliReturnUrlsRoute = HttpRouter.add(
      "POST",
      J5_IDENTITY_CLI_RETURN_URLS_PATH,
      Effect.gen(function* () {
        yield* annotateEnvironmentRequest("j5.identity.cliReturnUrls");
        if (!(yield* cliSession)) {
          return jsonError(403, "cli_session_required", "Only the j5 CLI asks here.");
        }
        const body = yield* readJsonBody;
        if (Result.isFailure(body)) return requestFailure("The request body must be JSON.");
        const decoded = yield* Effect.result(decodeReturnUrls(body.success));
        if (Result.isFailure(decoded)) return requestFailure("The addresses are malformed.");
        const returnUrls = yield* identity.returnUrls(decoded.success.addresses ?? []);
        return HttpServerResponse.jsonUnsafe({ returnUrls });
      }).pipe(Effect.catchTags(respondableTags)),
    );

    const suspendedDevices = yield* Effect.serviceOption(SuspendedDevices);
    const suspensionRoute = HttpRouter.add(
      "GET",
      J5_IDENTITY_SUSPENSION_PATH,
      Effect.gen(function* () {
        if (Option.isNone(suspendedDevices)) {
          return HttpServerResponse.jsonUnsafe({ suspended: null }, { headers: NO_STORE });
        }
        const request = yield* HttpServerRequest.HttpServerRequest;
        // The name upstream's public descriptor already gives anyone who can reach the server.
        const serverLabel = Option.isNone(environment)
          ? Effect.succeed("")
          : environment.value.getDescriptor.pipe(Effect.map((descriptor) => descriptor.label));
        const authenticated = yield* Effect.result(suspendedDevices.value.authenticate(request));
        if (authenticated._tag === "Failure") {
          const revoked = isServerAuthCredentialError(authenticated.failure)
            ? yield* suspendedDevices.value.revokedSession(request)
            : null;
          const left = revoked === null ? null : yield* identity.leftOf(revoked);
          if (left === null) return yield* authenticated.failure;
          return HttpServerResponse.jsonUnsafe(
            encodeSuspension({ suspended: null, left: { ...left, server: yield* serverLabel } }),
            { headers: NO_STORE },
          );
        }
        const session = authenticated.success;
        const suspension = session === null ? null : yield* identity.suspensionOf(session);
        const suspended =
          suspension === null ? null : { ...suspension, server: yield* serverLabel };
        return HttpServerResponse.jsonUnsafe(encodeSuspension({ suspended, left: null }), {
          headers: NO_STORE,
        });
      }).pipe(
        Effect.catch((cause) =>
          isServerAuthCredentialError(cause)
            ? Effect.succeed(jsonError(401, "auth_invalid", "This device is not paired here."))
            : Effect.logError("J5 could not tell a device whether it is suspended", {
                cause,
              }).pipe(
                Effect.as(jsonError(500, "internal_error", "Could not read this device's access.")),
              ),
        ),
      ),
    );

    return Layer.mergeAll(
      describeRoute,
      requestRoute,
      signInRoute,
      callbackRoute,
      invitationSignInRoute,
      cliJoinRoute,
      cliStartJoinRoute,
      cliLeaveRoute,
      cliLeaveWarningRoute,
      cliReturnUrlsRoute,
      suspensionRoute,
    );
  }),
);
