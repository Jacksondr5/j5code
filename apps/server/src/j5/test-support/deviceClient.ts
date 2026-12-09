import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeWS from "@effect/platform-node/NodeWS";
import {
  AuthAccessTokenResult,
  AuthAccessTokenType,
  AuthBrowserSessionResult,
  AuthEnvironmentBootstrapTokenType,
  AuthPairingCredentialResult,
  AuthSessionState,
  AuthTokenExchangeGrantType,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
  WsRpcGroup,
} from "@t3tools/contracts";
import {
  type AddSignInOutcome,
  IdentityDescription,
  J5_ADD_SIGN_IN_NAME_PARAM,
  J5_IDENTITY_DESCRIBE_PATH,
  J5_ADD_SIGN_IN_PARAM,
  J5_IDENTITY_INVITATION_SIGN_IN_PATH,
  J5_INVITATION_ACCOUNT_FRAGMENT,
  J5_INVITATION_OUTCOME_PARAM,
  J5_INVITATION_PERSON_FRAGMENT,
  J5_LINK_DESCRIBE_PATH,
  type InvitationOutcome,
  J5_IDENTITY_REQUEST_PATH,
  J5_IDENTITY_SIGN_IN_PATH,
  J5_IDENTITY_SUSPENSION_PATH,
  J5_JOIN_OUTCOME_PARAM,
  J5_OPEN_APP_PAIRING_URL_FRAGMENT,
  J5_OPEN_APP_PARAM,
  J5_SIGN_IN_APP_PARAM,
  J5_SIGN_IN_CLIENT_PARAM,
  J5_SIGN_IN_DESKTOP_CLIENT,
  LinkDescription,
  J5_SIGN_IN_OUTCOME_PARAM,
  J5_SIGN_IN_TICKET_FRAGMENT,
  type JoinOutcome,
  type SignInOutcome,
  SignInRequestStatusJson,
  SuspensionAnswerJson,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  Cookies,
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";

import * as FakeConnect from "../identity/test-support/fakeConnect.ts";
import type { TestServer } from "./serverHarness.ts";

/**
 * A device reaching a test server the way the web app and the desktop app do: plain HTTP with no
 * redirects followed, so each hop is seen, then the WebSocket with what pairing gave it. A
 * browser holds a session cookie; an app holds a bearer token.
 */

/** Where a sign-in, a join or adding a sign-in sends the browser back to, read from the hop. */
export type Landing =
  | { readonly kind: "credential"; readonly credential: string }
  | { readonly kind: "sign-in"; readonly outcome: SignInOutcome; readonly ticket: string | null }
  | { readonly kind: "join"; readonly outcome: JoinOutcome }
  | {
      readonly kind: "add-sign-in";
      readonly outcome: AddSignInOutcome;
      /** Whose sign-in the account already is, when it is taken. */
      readonly name?: string;
    }
  /**
   * A sign-in through an invitation that didn't end as a new person: `here` carries the
   * credential the device pairs with and who it is; `used` the account's email.
   */
  | {
      readonly kind: "invitation";
      readonly outcome: InvitationOutcome;
      readonly credential: string | null;
      readonly person: string | null;
      readonly email: string | null;
    }
  /** The page a desktop app's sign-in lands on: it opens the app, and shows the pairing link. */
  | { readonly kind: "open-app"; readonly scheme: string; readonly pairingUrl: string | null }
  | { readonly kind: "elsewhere"; readonly location: string };

/** Where `location` lands a browser that is at `origin`; only this server's pairing page counts. */
const readLanding = (origin: string, location: string): Landing => {
  const url = new URL(location, origin);
  if (url.origin !== origin || url.pathname !== "/pair") return { kind: "elsewhere", location };
  const fragment = new URLSearchParams(url.hash.slice(1));
  const openApp = url.searchParams.get(J5_OPEN_APP_PARAM);
  if (openApp !== null) {
    return {
      kind: "open-app",
      scheme: openApp,
      pairingUrl: fragment.get(J5_OPEN_APP_PAIRING_URL_FRAGMENT),
    };
  }
  const invitation = url.searchParams.get(J5_INVITATION_OUTCOME_PARAM);
  if (invitation !== null) {
    return {
      kind: "invitation",
      outcome: invitation as InvitationOutcome,
      credential: fragment.get("token"),
      person: fragment.get(J5_INVITATION_PERSON_FRAGMENT),
      email: fragment.get(J5_INVITATION_ACCOUNT_FRAGMENT),
    };
  }
  const token = fragment.get("token");
  if (token !== null) return { kind: "credential", credential: token };
  const signIn = url.searchParams.get(J5_SIGN_IN_OUTCOME_PARAM);
  if (signIn !== null) {
    return {
      kind: "sign-in",
      outcome: signIn as SignInOutcome,
      ticket: fragment.get(J5_SIGN_IN_TICKET_FRAGMENT),
    };
  }
  const join = url.searchParams.get(J5_JOIN_OUTCOME_PARAM);
  if (join !== null) return { kind: "join", outcome: join as JoinOutcome };
  const added = url.searchParams.get(J5_ADD_SIGN_IN_PARAM);
  if (added !== null) {
    const name = url.searchParams.get(J5_ADD_SIGN_IN_NAME_PARAM);
    return {
      kind: "add-sign-in",
      outcome: added as AddSignInOutcome,
      ...(name === null ? {} : { name }),
    };
  }
  return { kind: "elsewhere", location };
};

/** The fake takes any URL with the right parameters, so the browser checks it is at J5 Connect. */
const atConnect = (url: string) =>
  new URL(url).origin === FakeConnect.ISSUER
    ? Effect.void
    : Effect.die(new Error(`sent to ${url}, not to J5 Connect`));

/** Sends one request as a browser would, but stops at a redirect so the test sees each hop. */
const send = Effect.fn("test.device.send")(
  function* (request: HttpClientRequest.HttpClientRequest) {
    const client = yield* HttpClient.HttpClient;
    return yield* client.execute(request);
  },
  Effect.provide(FetchHttpClient.layer),
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  Effect.orDie,
);

/** Reads an answer that must be a success, failing the test with what the server said if not. */
const expectOk = <S extends Schema.Top>(schema: S) =>
  Effect.fn("test.device.expectOk")(function* (response: HttpClientResponse.HttpClientResponse) {
    if (response.status !== 200) {
      const body = yield* response.text.pipe(Effect.orDie);
      return yield* Effect.die(new Error(`refused with ${String(response.status)}: ${body}`));
    }
    return yield* response.json.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      Effect.orDie,
    );
  });

/** The `Location` a hop sends the browser to; a hop that sends it nowhere fails the test. */
const locationOf = (response: HttpClientResponse.HttpClientResponse) => {
  const location = response.headers.location;
  if (response.status < 300 || response.status >= 400 || location === undefined) {
    return Effect.die(new Error(`expected a redirect, got ${String(response.status)}`));
  }
  return Effect.succeed(location);
};

const AuthBrowserSessionJson = Schema.toCodecJson(AuthBrowserSessionResult);
const AuthAccessTokenJson = Schema.toCodecJson(AuthAccessTokenResult);
const AuthSessionStateJson = Schema.toCodecJson(AuthSessionState);
const AuthPairingCredentialJson = Schema.toCodecJson(AuthPairingCredentialResult);
const WebSocketTicketJson = Schema.Struct({ ticket: Schema.String });
const decodeDescription = Schema.decodeUnknownEffect(Schema.toCodecJson(LinkDescription));
/** A refused link: why, and who the browser is when it is paired (J5 Connect AC58). */
const decodeRefusal = Schema.decodeUnknownEffect(
  Schema.Struct({
    error: Schema.String,
    paired: Schema.optionalKey(Schema.Struct({ name: Schema.NullOr(Schema.String) })),
  }),
);

const makeRpcClient = RpcClient.make(WsRpcGroup);
export type DeviceRpc = Effect.Success<typeof makeRpcClient>;

/**
 * A new device, paired with nothing yet. `as` is how it holds a session once it pairs, and
 * `origin` the address it reaches the server at.
 */
export const makeDevice = (
  server: TestServer,
  as: "browser" | "app" = "browser",
  origin = server.origin,
) => {
  /** A browser holds every cookie this server sets it, as a browser does; an app, its token. */
  let cookies = Cookies.empty;
  let token: string | null = null;
  const headers = (): Record<string, string> =>
    token !== null
      ? { authorization: `Bearer ${token}` }
      : Cookies.isEmpty(cookies)
        ? {}
        : { cookie: Cookies.toCookieHeader(cookies) };
  /** Sends a request to the server carrying what the device holds. */
  const fromDevice = (request: HttpClientRequest.HttpClientRequest) =>
    send(HttpClientRequest.setHeaders(request, headers())).pipe(
      Effect.tap((response) =>
        Effect.sync(() => {
          if (as === "browser") cookies = Cookies.merge(cookies, response.cookies);
        }),
      ),
    );
  const socketUrl = new URL(`${origin.replace(/^http/, "ws")}/ws`);
  socketUrl.searchParams.set(
    ORCHESTRATION_PROTOCOL_QUERY_PARAM,
    String(ORCHESTRATION_PROTOCOL_VERSION),
  );

  /**
   * Where and how the socket opens: a browser sends its cookie; an app first asks for a ticket
   * with its token, as a remote bearer client does (`client-runtime/authorization/remote.ts`).
   * `refused` is the status a ticket was refused with.
   */
  const socketTarget = Effect.gen(function* () {
    if (token === null) {
      return { url: socketUrl.toString(), headers: headers() } as const;
    }
    const response = yield* fromDevice(
      HttpClientRequest.post(`${origin}/api/auth/websocket-ticket/rpc`),
    );
    if (response.status !== 200) return { refused: response.status } as const;
    const { ticket } = yield* expectOk(WebSocketTicketJson)(response);
    const url = new URL(socketUrl);
    url.searchParams.set("wsTicket", ticket);
    return { url: url.toString(), headers: {} } as const;
  });

  /** Follows one hop, carrying what the device holds, and reads where it sends the browser. */
  const hop = (url: string) =>
    fromDevice(HttpClientRequest.get(url)).pipe(Effect.flatMap(locationOf));

  /** Loads `url` and reads where it sends the browser, as a landing at the URL's own origin. */
  const load = Effect.fn("test.device.load")(function* (url: string) {
    return readLanding(new URL(url).origin, yield* hop(url));
  });

  /** Signs in at J5 Connect as `subject`: the server callback it sends the browser back to. */
  const callbackFrom = Effect.fn("test.device.callbackFrom")(function* (
    authorizationUrl: string,
    subject: string,
  ) {
    yield* atConnect(authorizationUrl);
    const code = server.connect.signIn(authorizationUrl, subject);
    const sent = new URL(authorizationUrl);
    const callback = new URL(sent.searchParams.get("redirect_uri")!);
    callback.searchParams.set("code", code);
    callback.searchParams.set("state", sent.searchParams.get("state")!);
    return callback.toString();
  });

  /** Back from J5 Connect to the server's callback, at the address the sign-in started on. */
  const returnFrom = Effect.fn("test.device.returnFrom")(function* (
    authorizationUrl: string,
    subject: string,
  ) {
    return yield* load(yield* callbackFrom(authorizationUrl, subject));
  });

  return {
    /**
     * Signs in with J5 Connect from the server's sign-in page as `subject`; with `app`, in the
     * system browser for the app with that link scheme, as the desktop and mobile apps do. Only
     * a desktop app that says so with `desktop` is sent back by way of a page.
     */
    signInAs: Effect.fn("test.device.signInAs")(function* (
      subject: string,
      app?: string,
      desktop = false,
    ) {
      const start = new URL(`${origin}${J5_IDENTITY_SIGN_IN_PATH}`);
      if (app !== undefined) start.searchParams.set(J5_SIGN_IN_APP_PARAM, app);
      if (desktop) start.searchParams.set(J5_SIGN_IN_CLIENT_PARAM, J5_SIGN_IN_DESKTOP_CLIENT);
      return yield* returnFrom(yield* hop(start.toString()), subject);
    }),

    /**
     * Starts a sign-in that J5 Connect sends back with OAuth `error`, `access_denied` being the
     * person cancelling there; `returns` more than once is the browser reloading that page. The
     * last landing.
     */
    cancelSignIn: Effect.fn("test.device.cancelSignIn")(function* (
      returns = 1,
      error = "access_denied",
    ) {
      const sent = new URL(yield* hop(`${origin}${J5_IDENTITY_SIGN_IN_PATH}`));
      const callback = new URL(sent.searchParams.get("redirect_uri")!);
      callback.searchParams.set("error", error);
      callback.searchParams.set("state", sent.searchParams.get("state")!);
      let landing = yield* hop(callback.toString());
      for (let more = 1; more < returns; more += 1) landing = yield* hop(callback.toString());
      return readLanding(callback.origin, landing);
    }),

    /** Where the server's sign-in page sends the browser: J5 Connect, or back to a landing here. */
    startSignIn: Effect.suspend(() => hop(`${origin}${J5_IDENTITY_SIGN_IN_PATH}`)).pipe(
      Effect.map((location) =>
        location.startsWith("/") ? readLanding(origin, location) : { kind: "connect" as const },
      ),
    ),

    /** What the pairing page reads before it offers sign-in. */
    describe: Effect.suspend(() =>
      send(HttpClientRequest.get(`${origin}${J5_IDENTITY_DESCRIBE_PATH}`)),
    ).pipe(Effect.flatMap(expectOk(IdentityDescription))),

    /** Finishes at J5 Connect a sign-in the server started elsewhere, such as a join. */
    returnFrom,

    load,

    callbackFrom,

    /**
     * Back from registering at J5 Connect while joining, as its registrar sends the browser:
     * where the server sends it next, a landing here or J5 Connect's sign-in page.
     */
    returnFromRegistration: Effect.fn("test.device.returnFromRegistration")(function* (
      authorizeUrl: string,
      subject: string,
    ) {
      yield* atConnect(authorizeUrl);
      const back = server.connect.register(authorizeUrl, subject);
      const onward = yield* hop(back);
      return onward.startsWith("/") ? readLanding(new URL(back).origin, onward) : onward;
    }),

    /**
     * What the page an invitation or link opens is told, as that page asks: the status and the
     * body, a refusal's included. The device's own session goes with it, as a browser's cookie.
     */
    describeLink: Effect.fn("test.device.describeLink")(function* (token: string) {
      const request = yield* HttpClientRequest.bodyJson(
        HttpClientRequest.post(`${origin}${J5_LINK_DESCRIBE_PATH}`),
        { token },
      ).pipe(Effect.orDie);
      const response = yield* fromDevice(request);
      const body = yield* response.json.pipe(Effect.orDie);
      if (response.status === 200) {
        return { status: 200, description: yield* decodeDescription(body).pipe(Effect.orDie) };
      }
      return {
        status: response.status,
        ...(yield* decodeRefusal(body).pipe(Effect.orDie)),
      };
    }),

    /** Signs in with an invitation as its page does, finishing at J5 Connect as `subject`. */
    signInWithInvitation: Effect.fn("test.device.signInWithInvitation")(function* (
      token: string,
      subject: string,
    ) {
      const request = yield* HttpClientRequest.bodyJson(
        HttpClientRequest.post(`${origin}${J5_IDENTITY_INVITATION_SIGN_IN_PATH}`),
        { token },
      ).pipe(Effect.orDie);
      const { authorizationUrl } = yield* fromDevice(request).pipe(
        Effect.flatMap(expectOk(Schema.Struct({ authorizationUrl: Schema.String }))),
      );
      return yield* returnFrom(authorizationUrl, subject);
    }),

    /** What a waiting page reads with its ticket; with `wait`, held while the request waits. */
    requestStatus: Effect.fn("test.device.requestStatus")(function* (ticket: string, wait = false) {
      const request = yield* HttpClientRequest.bodyJson(
        HttpClientRequest.post(`${origin}${J5_IDENTITY_REQUEST_PATH}`),
        { ticket, wait },
      ).pipe(Effect.orDie);
      return yield* fromDevice(request).pipe(Effect.flatMap(expectOk(SignInRequestStatusJson)));
    }),

    /** Makes a pairing link in Settings › Connections; returns its credential. */
    connectionsLink: Effect.suspend(() =>
      HttpClientRequest.bodyJson(HttpClientRequest.post(`${origin}/api/auth/pairing-token`), {}),
    ).pipe(
      Effect.orDie,
      Effect.flatMap(fromDevice),
      Effect.flatMap(expectOk(AuthPairingCredentialJson)),
      Effect.map((link) => link.credential),
    ),

    /**
     * Pairs with a credential as the pairing page does: a browser for its session cookie, an app
     * for its bearer token. Returns the permissions the server gave the session.
     */
    pair: Effect.fn("test.device.pair")(function* (given: string) {
      if (as === "browser") {
        const request = yield* HttpClientRequest.bodyJson(
          HttpClientRequest.post(`${origin}/api/auth/browser-session`),
          { credential: given },
        ).pipe(Effect.orDie);
        const paired = yield* fromDevice(request).pipe(
          Effect.flatMap(expectOk(AuthBrowserSessionJson)),
        );
        return paired.permissions ?? paired.scopes;
      }
      const request = HttpClientRequest.bodyUrlParams(
        HttpClientRequest.post(`${origin}/oauth/token`),
        {
          grant_type: AuthTokenExchangeGrantType,
          subject_token: given,
          subject_token_type: AuthEnvironmentBootstrapTokenType,
          requested_token_type: AuthAccessTokenType,
        },
      );
      const issued = yield* fromDevice(request).pipe(Effect.flatMap(expectOk(AuthAccessTokenJson)));
      token = issued.access_token;
      return issued.scope.split(" ");
    }),

    /** What `/api/auth/session` tells this device about itself. */
    session: Effect.suspend(() =>
      fromDevice(HttpClientRequest.get(`${origin}/api/auth/session`)),
    ).pipe(Effect.flatMap(expectOk(AuthSessionStateJson))),

    /**
     * What a suspended device is told about why (J5 Connect AC31). The route answers any session
     * the server still holds, suspended or not; `not-paired` is a session it no longer holds.
     */
    suspension: Effect.gen(function* () {
      const response = yield* fromDevice(
        HttpClientRequest.get(`${origin}${J5_IDENTITY_SUSPENSION_PATH}`),
      );
      if (response.status === 401) return "not-paired" as const;
      return yield* expectOk(SuspensionAnswerJson)(response);
    }),

    /**
     * The same, with an app's token sent as a key-bound one with no proof, as a phone whose
     * session can't renew asks (J5 Connect AC72).
     */
    suspensionAsDpop: Effect.gen(function* () {
      if (token === null) return yield* Effect.die(new Error("only an app holds a token"));
      const response = yield* send(
        HttpClientRequest.get(`${origin}${J5_IDENTITY_SUSPENSION_PATH}`).pipe(
          HttpClientRequest.setHeader("authorization", `DPoP ${token}`),
        ),
      );
      if (response.status === 401) return "not-paired" as const;
      return yield* expectOk(SuspensionAnswerJson)(response);
    }),

    /**
     * Opens the socket for the test's scope and answers how the upgrade went: `open`, with
     * whether it still is and an effect that waits for the server to close it, or the HTTP
     * status it was refused with.
     */
    openSocket: Effect.gen(function* () {
      const target = yield* socketTarget;
      if ("refused" in target) return { kind: "refused" as const, status: target.refused };
      const { socket, upgraded, closed } = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const socket = new NodeWS.WebSocket(target.url, { headers: target.headers });
          const upgraded = new Promise<number | Error>((resolve) => {
            socket.once("open", () => resolve(101));
            socket.once("unexpected-response", (_request, response) => {
              response.resume();
              resolve(response.statusCode ?? 0);
            });
            socket.once("error", resolve);
          });
          const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
          return { socket, upgraded, closed };
        }),
        ({ socket }) => Effect.sync(() => socket.terminate()),
      );
      const status = yield* Effect.promise(() => upgraded);
      if (status instanceof Error) return yield* Effect.die(status);
      if (status !== 101) return { kind: "refused" as const, status };
      return {
        kind: "open" as const,
        isOpen: Effect.sync(() => socket.readyState === NodeWS.WebSocket.OPEN),
        closed: Effect.promise(() => closed),
      };
    }),

    /**
     * Calls the server over its real socket, opened for the call and closed after it. A socket
     * held open would ping each time a test moves the clock on by hours.
     */
    call: <A, E>(use: (rpc: DeviceRpc) => Effect.Effect<A, E>) =>
      socketTarget.pipe(
        Effect.flatMap((target) =>
          "refused" in target
            ? Effect.die(new Error(`socket ticket refused with ${String(target.refused)}`))
            : Layer.build(
                RpcClient.layerProtocolSocket().pipe(
                  Layer.provide(NodeSocket.layerWebSocket(target.url, { headers: target.headers })),
                  Layer.provide(RpcSerialization.layerJson),
                ),
              ),
        ),
        Effect.flatMap((protocol) => makeRpcClient.pipe(Effect.provideContext(protocol))),
        Effect.flatMap(use),
        Effect.scoped,
      ),
  };
};

export type Device = ReturnType<typeof makeDevice>;
