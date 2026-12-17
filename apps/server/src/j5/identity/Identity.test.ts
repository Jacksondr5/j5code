import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  type AuthSessionId,
  type ManagedPolicyDocument,
} from "@t3tools/contracts";
import { LEVEL_PERMISSIONS } from "@t3tools/contracts/j5";
import { readPairingAppLink, resolveRemotePairingTarget } from "@t3tools/shared/remote";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";

import { makeDpopKey } from "../../auth/dpop.testkit.ts";
import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { AuthSessionRepository } from "../../persistence/AuthSessions.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { Access } from "../sharing/Access.ts";
import * as AccessGate from "../sharing/AccessGate.ts";
import { Links, mintPairingCredential } from "../sharing/Links.ts";
import { PairingIntents } from "../sharing/PairingIntents.ts";
import * as PersonAccess from "../sharing/PersonAccess.ts";
import { makeSessionRenewal } from "../sharing/SessionRenewal.ts";
import { People } from "../sharing/People.ts";
import { AnalyticsService } from "../../telemetry/AnalyticsService.ts";
import { device, peopleLayer, person, thread } from "../sharing/test-support/accessHarness.ts";
import * as Identity from "./Identity.ts";
import { layerSuspensionGate } from "./SuspensionGate.ts";
import * as FakeConnect from "./test-support/fakeConnect.ts";
import {
  addSignInAs,
  firstOrigin,
  joined,
  SECOND_ADDRESS,
  signIn,
  startedAs,
} from "./test-support/signIn.ts";

/** Holds the gate's one-session revoke at a gate, for the interleaving tests. */
class RevokeGate extends Context.Service<RevokeGate, Ref.Ref<FakeConnect.Gate | null>>()(
  "t3/j5/identity/Identity.test/RevokeGate",
) {}

const gatedRevokes = Layer.effect(
  EnvironmentAuth.EnvironmentAuth,
  Effect.gen(function* () {
    const inner = yield* EnvironmentAuth.EnvironmentAuth;
    const gate = yield* RevokeGate;
    return EnvironmentAuth.EnvironmentAuth.of({
      ...inner,
      revokeSession: (sessionId) =>
        Ref.getAndSet(gate, null).pipe(
          Effect.flatMap((held) =>
            held === null
              ? Effect.void
              : Deferred.succeed(held.entered, undefined).pipe(
                  Effect.andThen(Deferred.await(held.release)),
                ),
          ),
          Effect.andThen(inner.revokeSession(sessionId)),
        ),
    });
  }),
);

// Sign-in as the server composes it, over upstream's real auth and a J5 Connect in-process. The
// hourly loop is left out, so each test runs `confirmAll` itself at the hour it means.
const makeLayer = (policy?: ManagedPolicyDocument) =>
  Identity.layer.pipe(
    Layer.provideMerge(ManagedPolicy.layerTest(policy)),
    Layer.provideMerge(gatedRevokes),
    Layer.provideMerge(AccessGate.layerGatedEnvironmentAuth),
    Layer.provideMerge(layerSuspensionGate),
    Layer.provideMerge(
      EnvironmentAuth.layer.pipe(
        Layer.provideMerge(peopleLayer),
        Layer.provideMerge(ServerSecretStore.layer),
        Layer.provide(ServerEnvironment.layerIdentity),
        Layer.provide(ManagedPolicy.layerTest()),
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "j5-identity-" })),
      ),
    ),
    Layer.provideMerge(Layer.effect(RevokeGate, Ref.make<FakeConnect.Gate | null>(null))),
    Layer.provideMerge(FakeConnect.layer),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const requestMetadata = { deviceType: "desktop" as const, os: "Linux", browser: "Firefox" };
const phoneMetadata = { deviceType: "mobile" as const, os: "iOS", browser: "Safari" };

const addUser = Effect.fn("test.addUser")(function* (subject: string, name: string) {
  const connect = yield* FakeConnect.FakeConnect;
  connect.users.set(subject, { email: `${subject}@example.test`, name, active: true });
});

const credentialFor = Effect.fn("test.credentialFor")(function* (subject: string) {
  const outcome = yield* signIn(subject);
  if (outcome.kind !== "pair") return yield* Effect.die(outcome.kind);
  return outcome.credential;
});

/** A bound account's browser, paired from the credential its sign-in gave. */
const pairedBrowser = Effect.fn("test.pairedBrowser")(function* (subject: string) {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const sessions = yield* SessionStore.SessionStore;
  const paired = yield* auth.createBrowserSession(yield* credentialFor(subject), requestMetadata);
  return {
    sessionId: (yield* sessions.verify(paired.sessionToken)).sessionId,
    token: paired.sessionToken,
  };
});

const isLive = Effect.fn("test.isLive")(function* (sessionId: AuthSessionId) {
  const sessions = yield* SessionStore.SessionStore;
  return (yield* sessions.listActive()).some((session) => session.sessionId === sessionId);
});

/** How many people have an account. */
const countSignIns = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly n: number }>`
    SELECT COUNT(*) AS n FROM j5_identity_account WHERE person_id IS NOT NULL
  `;
  return rows[0]!.n;
});

/** A request carrying a session's token, as a browser's cookie or as a bearer token. */
const requestWith = Effect.fn("test.requestWith")(function* (
  token: string,
  as: "cookie" | "bearer" = "cookie",
) {
  const sessions = yield* SessionStore.SessionStore;
  return HttpServerRequest.fromWeb(
    new Request("http://localhost:3773/api/orchestration/snapshot", {
      headers:
        as === "cookie"
          ? { cookie: `${sessions.cookieName}=${token}` }
          : { authorization: `Bearer ${token}` },
    }),
  );
});

/** Whether the server lets a browser's session in at all. */
const admitted = Effect.fn("test.admitted")(function* (token: string) {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const request = yield* requestWith(token);
  return Exit.isSuccess(yield* Effect.exit(auth.authenticateHttpRequest(request)));
});

const isSuspended = Effect.fn("test.isSuspended")(function* (sessionId: AuthSessionId) {
  const identity = yield* Identity.Identity;
  return (yield* identity.suspensionOf({ sessionId, subject: "j5:link" })) !== null;
});

const countPeople = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly n: number }>`
    SELECT COUNT(*) AS n FROM j5_a2a_human_person WHERE removed_at IS NULL
  `;
  return rows[0]!.n;
});

const grantAs = Effect.fn("test.grantAs")(function* (
  subject: string,
  name: string,
  level: "viewer" | "collaborator" | "owner" = "collaborator",
) {
  const identity = yield* Identity.Identity;
  yield* addUser(subject, name);
  assert.strictEqual((yield* signIn(subject)).kind, "waiting");
  const request = (yield* identity.state(null)).requests.find(
    (entry) => entry.email === `${subject}@example.test`,
  )!;
  return yield* identity.grant({
    accountId: request.accountId,
    scope: { kind: "server" },
    level,
  });
});

const grantAda = grantAs("ada", "Ada");

/** A credential that pairs a device as `personId`, as a link made before links for people retired. */
const oldLinkCredential = (personId: Parameters<typeof mintPairingCredential>[0]["personId"]) =>
  mintPairingCredential({ linkId: null, signInAccountId: null, personId, name: null });

/** Runs the hourly pass `hours` times, an hour apart. */
const passes = Effect.fn("test.passes")(function* (hours: number) {
  const identity = yield* Identity.Identity;
  for (let hour = 0; hour < hours; hour += 1) {
    yield* TestClock.adjust("1 hour");
    yield* identity.confirmAll;
  }
});

/** An account as stored: the refresh token it holds and when it was last confirmed. */
const storedAccount = Effect.fn("test.storedAccount")(function* (subject: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    readonly refresh_token: string | null;
    readonly last_confirmed_at: string | null;
  }>`SELECT refresh_token, last_confirmed_at FROM j5_identity_account WHERE subject = ${subject}`;
  return row!;
});

const unansweredPasses = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ readonly unanswered_passes: number }>`
    SELECT unanswered_passes FROM j5_identity_connect
  `;
  return row!.unanswered_passes;
});

/** An hourly pass whose refresh replies are lost as `lost`; a timeout runs out on the TestClock. */
const passLosingReplies = Effect.fn("test.passLosingReplies")(function* (
  lost: ReadonlyArray<"drop" | "timeout">,
) {
  const identity = yield* Identity.Identity;
  const connect = yield* FakeConnect.FakeConnect;
  for (const how of lost)
    connect.loseRefreshReplies.push({ how, lost: yield* Deferred.make<void>() });
  const losing = [...connect.loseRefreshReplies];
  yield* TestClock.adjust("1 hour");
  const pass = yield* Effect.forkChild(identity.confirmAll);
  for (const { how, lost: replyLost } of losing) {
    yield* Deferred.await(replyLost);
    if (how === "timeout") yield* TestClock.adjust("15 seconds");
  }
  yield* Fiber.join(pass);
});

const disable = Effect.fn("test.disable")(function* (subject: string) {
  const connect = yield* FakeConnect.FakeConnect;
  connect.users.get(subject)!.active = false;
});

it.effect("joining checks the client's secret and every return address before it trusts", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    const join = (clientSecret: string, issuer = FakeConnect.ISSUER) =>
      identity.join({
        issuer,
        clientId: FakeConnect.CLIENT_ID,
        clientSecret,
        addresses: [SECOND_ADDRESS],
      });
    assert.strictEqual(
      (yield* Effect.flip(join("not-the-secret")))._tag,
      "ClientSecretRefusedError",
    );

    const missing = yield* Effect.flip(join(FakeConnect.CLIENT_SECRET));
    if (missing._tag !== "ReturnUrlsNotRegisteredError") return assert.fail(missing._tag);
    assert.include(missing.toRegister, `${SECOND_ADDRESS}/api/j5/identity/callback`);
    assert.isTrue(missing.toRegister.every((url) => url.endsWith("/api/j5/identity/callback")));
    assert.isNull((yield* identity.describe(SECOND_ADDRESS)).signIn);

    for (const url of missing.toRegister.slice(1)) connect.returnUrls.add(url);
    const stillMissing = yield* Effect.flip(join(FakeConnect.CLIENT_SECRET));
    if (stillMissing._tag !== "ReturnUrlsNotRegisteredError") return assert.fail(stillMissing._tag);
    assert.deepStrictEqual(stillMissing.missing, missing.toRegister.slice(0, 1));

    // Tokens and codes travel only over HTTPS, or to this machine.
    const plain = yield* Effect.flip(
      join(FakeConnect.CLIENT_SECRET, "http://connect.example.test"),
    );
    assert.strictEqual(plain._tag, "OidcError");
    connect.returnUrls.add(missing.toRegister[0]!);
    // Nor to an endpoint over plain HTTP, even on loopback, under an HTTPS issuer.
    for (const plainHttpEndpoint of ["outside", "loopback"] as const) {
      connect.plainHttpEndpoint = plainHttpEndpoint;
      const refused = yield* Effect.flip(join(FakeConnect.CLIENT_SECRET));
      if (refused._tag !== "OidcError") return assert.fail(`${plainHttpEndpoint}: ${refused._tag}`);
      assert.strictEqual(refused.stage, "discovery", plainHttpEndpoint);
      assert.strictEqual(refused.status, "endpoint is not https", plainHttpEndpoint);
    }
    connect.plainHttpEndpoint = null;
    // A J5 Connect that takes the made-up code proves nothing about the secret.
    connect.takesAnyCode = true;
    assert.strictEqual((yield* Effect.flip(join(FakeConnect.CLIENT_SECRET)))._tag, "OidcError");
    connect.takesAnyCode = false;

    const done = yield* join(FakeConnect.CLIENT_SECRET);
    assert.deepStrictEqual(done.returnUrls, missing.toRegister);
    assert.deepStrictEqual(yield* identity.describe(SECOND_ADDRESS), {
      signIn: { host: "connect.example.test", issuer: FakeConnect.ISSUER, registered: true },
    });
    // J5 Connect AC10: at an address it didn't register, the server offers no sign-in.
    assert.isFalse((yield* identity.describe("http://198.51.100.7:3773")).signIn?.registered);
  }).pipe(Effect.provide(makeLayer())),
);

/** Has J5 Connect's registrar sign `subject` in for a join started at `authorizeUrl`. */
const registeredAs = Effect.fn("test.registeredAs")(function* (
  authorizeUrl: string,
  subject: string,
) {
  const connect = yield* FakeConnect.FakeConnect;
  const back = new URL(connect.register(authorizeUrl, subject));
  return {
    registrationId: back.searchParams.get("j5-registration")!,
    state: back.searchParams.get("state")!,
    origin: back.origin,
  };
});

/** The person `subject`'s account is the sign-in of, or null. */
const signInPersonOf = Effect.fn("test.signInPersonOf")(function* (subject: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly person_id: string | null }>`
    SELECT person_id FROM j5_identity_account WHERE subject = ${subject}
  `;
  return rows[0]?.person_id ?? null;
});

it.effect("an owner joins by signing in, and from then on signs in as that account", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    const owner = yield* person("Owner", [{ scope: { kind: "server" }, level: "owner" }]);
    yield* addUser("ada", "Ada");

    // J5 Connect AC2: registered at every address, coming back to the one the browser is at.
    const authorizeUrl = yield* identity.startJoin({
      issuer: FakeConnect.ISSUER,
      returnAddress: SECOND_ADDRESS,
      addresses: [],
      personId: owner.personId,
      sessionId: null,
    });
    const back = yield* registeredAs(authorizeUrl, "ada");
    assert.strictEqual(back.origin, SECOND_ADDRESS);
    assert.include([...connect.returnUrls], `${SECOND_ADDRESS}/api/j5/identity/callback`);
    assert.isTrue([...connect.returnUrls].some((url) => url.startsWith("http://localhost:")));
    const step = yield* identity.completeJoin(back);
    if (step.kind !== "sign-in") return assert.fail(step.kind);
    assert.strictEqual(
      (yield* identity.describe(SECOND_ADDRESS)).signIn?.host,
      "connect.example.test",
    );
    // A registration is claimed once.
    assert.strictEqual(
      (yield* Effect.flip(identity.completeJoin(back)))._tag,
      "SignInExpiredError",
    );

    // AC3: the joining owner's account is theirs, and nothing was paired for it.
    const outcome = yield* identity.completeSignIn({
      state: new URL(step.url).searchParams.get("state")!,
      code: connect.signIn(step.url, "ada"),
      origin: SECOND_ADDRESS,
    });
    assert.deepStrictEqual(outcome, { kind: "joined" });
    assert.strictEqual(yield* signInPersonOf("ada"), owner.personId);
    assert.deepStrictEqual((yield* identity.state(null)).requests, []);
    // Their next device signs in as them, never waiting.
    assert.strictEqual((yield* signIn("ada")).kind, "pair");
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a join refused, unreachable or with nowhere to come back to changes nothing", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    const access = yield* Access;
    yield* addUser("grace", "Grace");
    const start = (returnAddress: string | null, issuer = FakeConnect.ISSUER) =>
      identity.startJoin({ issuer, returnAddress, addresses: [], personId: null, sessionId: null });

    // AC6: over SSH or a relay there is no address to come back to.
    assert.strictEqual((yield* Effect.flip(start(null)))._tag, "JoinNeedsAddressError");
    // AC5: a J5 Connect that isn't HTTPS is refused as such, not as unreachable.
    assert.strictEqual(
      (yield* Effect.flip(start(SECOND_ADDRESS, "http://connect.example.test")))._tag,
      "OidcError",
    );
    connect.down = true;
    const unreachable = yield* Effect.flip(start(SECOND_ADDRESS));
    assert.strictEqual(
      unreachable.message,
      "Couldn't reach a J5 Connect at https://connect.example.test.",
    );
    connect.down = false;

    // AC2: the J5 Connect's policy doesn't let the account add servers; it is named.
    connect.refusesRegistration = true;
    const back = yield* registeredAs(yield* start(SECOND_ADDRESS), "grace");
    assert.deepStrictEqual(yield* identity.completeJoin(back), { kind: "refused" });
    assert.isNull((yield* identity.describe(SECOND_ADDRESS)).signIn);
    assert.deepStrictEqual((yield* identity.state(null)).joinRefused, {
      host: "connect.example.test",
      account: "grace@example.test",
    });
    // The next attempt clears it.
    const pending = yield* start(SECOND_ADDRESS);
    assert.isNull((yield* identity.state(null)).joinRefused);
    // A leave meanwhile drops the join on its way back, so it can't join again after it (AC7).
    connect.refusesRegistration = false;
    const late = yield* registeredAs(pending, "grace");
    yield* identity.leave(null);
    assert.strictEqual(
      (yield* Effect.flip(identity.completeJoin(late)))._tag,
      "SignInExpiredError",
    );
    assert.isNull((yield* identity.describe(SECOND_ADDRESS)).signIn);
    // It never joined, so People still says nothing about sign-in (J5 Connect AC73).
    assert.isFalse((yield* identity.state(null)).left);

    // So does a leave while the join is still checking its new client at J5 Connect.
    const checking = yield* registeredAs(yield* start(SECOND_ADDRESS), "grace");
    const probe = yield* FakeConnect.makeGate;
    connect.codeGate = probe;
    const finishing = yield* Effect.forkChild(identity.completeJoin(checking));
    yield* Deferred.await(probe.entered);
    yield* identity.leave(null);
    yield* Deferred.succeed(probe.release, undefined);
    assert.isTrue(Exit.isFailure(yield* Fiber.await(finishing)));
    assert.isNull((yield* identity.describe(SECOND_ADDRESS)).signIn);

    // AC1: an Owner lowered before the join commits, even mid-way, can't finish it.
    const lowered = yield* person("Lowered", [{ scope: { kind: "server" }, level: "owner" }]);
    const theirs = yield* registeredAs(
      yield* identity.startJoin({
        issuer: FakeConnect.ISSUER,
        returnAddress: SECOND_ADDRESS,
        addresses: [],
        personId: lowered.personId,
        sessionId: null,
      }),
      "grace",
    );
    const claim = yield* FakeConnect.makeGate;
    connect.claimGate = claim;
    const lowering = yield* Effect.forkChild(identity.completeJoin(theirs));
    yield* Deferred.await(claim.entered);
    yield* access.setLevel({
      personId: lowered.personId,
      scope: { kind: "server" },
      level: "viewer",
    });
    yield* Deferred.succeed(claim.release, undefined);
    const refused = yield* Fiber.await(lowering);
    assert.isTrue(Exit.isFailure(refused));
    assert.include(String(Exit.isFailure(refused) ? refused.cause : ""), "JoinerNotOwnerError");
    assert.isNull((yield* identity.describe(SECOND_ADDRESS)).signIn);
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a leave waits for a client switch to finish, so the secret matches the server", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const revokeGate = yield* RevokeGate;
    yield* joined;
    yield* grantAda;
    yield* pairedBrowser("ada");

    // A switch to another client, held while it ends the old client's devices.
    const gate = yield* FakeConnect.makeGate;
    yield* Ref.set(revokeGate, gate);
    const switching = yield* Effect.forkChild(
      identity.join({
        issuer: FakeConnect.ISSUER,
        clientId: FakeConnect.OTHER_CLIENT_ID,
        clientSecret: FakeConnect.CLIENT_SECRET,
        addresses: [SECOND_ADDRESS],
      }),
    );
    yield* Deferred.await(gate.entered);
    const leaving = yield* Effect.forkChild(identity.leave(null));
    yield* Deferred.succeed(gate.release, undefined);
    yield* Fiber.join(switching);
    yield* Fiber.join(leaving);

    // The leave ran after the switch, so no secret is left behind for a server that left.
    assert.isNull((yield* identity.describe(SECOND_ADDRESS)).signIn);
    assert.isTrue(Option.isNone(yield* secrets.get("j5-connect-client-secret")));
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a switch interrupted while it ends the old devices still stores its secret", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const revokeGate = yield* RevokeGate;
    yield* joined;
    yield* grantAda;
    yield* pairedBrowser("ada");
    // So the test can tell whether the switch stored the new client's secret.
    yield* secrets.remove("j5-connect-client-secret");

    const gate = yield* FakeConnect.makeGate;
    yield* Ref.set(revokeGate, gate);
    const switching = yield* Effect.forkChild(
      identity.join({
        issuer: FakeConnect.ISSUER,
        clientId: FakeConnect.OTHER_CLIENT_ID,
        clientSecret: FakeConnect.CLIENT_SECRET,
        addresses: [SECOND_ADDRESS],
      }),
    );
    yield* Deferred.await(gate.entered);
    // As when the browser that came back goes away mid-switch.
    const interrupting = yield* Effect.forkChild(Fiber.interrupt(switching));
    yield* Deferred.succeed(gate.release, undefined);
    yield* Fiber.join(interrupting);

    assert.strictEqual(
      (yield* identity.state(null)).connect?.clientId,
      FakeConnect.OTHER_CLIENT_ID,
    );
    assert.isTrue(Option.isSome(yield* secrets.get("j5-connect-client-secret")));
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a leave interrupted while it ends devices still ends every one (AC67)", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const revokeGate = yield* RevokeGate;
    yield* joined;
    yield* grantAda;
    const first = (yield* pairedBrowser("ada")).sessionId;
    const second = (yield* pairedBrowser("ada")).sessionId;

    const gate = yield* FakeConnect.makeGate;
    yield* Ref.set(revokeGate, gate);
    const leaving = yield* Effect.forkChild(identity.leave(null));
    yield* Deferred.await(gate.entered);
    // As when the request that asked to leave goes away mid-leave.
    const interrupting = yield* Effect.forkChild(Fiber.interrupt(leaving));
    yield* Deferred.succeed(gate.release, undefined);
    yield* Fiber.join(interrupting);

    assert.isFalse(yield* isLive(first));
    assert.isFalse(yield* isLive(second));
    assert.isTrue(Option.isNone(yield* secrets.get("j5-connect-client-secret")));
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a join approved by an account that is already someone else's says so", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    // Joined already with the client the registration hands over, so the join keeps accounts.
    const join = identity.join({
      issuer: FakeConnect.ISSUER,
      clientId: FakeConnect.OTHER_CLIENT_ID,
      clientSecret: FakeConnect.CLIENT_SECRET,
      addresses: [SECOND_ADDRESS],
    });
    const missing = yield* Effect.flip(join);
    if (missing._tag !== "ReturnUrlsNotRegisteredError") return assert.fail(missing._tag);
    for (const url of missing.toRegister) connect.returnUrls.add(url);
    yield* join;
    const beaId = yield* grantAs("bea", "Bea");
    const owner = yield* person("Owner", [{ scope: { kind: "server" }, level: "owner" }]);

    const back = yield* registeredAs(
      yield* identity.startJoin({
        issuer: FakeConnect.ISSUER,
        returnAddress: SECOND_ADDRESS,
        addresses: [],
        personId: owner.personId,
        sessionId: null,
      }),
      "bea",
    );
    const step = yield* identity.completeJoin(back);
    if (step.kind !== "sign-in") return assert.fail(step.kind);
    // AC20: the account stays Bea's, and the joining Owner is told whose it is.
    const outcome = yield* identity.completeSignIn({
      state: new URL(step.url).searchParams.get("state")!,
      code: connect.signIn(step.url, "bea"),
      origin: SECOND_ADDRESS,
    });
    assert.deepStrictEqual(outcome, { kind: "taken", personName: "Bea" });
    assert.strictEqual(yield* signInPersonOf("bea"), beaId);
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a join binds only the account J5 Connect let add the server, and keeps the asker", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    yield* joined;
    const adaId = yield* grantAs("ada", "Ada", "owner");
    const other = (yield* pairedBrowser("ada")).sessionId;
    const asker = (yield* pairedBrowser("ada")).sessionId;
    yield* addUser("grace", "Grace");

    const back = yield* registeredAs(
      yield* identity.startJoin({
        issuer: FakeConnect.ISSUER,
        returnAddress: SECOND_ADDRESS,
        addresses: [],
        personId: adaId,
        sessionId: asker,
      }),
      "ada",
    );
    // A new client at this J5 Connect clears every account, but the device that asked stays (AC7).
    const step = yield* identity.completeJoin(back);
    if (step.kind !== "sign-in") return assert.fail(step.kind);
    assert.isFalse(yield* isLive(other));
    assert.isTrue(yield* isLive(asker));

    // Another account signing in on the way back becomes no one's sign-in, and the joining
    // Owner is told no sign-in was added (AC3).
    const outcome = yield* identity.completeSignIn({
      state: new URL(step.url).searchParams.get("state")!,
      code: connect.signIn(step.url, "grace"),
      origin: SECOND_ADDRESS,
    });
    assert.deepStrictEqual(outcome, { kind: "add-failed" });
    assert.strictEqual(
      (yield* identity.describe(SECOND_ADDRESS)).signIn?.host,
      "connect.example.test",
    );
    assert.isNull(yield* signInPersonOf("grace"));
    assert.strictEqual(yield* countSignIns, 0);
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("an account that is no one yet waits for an Owner, and sign-in makes no person", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    yield* joined;
    yield* addUser("grace", "Grace");
    yield* addUser("hopper", "Hopper");
    const before = yield* countPeople;

    assert.strictEqual((yield* signIn("grace")).kind, "waiting");
    assert.strictEqual((yield* signIn("grace")).kind, "waiting");
    const state = yield* identity.state(null);
    assert.strictEqual(state.requests.length, 1);
    assert.strictEqual(state.requests[0]!.email, "grace@example.test");
    assert.strictEqual(yield* countPeople, before);

    // Declined: told so for a week (AC19), and no decision on it is taken twice.
    const graceRequest = state.requests[0]!.accountId;
    yield* identity.decline(graceRequest);
    assert.strictEqual((yield* signIn("grace")).kind, "declined");
    assert.strictEqual((yield* identity.state(null)).requests.length, 0);
    const letIn = identity.grant({
      accountId: graceRequest,
      scope: { kind: "server" },
      level: "viewer",
    });
    assert.strictEqual((yield* Effect.flip(letIn))._tag, "AccountNotFoundError");

    // Ran out undecided: told so once, apart from a decline, and the next sign-in asks afresh.
    assert.strictEqual((yield* signIn("hopper")).kind, "waiting");
    yield* TestClock.adjust("8 days");
    assert.strictEqual((yield* signIn("hopper")).kind, "ran-out");
    assert.strictEqual((yield* identity.state(null)).requests.length, 0);
    assert.strictEqual((yield* signIn("hopper")).kind, "waiting");
    // The decline's week is over too.
    assert.strictEqual((yield* signIn("grace")).kind, "waiting");
    assert.strictEqual(yield* countPeople, before);
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a granted account pairs its browser as its new person, as a link would", () =>
  Effect.gen(function* () {
    const people = yield* PersonAccess.PersonAccess;
    yield* joined;
    const adaId = yield* grantAda;
    assert.deepStrictEqual(
      (yield* people.listLevels(adaId)).map((held) => held.level),
      ["collaborator"],
    );
    const { sessionId } = yield* pairedBrowser("ada");
    const asker = { sessionId, subject: "j5:link" };
    const reach = yield* people.sessionReach(asker);
    assert.strictEqual(reach.kind === "person" ? reach.person.personId : null, adaId);
    // People shows the account, when it was confirmed, and the device it signed in (AC30).
    const ada = (yield* (yield* People).list(asker)).find((entry) => entry.personId === adaId)!;
    assert.strictEqual(ada.signIn?.email, "ada@example.test");
    assert.isNotNull(ada.signIn?.lastConfirmedAt ?? null);
    assert.isNull(ada.signIn?.suspendedAt ?? null);
    assert.deepStrictEqual(
      ada.devices.map((paired) => [paired.sessionId, paired.signedIn]),
      [[sessionId, true]],
    );
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("someone here adds a sign-in to themselves, and an account is one person's", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    yield* joined;
    const origin = yield* firstOrigin;
    const viewer = [{ scope: { kind: "server" as const }, level: "viewer" as const }];
    const lin = yield* person("Lin", viewer);
    const linLaptop = yield* device(lin.personId, [AuthOrchestrationReadScope]);
    const other = yield* person("Other", viewer);
    const otherLaptop = yield* device(other.personId, [AuthOrchestrationReadScope]);
    yield* addUser("lin", "Lin");

    // AC50: from a device Lin already uses, with no Owner; a request Lin made goes with it.
    assert.strictEqual((yield* signIn("lin")).kind, "waiting");
    assert.deepStrictEqual(yield* addSignInAs(linLaptop.identity, "lin"), { kind: "added" });
    assert.strictEqual((yield* identity.state(null)).requests.length, 0);
    assert.deepStrictEqual(yield* identity.ownSignIn(linLaptop.identity), {
      connect: { host: "connect.example.test", issuer: FakeConnect.ISSUER },
      account: { email: "lin@example.test", name: "Lin" },
      left: false,
    });
    assert.strictEqual((yield* signIn("lin")).kind, "pair");

    // AC20: an account already someone's is refused, as is a second one for Lin. J5 Connect
    // still swapped Lin's refresh token for the refused sign-in's, which Lin's account keeps.
    const linBefore = yield* storedAccount("lin");
    assert.deepStrictEqual(yield* addSignInAs(otherLaptop.identity, "lin"), {
      kind: "taken",
      personName: "Lin",
    });
    yield* passes(1);
    assert.notStrictEqual(
      (yield* storedAccount("lin")).last_confirmed_at,
      linBefore.last_confirmed_at,
    );
    const second = identity.startAddSignIn({ session: linLaptop.identity, returnAddress: origin });
    assert.strictEqual((yield* Effect.flip(second))._tag, "PersonAlreadyBoundError");

    // Removing it ends what signed in with it and keeps Lin, whose next sign-in waits.
    const { sessionId } = yield* pairedBrowser("lin");
    yield* identity.removeSignIn(lin.personId);
    assert.isFalse(yield* isLive(sessionId));
    assert.isTrue(yield* isLive(linLaptop.sessionId));
    assert.strictEqual(
      (yield* Effect.flip(identity.removeSignIn(lin.personId)))._tag,
      "PersonNotBoundError",
    );
    assert.strictEqual((yield* signIn("lin")).kind, "waiting");
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a waiting page opens the server once let in, and is told a decline apart", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    yield* joined;
    yield* addUser("grace", "Grace");
    yield* addUser("hopper", "Hopper");
    const ticketOf = Effect.fn("test.ticketOf")(function* (subject: string) {
      const outcome = yield* signIn(subject);
      if (outcome.kind !== "waiting") return yield* Effect.die(outcome.kind);
      return outcome.ticket;
    });
    const requestOf = (email: string) =>
      identity
        .state(null)
        .pipe(
          Effect.map((state) => state.requests.find((entry) => entry.email === email)!.accountId),
        );

    const grace = yield* ticketOf("grace");
    assert.deepStrictEqual(yield* identity.requestStatus({ ticket: grace, wait: false }), {
      kind: "waiting",
      email: "grace@example.test",
    });
    // AC18: held open until an Owner lets them in, then answered once with the way in.
    const held = yield* identity
      .requestStatus({ ticket: grace, wait: true })
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* identity.grant({
      accountId: yield* requestOf("grace@example.test"),
      scope: { kind: "server" },
      level: "viewer",
    });
    yield* TestClock.adjust("1 second");
    const letIn = yield* Fiber.join(held);
    if (letIn.kind !== "let-in") return assert.fail(letIn.kind);
    assert.isNull(letIn.appLink);
    yield* auth.createBrowserSession(letIn.credential, requestMetadata);
    assert.deepStrictEqual(yield* identity.requestStatus({ ticket: grace, wait: false }), {
      kind: "ended",
    });

    // AC19: a decline says when the account can ask again, until it can.
    const hopper = yield* ticketOf("hopper");
    const heldHopper = yield* identity
      .requestStatus({ ticket: hopper, wait: true })
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* identity.decline(yield* requestOf("hopper@example.test"));
    yield* TestClock.adjust("1 second");
    const declined = yield* Fiber.join(heldHopper);
    if (declined.kind !== "declined") return assert.fail(declined.kind);
    assert.strictEqual(declined.email, "hopper@example.test");

    // A page left waiting past the week is told the request ran out, and that is told once: the
    // next sign-in asks afresh.
    yield* addUser("lin", "Lin");
    const lin = yield* ticketOf("lin");
    yield* TestClock.adjust("8 days");
    assert.strictEqual(
      (yield* identity.requestStatus({ ticket: lin, wait: false })).kind,
      "ran-out",
    );
    assert.strictEqual(
      (yield* identity.requestStatus({ ticket: lin, wait: false })).kind,
      "ran-out",
    );
    assert.strictEqual((yield* signIn("lin")).kind, "waiting");
    // Hopper's week is over too: nothing more to tell on that page.
    assert.strictEqual(
      (yield* identity.requestStatus({ ticket: hopper, wait: false })).kind,
      "ended",
    );
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a sign-in's state is used once, at its own address, and a bad token is refused", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    yield* joined;
    yield* grantAda;

    const started = yield* startedAs("ada");
    // Back at another registered address: refused, and the sign-in is still there to finish.
    const elsewhere = yield* Effect.flip(
      identity.completeSignIn({ ...started, origin: SECOND_ADDRESS }),
    );
    assert.strictEqual(elsewhere._tag, "SignInElsewhereError");
    assert.strictEqual((yield* identity.completeSignIn(started)).kind, "pair");
    const replay = yield* Effect.flip(identity.completeSignIn(started));
    assert.strictEqual(replay._tag, "SignInExpiredError");

    for (const claims of [
      { iss: "https://elsewhere.example.test" },
      { aud: "another-client" },
      { azp: "another-client" },
      { nonce: "not-the-nonce" },
      { exp: -1000 },
      { nbf: 9_999_999_999 },
    ]) {
      const next = yield* startedAs("ada");
      connect.nextClaims = claims;
      const refused = yield* Effect.flip(identity.completeSignIn(next));
      assert.strictEqual(refused._tag, "OidcError", JSON.stringify(claims));
    }

    const unregistered = yield* Effect.flip(
      identity.startSignIn({ origin: "http://198.51.100.7:3773", appScheme: null }),
    );
    assert.strictEqual(unregistered._tag, "AddressNotRegisteredError");
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a sign-in an app started goes back to it as the pairing link it would scan", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    yield* joined;
    yield* grantAda;
    const origin = yield* firstOrigin;
    const outcome = yield* identity.completeSignIn(yield* startedAs("ada", origin, "j5code-dev"));
    if (outcome.kind !== "pair") return assert.fail(outcome.kind);
    assert.isTrue(outcome.appLink?.startsWith("j5code-dev://pair?") === true);
    const pairingUrl = readPairingAppLink(outcome.appLink ?? "");
    assert.isNotNull(pairingUrl);
    const target = resolveRemotePairingTarget({ pairingUrl: pairingUrl! });
    assert.strictEqual(target.credential, outcome.credential);
    assert.strictEqual(new URL(target.httpBaseUrl).origin, origin);
    // A browser's own sign-in has no app to go back to.
    const browser = yield* signIn("ada");
    assert.isTrue(browser.kind === "pair" && browser.appLink === null);

    // Only J5's own three schemes, not anything shaped like them.
    for (const appScheme of ["https", "j5code-evil"]) {
      const elsewhere = yield* Effect.flip(identity.startSignIn({ origin, appScheme }));
      assert.strictEqual(elsewhere._tag, "AppSchemeRefusedError", appScheme);
    }
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("an app's sign-in that waits keeps its app through the Owner's approval", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    yield* joined;
    yield* addUser("grace", "Grace");
    const origin = yield* firstOrigin;
    // Launched from the desktop app: told to wait, and the outcome still names the app.
    const waiting = yield* identity.completeSignIn(yield* startedAs("grace", origin, "j5code"));
    if (waiting.kind !== "waiting") return assert.fail(waiting.kind);
    assert.strictEqual(waiting.appScheme, "j5code");
    const [request] = (yield* identity.state(null)).requests;
    yield* identity.grant({
      accountId: request!.accountId,
      scope: { kind: "server" },
      level: "viewer",
    });
    // The waiting page collects the app's own link, the one a person would scan.
    const letIn = yield* identity.requestStatus({ ticket: waiting.ticket, wait: false });
    if (letIn.kind !== "let-in") return assert.fail(letIn.kind);
    assert.isTrue(letIn.appLink?.startsWith("j5code://pair?") === true);
    // The retry the page offers carries the app again, and goes back to it.
    const retried = yield* identity.completeSignIn(yield* startedAs("grace", origin, "j5code"));
    if (retried.kind !== "pair") return assert.fail(retried.kind);
    assert.isTrue(retried.appLink?.startsWith("j5code://pair?") === true);
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a sign-in J5 Connect answered after a leave or a new client records nothing", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    const sql = yield* SqlClient.SqlClient;
    yield* addUser("grace", "Grace");
    const changes = {
      leave: identity.leave(null),
      // AC7: a new client at the same J5 Connect is a switch too; the old client's token is spent.
      "new client": identity.join({
        issuer: FakeConnect.ISSUER,
        clientId: FakeConnect.OTHER_CLIENT_ID,
        clientSecret: FakeConnect.CLIENT_SECRET,
        addresses: [SECOND_ADDRESS],
      }),
    };
    yield* joined;
    for (const [name, change] of Object.entries(changes)) {
      yield* identity.join({
        issuer: FakeConnect.ISSUER,
        clientId: FakeConnect.CLIENT_ID,
        clientSecret: FakeConnect.CLIENT_SECRET,
        addresses: [SECOND_ADDRESS],
      });
      const started = yield* startedAs("grace");
      const gate = yield* FakeConnect.makeGate;
      connect.codeGate = gate;
      const finishing = yield* Effect.forkChild(identity.completeSignIn(started));
      yield* Deferred.await(gate.entered);
      yield* change;
      yield* Deferred.succeed(gate.release, undefined);
      const exit = yield* Fiber.await(finishing);
      assert.isTrue(Exit.isFailure(exit), name);
      const accounts = yield* sql`SELECT account_id FROM j5_identity_account`;
      assert.strictEqual(accounts.length, 0, name);
    }
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("nothing from an account pairs or renews once its sign-in removal has begun", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const access = yield* Access;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const revokeGate = yield* RevokeGate;
    const renewal = makeSessionRenewal({
      sessions: yield* SessionStore.SessionStore,
      repository: yield* AuthSessionRepository,
      people: yield* PersonAccess.PersonAccess,
      sql: yield* SqlClient.SqlClient,
    });
    yield* joined;
    const adaId = yield* grantAda;
    const browser = yield* pairedBrowser("ada");
    const waiting = yield* credentialFor("ada");
    // A change of level ends the browser's session for renewal.
    yield* access.setLevel({ personId: adaId, scope: { kind: "server" }, level: "viewer" });

    const gate = yield* FakeConnect.makeGate;
    yield* Ref.set(revokeGate, gate);
    const unbinding = yield* Effect.forkChild(identity.removeSignIn(adaId));
    yield* Deferred.await(gate.entered);
    // Mid-cleanup: the waiting credential and the renewal are both refused.
    const paired = yield* Effect.exit(auth.createBrowserSession(waiting, requestMetadata));
    assert.isTrue(Exit.isFailure(paired));
    const renewed = yield* Effect.exit(renewal.renewToken(browser.token));
    assert.isTrue(Exit.isFailure(renewed));
    yield* Deferred.succeed(gate.release, undefined);
    yield* Fiber.join(unbinding);
    assert.isFalse(yield* isLive(browser.sessionId));
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("an account J5 Connect keeps confirming keeps its person's access past a day", () =>
  Effect.gen(function* () {
    yield* joined;
    yield* grantAda;
    const { token } = yield* pairedBrowser("ada");
    yield* passes(30);
    assert.isTrue(yield* admitted(token));
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("an outage shorter than a day changes nothing", () =>
  Effect.gen(function* () {
    const connect = yield* FakeConnect.FakeConnect;
    yield* joined;
    yield* grantAda;
    const { token } = yield* pairedBrowser("ada");
    connect.outage = true;
    yield* passes(23);
    assert.isTrue(yield* admitted(token));
    connect.outage = false;
    yield* passes(24);
    assert.isTrue(yield* admitted(token));
  }).pipe(Effect.provide(makeLayer())),
);

// J5 Connect AC27, AC31, AC52; People and access AC52.
it.effect("a disabled account suspends its person after a day, and confirming lifts it", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.SessionStore;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    yield* joined;
    const adaId = yield* grantAda;
    const browser = yield* pairedBrowser("ada");
    const key = makeDpopKey();
    const phone = yield* auth.exchangeBootstrapCredentialForAccessToken(
      yield* credentialFor("ada"),
      undefined,
      phoneMetadata,
      { proofKeyThumbprint: key.thumbprint },
    );
    const phoneSession = (yield* sessions.verify(phone.access_token)).sessionId;
    // A device paired from a link, with no sign-in of its own.
    const linked = yield* auth.createBrowserSession(
      yield* oldLinkCredential(adaId),
      requestMetadata,
    );
    const socket = yield* Effect.forkChild(sessions.awaitInvalidation(browser.sessionId));

    yield* disable("ada");
    yield* passes(23);
    assert.isTrue(yield* admitted(browser.token));
    assert.deepStrictEqual((yield* identity.suspended).people, []);
    yield* passes(1);

    // Refused everywhere, its open socket closed, and nothing ended.
    assert.isFalse(yield* admitted(browser.token));
    assert.isFalse(yield* admitted(linked.sessionToken));
    assert.isTrue(yield* isSuspended(phoneSession));
    assert.isTrue(Exit.isSuccess(yield* Fiber.await(socket)));
    for (const sessionId of [browser.sessionId, phoneSession]) {
      assert.isTrue(yield* isLive(sessionId));
    }
    const state = yield* auth.getSessionState(yield* requestWith(browser.token));
    assert.isFalse(state.authenticated);
    const suspended = yield* identity.suspended;
    assert.strictEqual(suspended.host, new URL(FakeConnect.ISSUER).host);
    assert.deepStrictEqual(
      suspended.people.map((entry) => [entry.personId, entry.personName, entry.email]),
      [[adaId, "Ada", "ada@example.test"]],
    );
    const told = yield* identity.suspensionOf({ sessionId: browser.sessionId, subject: "j5:link" });
    assert.strictEqual(told?.email, "ada@example.test");
    assert.isNotNull(told?.lastConfirmedAt);
    // The People page shows them suspended (AC30).
    const adaEntry = Effect.gen(function* () {
      const owner = { sessionId: "session:owner" as AuthSessionId, subject: "desktop-bootstrap" };
      const listed = yield* (yield* People).list(owner);
      return listed.find((entry) => entry.personId === adaId);
    });
    assert.isNotNull((yield* adaEntry)?.signIn?.suspendedAt ?? null);

    // An outage while suspended keeps the suspension; the first confirmation lifts it.
    connect.down = true;
    yield* passes(2);
    assert.isFalse(yield* admitted(browser.token));
    connect.down = false;
    (yield* FakeConnect.FakeConnect).users.get("ada")!.active = true;
    yield* passes(1);
    assert.isTrue(yield* admitted(browser.token));
    assert.isTrue(yield* admitted(linked.sessionToken));
    assert.isFalse(yield* isSuspended(phoneSession));
    assert.isNull((yield* adaEntry)?.signIn?.suspendedAt ?? null);
    assert.deepStrictEqual((yield* identity.suspended).people, []);
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("signing in again, or removing the sign-in, lifts a suspension", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    yield* joined;
    const adaId = yield* grantAda;
    const browser = yield* pairedBrowser("ada");
    yield* disable("ada");
    yield* passes(25);
    assert.isFalse(yield* admitted(browser.token));
    (yield* FakeConnect.FakeConnect).users.get("ada")!.active = true;
    assert.strictEqual((yield* signIn("ada")).kind, "pair");
    assert.isTrue(yield* admitted(browser.token));

    const linked = yield* auth.createBrowserSession(
      yield* oldLinkCredential(adaId),
      requestMetadata,
    );
    yield* disable("ada");
    yield* passes(25);
    assert.isFalse(yield* admitted(linked.sessionToken));
    // Ada becomes a person with no account: the link's device works again.
    yield* identity.removeSignIn(adaId);
    assert.isTrue(yield* admitted(linked.sessionToken));
    assert.deepStrictEqual((yield* identity.suspended).people, []);
  }).pipe(Effect.provide(makeLayer())),
);

// J5 Connect AC56.
it.effect("the first owner's devices from the server's own machine are never suspended", () =>
  Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const sessions = yield* SessionStore.SessionStore;
    const intents = yield* PairingIntents;
    yield* joined;
    yield* addUser("root", "Root");
    const startup = yield* auth.issueStartupPairingCredential();
    const onMachine = yield* auth.createBrowserSession(startup.credential, requestMetadata);
    const machineSession = {
      sessionId: (yield* sessions.verify(onMachine.sessionToken)).sessionId,
      subject: "administrative-bootstrap",
    };
    assert.strictEqual((yield* addSignInAs(machineSession, "root")).kind, "added");
    // A Connections link the first owner made for a phone: theirs, but not the machine's.
    const link = yield* auth.createPairingLink({
      scopes: [...LEVEL_PERMISSIONS.owner],
      subject: "one-time-token",
    });
    yield* intents.recordForCreator({
      creator: machineSession,
      pairingLinkId: link.id,
      credential: link.credential,
      scopes: [...LEVEL_PERMISSIONS.owner],
    });
    const phone = yield* auth.createBrowserSession(link.credential, phoneMetadata);
    // A bare `j5 auth pairing create` link, made on the server's machine.
    const bare = yield* auth.createPairingLink({
      scopes: [...LEVEL_PERMISSIONS.owner],
      subject: "one-time-token",
    });
    yield* intents.recordForFirstOwner({
      pairingLinkId: bare.id,
      credential: bare.credential,
      ceiling: null,
    });
    const desk = yield* auth.createBrowserSession(bare.credential, requestMetadata);

    yield* disable("root");
    yield* passes(25);
    assert.isTrue(yield* admitted(onMachine.sessionToken));
    assert.isTrue(yield* admitted(desk.sessionToken));
    assert.isFalse(yield* admitted(phone.sessionToken));
    // The first owner can't be removed, so Owners are not asked to (People and access AC51).
    assert.deepStrictEqual((yield* (yield* Identity.Identity).suspended).people, []);
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a refresh that carries no ID token confirms nothing", () =>
  Effect.gen(function* () {
    const connect = yield* FakeConnect.FakeConnect;
    yield* joined;
    yield* grantAda;
    const { token } = yield* pairedBrowser("ada");
    connect.refreshWithoutIdToken = true;
    yield* passes(23);
    // Each refresh rotates the token, kept, without confirming: an answer each time, so a day
    // with no confirmation suspends.
    assert.isTrue(yield* admitted(token));
    yield* passes(1);
    assert.isFalse(yield* admitted(token));
  }).pipe(Effect.provide(makeLayer())),
);

// J5 Connect rotates the token, and a check after its reply fails; the token it spent is gone.
it.effect(
  "a refresh whose ID token does not check out keeps the new token, and confirms nothing",
  () =>
    Effect.gen(function* () {
      const connect = yield* FakeConnect.FakeConnect;
      yield* joined;
      yield* grantAda;
      yield* pairedBrowser("ada");
      const cases = [
        { name: "keys dropped", answered: false, fail: () => (connect.dropNextKeys = true) },
        { name: "expired", answered: true, fail: () => (connect.nextClaims = { exp: 1 }) },
        { name: "no ID token", answered: true, fail: () => (connect.refreshWithoutIdToken = true) },
      ];
      for (const { name, answered, fail } of cases) {
        const before = yield* storedAccount("ada");
        fail();
        yield* passes(1);
        connect.refreshWithoutIdToken = false;
        const kept = yield* storedAccount("ada");
        assert.notStrictEqual(kept.refresh_token, before.refresh_token, name);
        assert.strictEqual(kept.refresh_token, connect.currentRefreshToken("ada"), name);
        assert.strictEqual(kept.last_confirmed_at, before.last_confirmed_at, name);
        assert.strictEqual(yield* unansweredPasses, answered ? 0 : 1, name);
        // The next pass presents the token kept, and confirms.
        yield* passes(1);
        const confirmed = yield* storedAccount("ada");
        assert.strictEqual(confirmed.refresh_token, connect.currentRefreshToken("ada"), name);
        assert.notStrictEqual(confirmed.last_confirmed_at, before.last_confirmed_at, name);
      }
    }).pipe(Effect.provide(makeLayer())),
);

// J5 Connect rotates the token, and the reply carrying the new one never arrives.
it.effect(
  "a refresh whose reply is lost is sent again at once, inside J5 Connect's reuse window",
  () =>
    Effect.gen(function* () {
      const connect = yield* FakeConnect.FakeConnect;
      yield* joined;
      yield* grantAda;
      const { token } = yield* pairedBrowser("ada");
      connect.reuseWindowMillis = 30_000;
      for (const how of ["drop", "timeout"] as const) {
        const before = yield* storedAccount("ada");
        const requests = connect.refreshRequests;
        yield* passLosingReplies([how]);
        // The same token again, which J5 Connect answers with the one it rotated to.
        assert.strictEqual(connect.refreshRequests - requests, 2, how);
        const after = yield* storedAccount("ada");
        assert.strictEqual(after.refresh_token, connect.currentRefreshToken("ada"), how);
        assert.notStrictEqual(after.last_confirmed_at, before.last_confirmed_at, how);
      }
      yield* passes(30);
      assert.isTrue(yield* admitted(token));
    }).pipe(Effect.provide(makeLayer())),
);

it.effect(
  "with no reuse window, a lost reply changes no token, and only J5 Connect's answers count",
  () =>
    Effect.gen(function* () {
      const connect = yield* FakeConnect.FakeConnect;
      yield* joined;
      yield* grantAda;
      yield* pairedBrowser("ada");
      const before = yield* storedAccount("ada");
      const requestsIn = Effect.fn("test.requestsIn")(function* <E, R>(
        pass: Effect.Effect<void, E, R>,
      ) {
        const requests = connect.refreshRequests;
        yield* pass;
        return connect.refreshRequests - requests;
      });

      // A retry whose reply is lost too is no answer, and is not tried a third time.
      assert.strictEqual(yield* requestsIn(passLosingReplies(["drop", "timeout"])), 2);
      assert.strictEqual(yield* unansweredPasses, 1);
      assert.deepStrictEqual(yield* storedAccount("ada"), before);
      // The next pass meets `invalid_grant`: an answer, and the dead token is dropped, never sent
      // again (J5 Connect AC181, AC182).
      assert.strictEqual(yield* requestsIn(passes(1)), 1);
      assert.strictEqual(yield* unansweredPasses, 0);
      assert.deepStrictEqual(yield* storedAccount("ada"), { ...before, refresh_token: null });
      assert.strictEqual(yield* requestsIn(passes(1)), 0);

      // Whatever J5 Connect answered is never sent again in the same pass: an outage, a redirect.
      assert.strictEqual((yield* signIn("ada")).kind, "pair");
      connect.outage = true;
      assert.strictEqual(yield* requestsIn(passes(1)), 1);
      connect.outage = false;
      connect.refreshStatus = 302;
      assert.strictEqual(yield* requestsIn(passes(1)), 1);
    }).pipe(Effect.provide(makeLayer())),
);

// J5 Connect AC181 to AC193, S43: a lost reply with no reuse window leaves a token J5 Connect
// refuses for good.
it.effect("an account J5 Connect stops accepting asks for a sign-in until its day runs out", () => {
  const events: Array<string> = [];
  const refusals = () => events.filter((event) => event === "j5.connect.refresh_refused").length;
  const recording = Layer.succeed(
    AnalyticsService,
    AnalyticsService.of({
      record: (event) =>
        Effect.sync(() => {
          events.push(event);
          return true;
        }),
      flush: Effect.void,
      recordOwners: () => Effect.void,
    }),
  );
  return Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    yield* joined;
    const adaId = yield* grantAda;
    const { token } = yield* pairedBrowser("ada");
    const adaLaptop = yield* device(adaId, [AuthOrchestrationReadScope]);
    const viewer = [{ scope: { kind: "server" as const }, level: "viewer" as const }];
    const other = yield* person("Other", viewer);
    const otherLaptop = yield* device(other.personId, [AuthOrchestrationReadScope]);
    const owner = { sessionId: "session:owner" as AuthSessionId, subject: "desktop-bootstrap" };
    const adaEntry = Effect.gen(function* () {
      const listed = yield* (yield* People).list(owner);
      return listed.find((entry) => entry.personId === adaId)!;
    });
    const asAda = identity.signInsNeeded({ personId: adaId, owner: false });
    const refusedForGood = Effect.gen(function* () {
      const before = yield* storedAccount("ada");
      yield* passLosingReplies(["drop"]);
      assert.deepStrictEqual(yield* storedAccount("ada"), { ...before, refresh_token: null });
      return DateTime.add(DateTime.makeUnsafe(before.last_confirmed_at!), { hours: 24 });
    });

    // Ada is asked, with when access ends; an Owner sees Ada; anyone else sees no one. The
    // refusal is counted once, and the token is not sent again to be refused again (AC194).
    let endsAt = yield* refusedForGood;
    yield* passes(2);
    assert.strictEqual(refusals(), 1);
    assert.deepStrictEqual(yield* asAda, {
      host: new URL(FakeConnect.ISSUER).host,
      issuer: FakeConnect.ISSUER,
      you: { account: "ada@example.test", accessEndsAt: endsAt, firstOwner: false },
      people: [],
    });
    assert.deepStrictEqual(
      (yield* identity.signInsNeeded({ personId: null, owner: true })).people,
      [{ personId: adaId, personName: "Ada", email: "ada@example.test", accessEndsAt: endsAt }],
    );
    assert.deepStrictEqual(
      yield* identity.signInsNeeded({ personId: other.personId, owner: false }),
      { host: new URL(FakeConnect.ISSUER).host, issuer: FakeConnect.ISSUER, you: null, people: [] },
    );
    assert.deepStrictEqual((yield* adaEntry).signIn?.signInNeededBy, endsAt);
    assert.deepStrictEqual((yield* identity.ownSignIn(adaLaptop.identity)).signInNeededBy, endsAt);
    // A sign-in to Ada's account that is then refused still brings J5 Connect's new token.
    assert.strictEqual((yield* addSignInAs(otherLaptop.identity, "ada")).kind, "taken");
    assert.strictEqual(
      (yield* storedAccount("ada")).refresh_token,
      connect.currentRefreshToken("ada"),
    );
    assert.isNull((yield* asAda).you);
    assert.isUndefined((yield* adaEntry).signIn?.signInNeededBy);

    // Sign in again adds the sign-in Ada has, and pairs nothing.
    yield* refusedForGood;
    assert.deepStrictEqual(yield* addSignInAs(adaLaptop.identity, "ada"), { kind: "added" });
    assert.isNull((yield* asAda).you);
    yield* passes(30);
    assert.isTrue(yield* admitted(token));

    // With no sign-in, Ada is suspended a day after the last confirmation, and no sooner.
    endsAt = yield* refusedForGood;
    yield* passes(22);
    assert.isTrue(yield* admitted(token));
    assert.isNotNull((yield* asAda).you);
    yield* passes(1);
    assert.isFalse(yield* admitted(token));
    assert.deepStrictEqual(yield* identity.signInsNeeded({ personId: adaId, owner: true }), {
      host: new URL(FakeConnect.ISSUER).host,
      issuer: FakeConnect.ISSUER,
      you: null,
      people: [],
    });
    assert.deepStrictEqual(
      (yield* identity.suspended).people.map((entry) => entry.personId),
      [adaId],
    );
    assert.strictEqual(refusals(), 3);

    // Suspended, Ada's own sign-in still offers Sign in again, which lets Ada back in (AC193).
    assert.deepStrictEqual((yield* identity.ownSignIn(adaLaptop.identity)).signInNeededBy, endsAt);
    assert.deepStrictEqual((yield* adaEntry).signIn?.signInNeededBy, endsAt);
    assert.deepStrictEqual(yield* addSignInAs(adaLaptop.identity, "ada"), { kind: "added" });
    assert.isTrue(yield* admitted(token));
    assert.deepStrictEqual((yield* identity.suspended).people, []);
  }).pipe(Effect.provide(makeLayer().pipe(Layer.provideMerge(recording))));
});

it.effect("a phone paired from a signed-in browser is that sign-in's; a link's device is not", () =>
  Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const sessions = yield* SessionStore.SessionStore;
    const intents = yield* PairingIntents;
    const identity = yield* Identity.Identity;
    yield* joined;
    const adaId = yield* grantAs("ada", "Ada", "owner");
    const browser = yield* pairedBrowser("ada");
    // An Owner's Connections link, made from the signed-in browser, for a phone.
    const link = yield* auth.createPairingLink({
      scopes: [...LEVEL_PERMISSIONS.owner],
      subject: "one-time-token",
    });
    yield* intents.recordForCreator({
      creator: { sessionId: browser.sessionId, subject: "j5:link" },
      pairingLinkId: link.id,
      credential: link.credential,
      scopes: [...LEVEL_PERMISSIONS.owner],
    });
    const key = makeDpopKey();
    const phone = yield* auth.exchangeBootstrapCredentialForAccessToken(
      link.credential,
      undefined,
      phoneMetadata,
      { proofKeyThumbprint: key.thumbprint },
    );
    const phoneSession = (yield* sessions.verify(phone.access_token)).sessionId;
    // A J5 link for Ada's tablet, on the same device key as a signed-in session there.
    const tabletKey = makeDpopKey();
    const tablet = yield* auth.exchangeBootstrapCredentialForAccessToken(
      yield* oldLinkCredential(adaId),
      undefined,
      phoneMetadata,
      { proofKeyThumbprint: tabletKey.thumbprint },
    );
    const tabletLinked = (yield* sessions.verify(tablet.access_token)).sessionId;
    const tabletSigned = yield* auth.exchangeBootstrapCredentialForAccessToken(
      yield* credentialFor("ada"),
      undefined,
      phoneMetadata,
      { proofKeyThumbprint: tabletKey.thumbprint },
    );
    const tabletSignedIn = (yield* sessions.verify(tabletSigned.access_token)).sessionId;

    yield* identity.removeSignIn(adaId);
    assert.isFalse(yield* isLive(browser.sessionId));
    assert.isFalse(yield* isLive(phoneSession));
    assert.isFalse(yield* isLive(tabletSignedIn));
    // Only the identity's own sessions end: the link's, on the same key, stays.
    assert.isTrue(yield* isLive(tabletLinked));
  }).pipe(Effect.provide(makeLayer())),
);

it.effect(
  "an Owner with a sign-in who never signs in again is confirmed, and suspended when disabled",
  () =>
    Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const sql = yield* SqlClient.SqlClient;
      yield* joined;
      const owner = yield* person("Bea", [{ scope: { kind: "server" }, level: "owner" }]);
      yield* addUser("bea", "Bea");
      const laptop = yield* device(owner.personId, [AuthOrchestrationReadScope]);
      assert.strictEqual((yield* addSignInAs(laptop.identity, "bea")).kind, "added");
      const mcp = yield* sessions.issue({
        method: "bearer-access-token",
        subject: "mcp-client",
        scopes: [AuthAccessWriteScope],
      });
      yield* sql`
      INSERT INTO j5_a2a_mcp_client_approver (session_id, person_id, expires_at)
      VALUES (${mcp.sessionId}, ${owner.personId}, '2999-01-01T00:00:00.000Z')
    `;
      const mcpAdmitted = Effect.gen(function* () {
        const request = yield* requestWith(mcp.token, "bearer");
        return Exit.isSuccess(yield* Effect.exit(auth.authenticateMcpClient(request)));
      });
      // What an MCP client's open event stream waits on, as a device's socket does.
      const stream = yield* Effect.forkChild(sessions.awaitInvalidation(mcp.sessionId));
      // Confirmed from adding it on, though Bea never signs in again.
      yield* passes(30);
      assert.isTrue(yield* mcpAdmitted);
      const [confirmed] = yield* sql<{ readonly last_confirmed_at: string | null }>`
      SELECT last_confirmed_at FROM j5_identity_account WHERE person_id = ${owner.personId}
    `;
      assert.isNotNull(confirmed?.last_confirmed_at ?? null);

      // The MCP client Bea approved is refused while Bea is suspended, and not revoked.
      yield* disable("bea");
      yield* passes(24);
      assert.isFalse(yield* mcpAdmitted);
      assert.isTrue(Exit.isSuccess(yield* Fiber.await(stream)));
      assert.isTrue(yield* isLive(mcp.sessionId));
      (yield* FakeConnect.FakeConnect).users.get("bea")!.active = true;
      yield* passes(1);
      assert.isTrue(yield* mcpAdmitted);
      // Still on the server: an Owner removing them is a separate decision.
      assert.isNotNull(yield* (yield* PersonAccess.PersonAccess).readPerson(owner.personId));
    }).pipe(Effect.provide(makeLayer())),
);

it.effect("one stalled refresh does not keep another account from being suspended", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    yield* joined;
    yield* grantAda;
    yield* grantAs("bob", "Bob");
    yield* grantAs("carol", "Carol");
    yield* pairedBrowser("ada");
    const bob = yield* pairedBrowser("bob");
    // Carol's refresh is the answer that tells this pass J5 Connect is up.
    const carol = yield* pairedBrowser("carol");
    yield* disable("bob");
    connect.stall.add("ada");
    connect.stalled = yield* Deferred.make<void>();
    // Every request's timeout runs on the TestClock, so Carol's refresh must be through before
    // the clock moves, or hers times out with Ada's.
    const answered = yield* Deferred.make<void>();
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        if (options.name !== "j5.identity.confirmOne") return span;
        const end = span.end.bind(span);
        span.end = (endTime, exit) => {
          end(endTime, exit);
          if (Exit.isSuccess(exit) && exit.value === true)
            Deferred.doneUnsafe(answered, Effect.void);
        };
        return span;
      },
    });
    yield* TestClock.adjust("25 hours");
    const pass = yield* Effect.forkChild(identity.confirmAll.pipe(Effect.withTracer(tracer)));
    yield* Deferred.await(connect.stalled);
    yield* Deferred.await(answered);
    // Ada's refresh times out, and so does the one retry it gets.
    connect.stalled = yield* Deferred.make<void>();
    yield* TestClock.adjust("15 seconds");
    yield* Deferred.await(connect.stalled);
    yield* TestClock.adjust("15 seconds");
    yield* Fiber.join(pass);
    assert.isFalse(yield* admitted(bob.token));
    assert.isTrue(yield* admitted(carol.token));
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("waking with no network suspends no one; a day of passes with no answer does", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const connect = yield* FakeConnect.FakeConnect;
    yield* joined;
    yield* grantAda;
    const { token } = yield* pairedBrowser("ada");

    // Asleep for 30 hours, then passes before the network is up, or while J5 Connect only
    // answers with a server error, then one once it answers.
    yield* TestClock.adjust("30 hours");
    connect.down = true;
    yield* identity.confirmAll;
    assert.isTrue(yield* admitted(token));
    connect.down = false;
    // A failed discovery is no answer, whatever its status.
    for (const status of [500, 404]) {
      connect.discoveryStatus = status;
      yield* identity.confirmAll;
      assert.isTrue(yield* admitted(token), String(status));
    }
    connect.discoveryStatus = null;
    // Discovery answers, but every refresh meets an outage or a redirect: still no answer.
    connect.outage = true;
    yield* identity.confirmAll;
    assert.isTrue(yield* admitted(token));
    connect.outage = false;
    connect.refreshStatus = 302;
    yield* identity.confirmAll;
    assert.isTrue(yield* admitted(token));
    connect.refreshStatus = null;
    // Nor is a pass without the client's secret to refresh with.
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const secret = yield* secrets.get("j5-connect-client-secret");
    yield* secrets.remove("j5-connect-client-secret");
    yield* identity.confirmAll;
    assert.isTrue(yield* admitted(token));
    if (Option.isSome(secret)) yield* secrets.set("j5-connect-client-secret", secret.value);
    yield* passes(1);
    assert.isTrue(yield* admitted(token));

    // Unreachable for a day of hourly passes: it fails closed on the 24th.
    connect.down = true;
    yield* passes(23);
    assert.isTrue(yield* admitted(token));
    yield* passes(1);
    assert.isFalse(yield* admitted(token));
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("a restart in the middle of an outage keeps counting the passes with no answer", () =>
  Effect.gen(function* () {
    const connect = yield* FakeConnect.FakeConnect;
    yield* joined;
    yield* grantAda;
    const { token } = yield* pairedBrowser("ada");
    connect.down = true;
    yield* passes(12);
    // The server restarts: a new Identity over the same database.
    const restarted = Context.get(yield* Layer.build(Identity.layer), Identity.Identity);
    for (let hour = 0; hour < 11; hour += 1) {
      yield* TestClock.adjust("1 hour");
      yield* restarted.confirmAll;
    }
    assert.isTrue(yield* admitted(token));
    // The 24th pass with no answer, counting those before the restart.
    yield* TestClock.adjust("1 hour");
    yield* restarted.confirmAll;
    assert.isFalse(yield* admitted(token));
  }).pipe(Effect.scoped, Effect.provide(makeLayer())),
);

it.effect(
  "a sign-in without offline access or any name is refused; an unverified email isn't kept",
  () =>
    Effect.gen(function* () {
      const identity = yield* Identity.Identity;
      const connect = yield* FakeConnect.FakeConnect;
      yield* joined;
      yield* addUser("grace", "Grace");
      connect.withoutOfflineAccess = true;
      const refused = yield* Effect.flip(signIn("grace"));
      assert.strictEqual(refused._tag, "OidcError");
      assert.include(refused.message, "offline access");
      assert.strictEqual((yield* identity.state(null)).requests.length, 0);
      connect.withoutOfflineAccess = false;

      connect.users.set("hopper", {
        email: "hopper@example.test",
        name: "Hopper",
        active: true,
        emailVerified: false,
      });
      assert.strictEqual((yield* signIn("hopper")).kind, "waiting");
      const [request] = (yield* identity.state(null)).requests;
      assert.strictEqual(request!.name, "Hopper");
      assert.isNull(request!.email);

      // With no name and no username as well, the sign-in is refused and records no account
      // (People and access AC81).
      connect.users.set("nobody", {
        email: "nobody@example.test",
        active: true,
        emailVerified: false,
      });
      assert.strictEqual((yield* Effect.flip(signIn("nobody")))._tag, "AccountUnnamedError");
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sql`SELECT 1 AS found FROM j5_identity_account WHERE subject = 'nobody'`,
        [],
      );
    }).pipe(Effect.provide(makeLayer())),
);

it.effect("rejoining with another client forgets the accounts; the same client keeps them", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    yield* joined;
    yield* grantAda;
    const { sessionId } = yield* pairedBrowser("ada");
    const rejoin = (clientId: string) =>
      identity.join({
        issuer: FakeConnect.ISSUER,
        clientId,
        clientSecret: FakeConnect.CLIENT_SECRET,
        addresses: [SECOND_ADDRESS],
      });

    yield* rejoin(FakeConnect.CLIENT_ID);
    assert.strictEqual(yield* countSignIns, 1);
    assert.isTrue(yield* isLive(sessionId));
    assert.isNull(yield* identity.leftOf(sessionId));

    yield* rejoin(FakeConnect.OTHER_CLIENT_ID);
    assert.strictEqual(yield* countSignIns, 0);
    assert.isFalse(yield* isLive(sessionId));
    // AC66, AC72: a switch is a leave, so the device is told which J5 Connect it left.
    assert.deepStrictEqual(yield* identity.leftOf(sessionId), {
      host: new URL(FakeConnect.ISSUER).host,
    });
  }).pipe(Effect.provide(makeLayer())),
);

it.effect(
  "leaving clears bindings and requests and ends every sign-in session but the asker's",
  () =>
    Effect.gen(function* () {
      const identity = yield* Identity.Identity;
      const people = yield* PersonAccess.PersonAccess;
      yield* joined;
      const adaId = yield* grantAda;
      const { sessionId } = yield* pairedBrowser("ada");
      const asker = (yield* pairedBrowser("ada")).sessionId;
      // Signed out before the leave, so the leave didn't end it and it isn't told.
      const endedBefore = (yield* pairedBrowser("ada")).sessionId;
      yield* (yield* SessionStore.SessionStore).revoke(endedBefore);
      // Ended for renewal by a level change while offline, so it could still renew until the leave.
      const awaitingRenewal = (yield* pairedBrowser("ada")).sessionId;
      yield* (yield* SessionStore.SessionStore).revoke(awaitingRenewal);
      yield* (yield* SqlClient.SqlClient)`
        UPDATE j5_a2a_person_session SET renew_pending_since = '2026-01-01T00:00:00.000Z'
        WHERE session_id = ${awaitingRenewal}
      `;
      yield* addUser("grace", "Grace");
      yield* signIn("grace");
      // J5 Connect AC7, admin-ux item 9: the Leave dialog knows this device signed in.
      assert.isTrue((yield* identity.state(asker)).thisDeviceSignedIn);
      assert.isFalse((yield* identity.state(asker)).left);
      // AC7: the CLI's warning names who is signed out, and what else ends.
      assert.deepStrictEqual(yield* identity.leaveWarning, {
        warning: {
          host: new URL(FakeConnect.ISSUER).host,
          issuer: FakeConnect.ISSUER,
          clientId: FakeConnect.CLIENT_ID,
          signedOut: [{ name: "Ada", email: "ada@example.test" }],
          waiting: 1,
          invitations: 0,
        },
      });

      yield* identity.leave(asker);
      // AC72: the device that was signed out can be told why; the one that left was not.
      assert.deepStrictEqual(yield* identity.leftOf(sessionId), {
        host: new URL(FakeConnect.ISSUER).host,
      });
      assert.isNull(yield* identity.leftOf(asker));
      assert.isNull(yield* identity.leftOf(endedBefore));
      assert.deepStrictEqual(yield* identity.leftOf(awaitingRenewal), {
        host: new URL(FakeConnect.ISSUER).host,
      });
      assert.deepStrictEqual(yield* identity.leaveWarning, { warning: null });
      assert.isFalse(yield* isLive(sessionId));
      // The device that left stays, as a plain device of its person's, tied to no sign-in.
      assert.isTrue(yield* isLive(asker));
      const reach = yield* people.sessionReach({ sessionId: asker, subject: "j5:link" });
      assert.strictEqual(reach.kind === "person" ? reach.person.personId : null, adaId);
      assert.isFalse((yield* identity.state(asker)).thisDeviceSignedIn);
      assert.deepStrictEqual(yield* identity.state(null), {
        connect: null,
        door: "links",
        requests: [],
        joinRefused: null,
        thisDeviceSignedIn: false,
        policy: { kind: "owner-chooses" },
        leftByPolicy: null,
        // AC73: People still says nobody has a sign-in, as it would not had the server never joined.
        left: true,
      });
      // Their own row says so too.
      assert.deepStrictEqual(yield* identity.ownSignIn({ sessionId: asker, subject: "j5:link" }), {
        connect: null,
        account: null,
        left: true,
      });
      assert.strictEqual(yield* countSignIns, 0);
      assert.isNull((yield* identity.describe(SECOND_ADDRESS)).signIn);
      // The person stays, with what they reach; only sign-in is gone.
      assert.isNotNull(yield* people.readPerson(adaId));
      const notJoined = yield* Effect.flip(
        identity.startSignIn({ origin: "http://localhost:3773", appScheme: null }),
      );
      assert.strictEqual(notJoined._tag, "IdentityNotJoinedError");
    }).pipe(Effect.provide(makeLayer())),
);

const COMPANY_ISSUER = "https://connect.company.test";
const policyWith = (j5Connect: string): ManagedPolicyDocument => ({
  schemaVersion: 1,
  organization: "Example Corp",
  limits: { j5Connect },
});

it.effect("a managed policy decides which J5 Connect the server may join (AC46 to AC48)", () =>
  Effect.gen(function* () {
    const cases = [
      {
        policy: policyWith(COMPANY_ISSUER),
        kind: "locked",
        refusal: `Example Corp's policy allows only the J5 Connect at ${COMPANY_ISSUER}, not ${FakeConnect.ISSUER}.`,
      },
      {
        policy: policyWith("disabled"),
        kind: "disabled",
        refusal: "Example Corp's policy turned off J5 Connect.",
      },
      { policy: policyWith(FakeConnect.ISSUER), kind: "locked", refusal: null },
      { policy: undefined, kind: "owner-chooses", refusal: null },
    ] as const;
    for (const { policy, kind, refusal } of cases) {
      yield* Effect.gen(function* () {
        const identity = yield* Identity.Identity;
        assert.strictEqual((yield* identity.state(null)).policy.kind, kind);
        if (refusal === null) {
          yield* joined;
          return;
        }
        // Joining by hand, and by signing in before the browser leaves for the J5 Connect.
        const refusals = [
          yield* Effect.flip(
            identity.join({
              issuer: FakeConnect.ISSUER,
              clientId: FakeConnect.CLIENT_ID,
              clientSecret: FakeConnect.CLIENT_SECRET,
              addresses: [],
            }),
          ),
          yield* Effect.flip(
            identity.startJoin({
              issuer: FakeConnect.ISSUER,
              returnAddress: SECOND_ADDRESS,
              addresses: [],
              personId: null,
              sessionId: null,
            }),
          ),
        ];
        for (const refused of refusals) {
          assert.strictEqual(refused._tag, "J5ConnectPolicyRefusedError");
          assert.strictEqual(refused.message, refusal);
        }
        assert.isNull((yield* identity.state(null)).connect);
      }).pipe(Effect.provide(makeLayer(policy)));
    }
  }),
);

/** The server starting again over the same database, under `policy`, as it composes sign-in. */
const startUnder = (policy?: ManagedPolicyDocument) =>
  Layer.build(
    Identity.confirmationLayer.pipe(
      Layer.provideMerge(Layer.fresh(Identity.layer)),
      Layer.provide(ManagedPolicy.layerTest(policy)),
    ),
  ).pipe(Effect.map((context) => Context.get(context, Identity.Identity)));

it.effect("the next start or join ends what a leave that stopped part way left", () =>
  Effect.gen(function* () {
    for (const recovery of ["start", "join"] as const) {
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        yield* joined;
        yield* grantAda;
        const { sessionId } = yield* pairedBrowser("ada");
        // A leave commits before it ends sessions and drops the secret; here it stopped right after.
        yield* sql`DELETE FROM j5_identity_connect`;
        assert.isTrue(yield* isLive(sessionId));
        if (recovery === "start") {
          yield* startUnder();
          assert.isTrue(Option.isNone(yield* secrets.get("j5-connect-client-secret")));
        } else {
          const identity = yield* Identity.Identity;
          yield* identity.join({
            issuer: FakeConnect.ISSUER,
            clientId: FakeConnect.CLIENT_ID,
            clientSecret: FakeConnect.CLIENT_SECRET,
            addresses: [SECOND_ADDRESS],
          });
        }
        assert.isFalse(yield* isLive(sessionId), recovery);
      }).pipe(Effect.scoped, Effect.provide(makeLayer()));
    }
  }),
);

it.effect("a join on its way back across a restart under a new policy claims nothing", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const owner = yield* person("Owner", [{ scope: { kind: "server" }, level: "owner" }]);
    yield* addUser("ada", "Ada");
    const back = yield* registeredAs(
      yield* identity.startJoin({
        issuer: FakeConnect.ISSUER,
        returnAddress: SECOND_ADDRESS,
        addresses: [],
        personId: owner.personId,
        sessionId: null,
      }),
      "ada",
    );
    const disabled = yield* startUnder(policyWith("disabled"));
    const refused = yield* Effect.flip(disabled.completeJoin(back));
    assert.strictEqual(refused._tag, "J5ConnectPolicyRefusedError");
    // Refused before the claim: the registration is still there to claim once allowed again.
    const step = yield* (yield* startUnder()).completeJoin(back);
    assert.strictEqual(step.kind, "sign-in");
  }).pipe(Effect.scoped, Effect.provide(makeLayer())),
);

it.effect("a server started under a policy that disallows its J5 Connect leaves it (AC49)", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* joined;
    yield* grantAda;
    const { sessionId } = yield* pairedBrowser("ada");
    yield* addUser("grace", "Grace");
    yield* signIn("grace");

    // The server restarts under a policy that names the company's J5 Connect.
    const restarted = yield* startUnder(policyWith(COMPANY_ISSUER));
    assert.isFalse(yield* isLive(sessionId));
    const state = yield* restarted.state(null);
    assert.deepStrictEqual(
      { ...state, leftByPolicy: state.leftByPolicy?.host },
      {
        connect: null,
        door: "links",
        requests: [],
        joinRefused: null,
        thisDeviceSignedIn: false,
        policy: { kind: "locked", issuer: COMPANY_ISSUER, host: "connect.company.test" },
        leftByPolicy: "connect.example.test",
        left: true,
      },
    );
    assert.strictEqual(yield* countSignIns, 0);

    // Once the policy allows it again, there is no reason left to show; the next join clears it.
    const unmanaged = yield* startUnder();
    assert.isNull((yield* unmanaged.state(null)).leftByPolicy);
    yield* unmanaged.join({
      issuer: FakeConnect.ISSUER,
      clientId: FakeConnect.CLIENT_ID,
      clientSecret: FakeConnect.CLIENT_SECRET,
      addresses: [SECOND_ADDRESS],
    });
    assert.deepStrictEqual(yield* sql`SELECT * FROM j5_identity_policy_leave`, []);
  }).pipe(Effect.scoped, Effect.provide(makeLayer())),
);

it.effect("the confirmation runs once at start and then each hour", () =>
  Effect.gen(function* () {
    const runs = yield* Queue.unbounded<number>();
    let count = 0;
    const counting = Layer.mock(Identity.Identity)({
      leaveAtStartup: Effect.void,
      confirmAll: Effect.suspend(() => Queue.offer(runs, ++count)).pipe(Effect.asVoid),
    });
    yield* Effect.gen(function* () {
      assert.strictEqual(yield* Queue.take(runs), 1);
      yield* TestClock.adjust("59 minutes");
      assert.strictEqual(yield* Queue.size(runs), 0);
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(yield* Queue.take(runs), 2);
      yield* TestClock.adjust("1 hour");
      assert.strictEqual(yield* Queue.take(runs), 3);
    }).pipe(Effect.provide(Identity.confirmationLayer.pipe(Layer.provide(counting))));
  }),
);

/** The first owner's desktop app, named, as an Owner shares from. */
const namedOwnerDesktop = Effect.gen(function* () {
  const people = yield* PersonAccess.PersonAccess;
  const owner = yield* people.firstOwner;
  if (owner.displayName === null) {
    yield* people.setName({ personId: owner.personId, displayName: "Jackson" });
  }
  return { sessionId: "session:owner" as AuthSessionId, subject: "desktop-bootstrap" };
});

/** Starts a sign-in with an invitation, as its page does; finish it with `identity.completeSignIn`. */
const startedWithInvitation = Effect.fn("test.startedWithInvitation")(function* (
  token: string,
  subject: string,
) {
  const identity = yield* Identity.Identity;
  const connect = yield* FakeConnect.FakeConnect;
  const origin = yield* firstOrigin;
  const url = yield* identity.startInvitationSignIn({ token, origin });
  const state = new URL(url).searchParams.get("state")!;
  // A failure on the way back goes to the invitation's own page.
  assert.isTrue((yield* identity.signInStarted(state))?.invitation);
  return { origin, state, code: connect.signIn(url, subject) };
});

const signInWithInvitation = Effect.fn("test.signInWithInvitation")(function* (
  token: string,
  subject: string,
) {
  const identity = yield* Identity.Identity;
  return yield* identity.completeSignIn(yield* startedWithInvitation(token, subject));
});

const levelsOf = Effect.fn("test.levelsOf")(function* (name: string) {
  const people = yield* PersonAccess.PersonAccess;
  const found = (yield* people.listPeople).find((record) => record.person.displayName === name);
  return found === undefined ? null : found.levels.map((held) => [held.scope.kind, held.level]);
});

// J5 Connect AC21, AC103, AC111; People and access AC53, AC68. The ways in themselves are walked
// in `WaysIn.integration.test.ts`; this is the race between two new accounts.
it.effect("an invitation for one person goes to the first new account to finish signing in", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const links = yield* Links;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const owner = yield* namedOwnerDesktop;
    yield* joined;
    yield* addUser("linus", "Linus Torvalds");
    yield* addUser("grace", "Grace Hopper");
    const invitation = yield* links.create(owner, {
      kind: "invite",
      scope: { kind: "server" },
      level: "collaborator",
      use: "one",
      name: "Sam, design",
    });
    // The label is the Owner's alone: it names no one, and the invited person never sees it.
    assert.strictEqual(invitation.label, "Sam, design");
    assert.isNull(invitation.personName);
    assert.isNull((yield* links.describe(invitation.token, null)).description.personName);

    // Grace starts first, but Linus finishes first: Grace is told it was used.
    const graceStarted = yield* startedWithInvitation(invitation.token, "grace");
    const linus = yield* signInWithInvitation(invitation.token, "linus");
    if (linus.kind !== "pair") return assert.fail(linus.kind);
    assert.deepStrictEqual(yield* identity.completeSignIn(graceStarted), {
      kind: "invitation-used",
      email: "grace@example.test",
    });
    yield* auth.createBrowserSession(linus.credential, requestMetadata);
    // Named by the account, never by the label.
    assert.deepStrictEqual(yield* levelsOf("Linus Torvalds"), [["server", "collaborator"]]);
    assert.isNull(yield* levelsOf("Sam, design"));
    assert.isNull(yield* levelsOf("Grace Hopper"));
  }).pipe(Effect.provide(makeLayer())),
);

// J5 Connect AC7, AC21, AC23; People and access AC39.
it.effect("an invitation ends when revoked, when what it opens is gone, or on leaving", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const links = yield* Links;
    const sql = yield* SqlClient.SqlClient;
    const owner = yield* namedOwnerDesktop;
    yield* joined;
    yield* grantAda;
    yield* addUser("linus", "Linus");

    // Revoked while a sign-in with it is under way: ended for an account that is no one's;
    // someone already here just signs in as themselves (AC21, AC57).
    const forLinus = yield* links.create(owner, {
      kind: "invite",
      scope: { kind: "server" },
      level: "viewer",
      use: "one",
      name: "Linus",
    });
    const adaStarted = yield* startedWithInvitation(forLinus.token, "ada");
    const linusStarted = yield* startedWithInvitation(forLinus.token, "linus");
    yield* links.revoke(forLinus.linkId);
    assert.strictEqual((yield* identity.completeSignIn(adaStarted)).kind, "invitation-here");
    for (const started of [linusStarted]) {
      assert.deepStrictEqual(yield* identity.completeSignIn(started), {
        kind: "invitation-ended",
      });
    }
    assert.isNull(yield* levelsOf("Linus"));

    // Revoked after it let someone in, before their browser paired: the pairing is the
    // sign-in's, so it still works (AC57).
    const forRoom = yield* links.create(owner, {
      kind: "invite",
      scope: { kind: "server" },
      level: "viewer",
      use: "many",
      name: null,
    });
    yield* addUser("nora", "Nora");
    const nora = yield* signInWithInvitation(forRoom.token, "nora");
    if (nora.kind !== "pair") return assert.fail(nora.kind);
    yield* links.revoke(forRoom.linkId);
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    yield* auth.createBrowserSession(nora.credential, requestMetadata);

    // A thread deleted since: nobody joins it.
    const room = yield* thread("thread:gone");
    const toRoom = yield* links.create(owner, {
      kind: "invite",
      scope: { kind: "thread", threadId: room },
      level: "viewer",
      use: "one",
      name: "Linus",
    });
    const started = yield* startedWithInvitation(toRoom.token, "linus");
    yield* sql`
      UPDATE orchestration_v2_projection_threads SET deleted_at = '2026-01-01T00:00:00.000Z'
      WHERE thread_id = ${room}
    `;
    assert.deepStrictEqual(yield* identity.completeSignIn(started), { kind: "invitation-ended" });
    assert.isNull(yield* levelsOf("Linus"));
  }).pipe(Effect.provide(makeLayer())),
);

// J5 Connect AC7, AC23; People and access AC39.
it.effect("leaving ends every invitation, and makes no more", () =>
  Effect.gen(function* () {
    const identity = yield* Identity.Identity;
    const links = yield* Links;
    const owner = yield* namedOwnerDesktop;
    const forMany = {
      kind: "invite" as const,
      scope: { kind: "server" as const },
      level: "viewer" as const,
      use: "many" as const,
      name: null,
    };
    yield* joined;
    const invitation = yield* links.create(owner, forMany);
    yield* addUser("grace", "Grace");
    const graceStarted = yield* startedWithInvitation(invitation.token, "grace");

    yield* identity.leave(null);
    assert.strictEqual(
      (yield* Effect.flip(links.describe(invitation.token, null)))._tag,
      "InvitationEndedError",
    );
    assert.isFalse((yield* links.list).some((link) => link.linkId === invitation.linkId));
    assert.strictEqual(
      (yield* Effect.flip(identity.completeSignIn(graceStarted)))._tag,
      "SignInExpiredError",
    );
    // One asked for from a dialog that still showed the server joined is refused.
    assert.strictEqual(
      (yield* Effect.flip(links.create(owner, forMany)))._tag,
      "SharingNeedsJ5ConnectError",
    );
  }).pipe(Effect.provide(makeLayer())),
);
