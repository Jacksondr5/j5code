import { assert, describe, it } from "@effect/vitest";
import { AuthAccessWriteScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import {
  J5_ACCESS_WS_METHODS,
  J5_CLIENT_READ_WS_METHODS,
  J5_IDENTITY_SIGN_IN_PATH,
  J5_IDENTITY_WS_METHODS,
  J5_SIGN_IN_APP_PARAM,
  J5_SIGN_IN_CLIENT_PARAM,
  J5_SIGN_IN_DESKTOP_CLIENT,
  J5_PEOPLE_WS_METHODS,
  appPairingLink,
  LEVEL_PERMISSIONS,
  type PersonScope,
} from "@t3tools/contracts/j5";
import { readPairingAppLink, resolveRemotePairingTarget } from "@t3tools/shared/remote";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import { type Device, makeDevice } from "../test-support/deviceClient.ts";
import { startServer, type TestServer } from "../test-support/serverHarness.ts";
import { CALLBACK_REPEAT_WINDOW } from "./callbackReplay.ts";
import { SUSPENDED_DIAGNOSTIC } from "./suspension.ts";
import * as FakeConnect from "./test-support/fakeConnect.ts";

/**
 * The ways into a server, walked over HTTP and the WebSocket as a client walks them, against the
 * server's real routes and a J5 Connect in-process.
 */

/** What the server says a device reaches, asked over its socket. */
const reach = (device: Device) =>
  device.call((rpc) => rpc[J5_ACCESS_WS_METHODS.getConnectionAccess]({}));

/** The levels a device's person holds; none when it is no one's. */
const levelsOf = (device: Device) =>
  reach(device).pipe(Effect.map((reached) => (reached.kind === "person" ? reached.levels : [])));

/** The server's first owner, on the device they paired with the link the server printed. */
const firstOwnerDevice = Effect.fn("test.firstOwnerDevice")(function* (server: TestServer) {
  const device = makeDevice(server);
  yield* device.pair(yield* server.startupCredential);
  return device;
});

type Level = "viewer" | "collaborator" | "owner";

/** The requests waiting for an Owner, as `owner` sees them. */
const waiting = (owner: Device) =>
  owner
    .call((rpc) => rpc[J5_IDENTITY_WS_METHODS.getIdentity]({}))
    .pipe(Effect.map(({ requests }) => requests));

/** `subject` signs in on `device`, from `app`'s system browser if given, and waits; the ticket. */
const waitAs = Effect.fn("test.waitAs")(function* (device: Device, subject: string, app?: string) {
  const landing = yield* device.signInAs(subject, app);
  if (landing.kind !== "sign-in" || landing.outcome !== "waiting" || landing.ticket === null) {
    return yield* Effect.die(new Error(`expected to wait, got ${JSON.stringify(landing)}`));
  }
  return landing.ticket;
});

/**
 * `owner` lets `subject`'s waiting account in at `level` on `scope`, naming no one: the account
 * names them (People and access AC55). The new person's ID.
 */
const grantFrom = Effect.fn("test.grantFrom")(function* (
  owner: Device,
  subject: string,
  level: Level,
  scope: PersonScope = { kind: "server" },
) {
  const request = (yield* waiting(owner)).find(
    (entry) => entry.email === `${subject}@example.test`,
  );
  if (request === undefined) return yield* Effect.die(new Error(`${subject} is not waiting`));
  const { personId } = yield* owner.call((rpc) =>
    rpc[J5_IDENTITY_WS_METHODS.grant]({ accountId: request.accountId, scope, level }),
  );
  return personId;
});

/** `subject` signs in, waits, and an Owner lets them in from `owner` at `level` on `scope`. */
const letIn = Effect.fn("test.letIn")(function* (
  server: TestServer,
  owner: Device,
  subject: string,
  name: string,
  level: Level,
  scope: PersonScope = { kind: "server" },
) {
  server.addAccount(subject, name);
  const device = makeDevice(server);
  const ticket = yield* waitAs(device, subject);
  assert.strictEqual((yield* device.requestStatus(ticket)).kind, "waiting");
  const personId = yield* grantFrom(owner, subject, level, scope);

  // The waiting page reads its request again and is given the way in.
  const status = yield* device.requestStatus(ticket);
  if (status.kind !== "let-in") return yield* Effect.die(new Error(status.kind));
  return { device, personId, scopes: yield* device.pair(status.credential) };
});

/** `subject`, whose account is already a person's, signs in on a new device and is paired. */
const signedIn = Effect.fn("test.signedIn")(function* (
  server: TestServer,
  subject: string,
  as: "browser" | "app" = "browser",
) {
  const device = makeDevice(server, as);
  const landing = yield* device.signInAs(subject);
  if (landing.kind !== "credential") return yield* Effect.die(new Error(JSON.stringify(landing)));
  return { device, scopes: yield* device.pair(landing.credential) };
});

/** Adds `subject`'s account to the person `device` is, from Settings › People (AC50). */
const addSignIn = Effect.fn("test.addSignIn")(function* (
  server: TestServer,
  device: Device,
  subject: string,
) {
  const { authorizationUrl } = yield* device.call((rpc) =>
    rpc[J5_IDENTITY_WS_METHODS.startAddSignIn]({
      returnAddress: `${server.origin}/settings/people`,
    }),
  );
  return yield* device.returnFrom(authorizationUrl, subject);
});

/** A device of someone already on the server with no sign-in, as before the server joined. */
const pairedWithNoSignIn = Effect.fn("test.pairedWithNoSignIn")(function* (
  server: TestServer,
  owner: Device,
  name: string,
) {
  // The startup link's dialog asks the first owner's name before they share.
  yield* owner.call((rpc) => rpc[J5_ACCESS_WS_METHODS.setFirstOwnerName]({ name: "Root" }));
  const device = makeDevice(server);
  yield* device.pair(yield* server.oldLinkCredential({ name, level: "collaborator" }));
  return device;
});

/** The person `device` is paired as. */
const personOf = Effect.fn("test.personOf")(function* (device: Device) {
  const reached = yield* reach(device);
  if (reached.kind !== "person") return yield* Effect.die(new Error(reached.kind));
  return reached;
});

/** A desktop app paired from the `j5code://pair` link a sign-in handed back to it. */
const pairedFromAppLink = Effect.fn("test.pairedFromAppLink")(function* (
  server: TestServer,
  link: string,
) {
  // Read as the desktop app reads a pairing link it is opened with.
  assert.strictEqual(new URL(link).protocol, "j5code:");
  const pairingUrl = readPairingAppLink(link);
  if (pairingUrl === null) return assert.fail(`the app would not open ${link}`);
  const target = resolveRemotePairingTarget({ pairingUrl });
  assert.strictEqual(new URL(target.httpBaseUrl).origin, server.origin);
  const desktop = makeDevice(server, "app");
  yield* desktop.pair(target.credential);
  return desktop;
});

/** When J5 Connect last confirmed `personId`'s account, as `owner`'s People page shows it. */
const lastConfirmed = Effect.fn("test.lastConfirmed")(function* (owner: Device, personId: string) {
  const { people } = yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.listPeople]({}));
  const at = people.find((entry) => entry.personId === personId)?.signIn?.lastConfirmedAt;
  return at ? DateTime.toEpochMillis(at) : null;
});

/**
 * Whether `device` still gets in: its session holds and its socket opens, or it is signed out and
 * its socket refused with 401. Anything between fails the test.
 */
const getsIn = Effect.fn("test.getsIn")(function* (device: Device) {
  const socket = yield* device.openSocket;
  const authenticated = (yield* device.session).authenticated;
  if (!authenticated) assert.deepStrictEqual(socket, { kind: "refused", status: 401 });
  else assert.strictEqual(socket.kind, "open");
  return authenticated;
});

/**
 * The J5 Connect usage events `server` recorded since `from`, as event and properties. None of
 * them says who anyone is: no name, email, issuer, account or person (AC55).
 */
const connectEvents = (server: TestServer, from = 0) => {
  const events = server.connectEvents().slice(from);
  const sent = JSON.stringify(events);
  for (const identifying of ["@", "example.test", new URL(FakeConnect.ISSUER).host, "account:"]) {
    assert.notInclude(sent, identifying);
  }
  return events.map(({ event, properties }) => [event, properties] as const);
};

describe("J5 Connect S32: an Owner joins J5 Connect by signing in", () => {
  it.effect(
    "AC2, AC3, AC12; P&A AC58: joined, the Owner named by the account, their next devices them",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        const owner = yield* firstOwnerDevice(server);
        const ownerReach = yield* reach(owner);
        if (ownerReach.kind !== "person") return assert.fail(ownerReach.kind);
        assert.isTrue(ownerReach.firstOwner);
        // The name the user gave as the server's first owner (S1, S6).
        yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.renameSelf]({ name: "Root" }));
        server.addAccount("ada", "Ada Lovelace");
        // AC54: the daily count goes from a server not yet joined too.
        yield* server.countPeople;

        // Settings asks the server to join, then the browser registers the server at J5 Connect and
        // signs Ada in there.
        const { authorizationUrl } = yield* owner.call((rpc) =>
          rpc[J5_IDENTITY_WS_METHODS.startJoin]({
            issuer: FakeConnect.ISSUER,
            returnAddress: server.origin,
          }),
        );
        const signInAtConnect = yield* owner.returnFromRegistration(authorizationUrl, "ada");
        if (typeof signInAtConnect !== "string") return assert.fail(signInAtConnect.kind);
        assert.strictEqual(new URL(signInAtConnect).origin, FakeConnect.ISSUER);
        assert.deepStrictEqual(yield* owner.returnFrom(signInAtConnect, "ada"), {
          kind: "join",
          outcome: "joined",
        });
        // P&A AC58: the account's name replaces the local name the user gave, and the first
        // owner's name question can't change it back (AC59).
        assert.strictEqual((yield* personOf(owner)).name, "Ada Lovelace");
        const renamed = yield* Effect.flip(
          owner.call((rpc) => rpc[J5_ACCESS_WS_METHODS.setFirstOwnerName]({ name: "Root" })),
        );
        assert.strictEqual(
          renamed._tag === "J5ActionError" && renamed.code,
          "PersonNamedByAccountError",
        );

        // AC3, AC12: a new browser and a new app sign in as Ada, and are the first owner, never
        // waiting, with Manage access.
        for (const as of ["browser", "app"] as const) {
          const device = makeDevice(server, as);
          const landing = yield* device.signInAs("ada");
          if (landing.kind !== "credential") return assert.fail(JSON.stringify(landing));
          const scopes: ReadonlyArray<string> = yield* device.pair(landing.credential);
          assert.isTrue(scopes.includes(AuthAccessWriteScope), as);
          const reached = yield* reach(device);
          if (reached.kind !== "person") return assert.fail(reached.kind);
          assert.strictEqual(reached.personId, ownerReach.personId, as);
          assert.isTrue(reached.owner, as);
        }

        // AC66: the Owner leaves.
        yield* server.countPeople;
        yield* owner.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.leave]({}));

        // AC53, AC54: joining, each sign-in and leaving, recording only a company's J5 Connect.
        const pairs = [
          ["j5.connect.sign_in_started", { purpose: "pair", invitation: false }],
          ["j5.connect.sign_in_finished", { purpose: "pair", invitation: false, outcome: "pair" }],
        ] as const;
        assert.deepStrictEqual(connectEvents(server), [
          ["j5.connect.people", { people: 1, withAccount: 0, withoutAccount: 1, connect: "none" }],
          ["j5.connect.joined", { connect: "company" }],
          ["j5.connect.sign_in_started", { purpose: "join", invitation: false }],
          [
            "j5.connect.sign_in_finished",
            { purpose: "join", invitation: false, outcome: "joined" },
          ],
          ...pairs,
          ...pairs,
          [
            "j5.connect.people",
            { people: 1, withAccount: 1, withoutAccount: 0, connect: "company" },
          ],
          ["j5.connect.left", { connect: "company" }],
        ]);
        // AC55: the account's name never leaves the server either.
        assert.notInclude(JSON.stringify(server.connectEvents()), "Lovelace");
      }),
  );

  it.effect(
    "the ways back to the server answer a repeat load for a minute, as a link-scanning proxy makes",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        const owner = yield* firstOwnerDevice(server);
        server.addAccount("ada", "Ada Lovelace");
        const { authorizationUrl } = yield* owner.call((rpc) =>
          rpc[J5_IDENTITY_WS_METHODS.startJoin]({
            issuer: FakeConnect.ISSUER,
            returnAddress: server.origin,
          }),
        );
        // The return from registering, then the join's sign-in, each loaded twice.
        const registered = server.connect.register(authorizationUrl, "ada");
        const toSignIn = yield* owner.load(registered);
        if (toSignIn.kind !== "elsewhere") return assert.fail(JSON.stringify(toSignIn));
        assert.deepStrictEqual(yield* owner.load(registered), toSignIn);
        const joinSignedIn = yield* owner.callbackFrom(toSignIn.location, "ada");
        const joined = { kind: "join", outcome: "joined" } as const;
        assert.deepStrictEqual(yield* owner.load(joinSignedIn), joined);
        assert.deepStrictEqual(yield* owner.load(joinSignedIn), joined);

        // A new browser's sign-in: both loads carry the same credential, and it pairs.
        const browser = makeDevice(server);
        const toConnect = yield* browser.load(`${server.origin}${J5_IDENTITY_SIGN_IN_PATH}`);
        if (toConnect.kind !== "elsewhere") return assert.fail(JSON.stringify(toConnect));
        const signedIn = yield* browser.callbackFrom(toConnect.location, "ada");
        const landing = yield* browser.load(signedIn);
        if (landing.kind !== "credential") return assert.fail(JSON.stringify(landing));
        assert.deepStrictEqual(yield* browser.load(signedIn), landing);
        yield* browser.pair(landing.credential);

        // The desktop app's system browser: both loads land on the same page, with the same link.
        const systemBrowser = makeDevice(server);
        const fromDesktop = new URL(`${server.origin}${J5_IDENTITY_SIGN_IN_PATH}`);
        fromDesktop.searchParams.set(J5_SIGN_IN_APP_PARAM, "j5code");
        fromDesktop.searchParams.set(J5_SIGN_IN_CLIENT_PARAM, J5_SIGN_IN_DESKTOP_CLIENT);
        const toConnectFromDesktop = yield* systemBrowser.load(fromDesktop.toString());
        if (toConnectFromDesktop.kind !== "elsewhere") {
          return assert.fail(JSON.stringify(toConnectFromDesktop));
        }
        const desktopSignedIn = yield* systemBrowser.callbackFrom(
          toConnectFromDesktop.location,
          "ada",
        );
        const openApp = yield* systemBrowser.load(desktopSignedIn);
        if (openApp.kind !== "open-app" || openApp.pairingUrl === null) {
          return assert.fail(JSON.stringify(openApp));
        }
        assert.deepStrictEqual(yield* systemBrowser.load(desktopSignedIn), openApp);

        // A minute on, each is spent.
        yield* TestClock.adjust(CALLBACK_REPEAT_WINDOW);
        assert.deepStrictEqual(yield* browser.load(signedIn), {
          kind: "sign-in",
          outcome: "failed",
          ticket: null,
        });
        assert.deepStrictEqual(yield* owner.load(joinSignedIn), {
          kind: "sign-in",
          outcome: "failed",
          ticket: null,
        });
        assert.deepStrictEqual(yield* owner.load(registered), { kind: "join", outcome: "failed" });
        assert.deepStrictEqual(yield* systemBrowser.load(desktopSignedIn), {
          kind: "sign-in",
          outcome: "failed",
          ticket: null,
        });
      }),
  );
});

describe("J5 Connect usage data", () => {
  it.effect(
    "AC53: a sign-in cancelled at J5 Connect is counted once, however often it returns",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        yield* server.joinFromCli;
        const landing = yield* makeDevice(server).cancelSignIn(2);
        assert.strictEqual(landing.kind === "sign-in" && landing.outcome, "failed");
        assert.deepStrictEqual(connectEvents(server).slice(-2), [
          ["j5.connect.sign_in_started", { purpose: "pair", invitation: false }],
          ["j5.connect.sign_in_failed", { stage: "j5-connect", reason: "cancelled" }],
        ]);
        // Any other error is J5 Connect failing, not the person cancelling.
        yield* makeDevice(server).cancelSignIn(1, "temporarily_unavailable");
        assert.deepStrictEqual(connectEvents(server).at(-1), [
          "j5.connect.sign_in_failed",
          { stage: "j5-connect", reason: "j5-connect" },
        ]);
      }),
  );

  it.effect("AC53: adding the same sign-in from two tabs counts it once", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.joinFromCli;
      const owner = yield* firstOwnerDevice(server);
      server.addAccount("root", "Root");
      const startTab = owner.call((rpc) =>
        rpc[J5_IDENTITY_WS_METHODS.startAddSignIn]({
          returnAddress: `${server.origin}/settings/people`,
        }),
      );
      const tabs = [yield* startTab, yield* startTab];
      for (const tab of tabs) {
        assert.deepStrictEqual(yield* owner.returnFrom(tab.authorizationUrl, "root"), {
          kind: "add-sign-in",
          outcome: "added",
        });
      }
      const added = connectEvents(server).filter(([event]) => event === "j5.connect.sign_in_added");
      assert.lengthOf(added, 1);
    }),
  );
});

describe("J5 Connect S15: a new account waits, and an Owner lets them in as a Viewer", () => {
  it.effect("AC15, AC16: the waiting device is let in with a Viewer's permission alone", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.joinFromCli;
      const owner = yield* firstOwnerDevice(server);

      const grace = yield* letIn(server, owner, "grace", "Grace", "viewer");
      assert.deepStrictEqual(grace.scopes, [AuthOrchestrationReadScope]);
      const reached = yield* reach(grace.device);
      if (reached.kind !== "person") return assert.fail(reached.kind);
      assert.strictEqual(reached.name, "Grace");
      assert.deepStrictEqual(reached.levels, [{ scope: { kind: "server" }, level: "viewer" }]);
      assert.isFalse(reached.wide);
      assert.isFalse(reached.owner);

      // An Owner's read is refused.
      const refused = yield* Effect.flip(
        grace.device.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.getIdentity]({})),
      );
      assert.strictEqual(refused._tag, "EnvironmentAuthorizationError");

      // AC53, AC54: the request and its letting in are counted, and Grace now has an account.
      yield* server.countPeople;
      assert.deepStrictEqual(connectEvents(server), [
        ["j5.connect.joined", { connect: "company" }],
        ["j5.connect.sign_in_started", { purpose: "pair", invitation: false }],
        ["j5.connect.sign_in_finished", { purpose: "pair", invitation: false, outcome: "waiting" }],
        ["j5.connect.request_let_in", { level: "viewer", scope: "server" }],
        ["j5.connect.people", { people: 2, withAccount: 1, withoutAccount: 1, connect: "company" }],
      ]);
    }),
  );

  it.effect("P&A AC55: an account with only a username is named by it wherever it's shown", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.joinFromCli;
      const owner = yield* firstOwnerDevice(server);
      server.connect.users.set("kai", {
        email: "kai@example.test",
        emailVerified: false,
        username: "kai_n",
        active: true,
      });
      const device = makeDevice(server);
      const ticket = yield* waitAs(device, "kai");

      // The Owner's request and Let in name Kai by the username.
      const [request] = yield* waiting(owner);
      assert.strictEqual(request?.name, "kai_n");
      const { personId } = yield* owner.call((rpc) =>
        rpc[J5_IDENTITY_WS_METHODS.grant]({
          accountId: request!.accountId,
          scope: { kind: "server" },
          level: "viewer",
        }),
      );
      const status = yield* device.requestStatus(ticket);
      if (status.kind !== "let-in") return assert.fail(status.kind);
      yield* device.pair(status.credential);

      // People and Kai's own sign-in show the same name.
      const { people } = yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.listPeople]({}));
      const kai = people.find((entry) => entry.personId === personId);
      assert.strictEqual(kai?.name, "kai_n");
      assert.strictEqual(kai?.signIn?.name, "kai_n");
      const own = yield* device.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.getOwnSignIn]({}));
      assert.deepStrictEqual(own.account, { email: null, name: "kai_n" });
    }),
  );
});

describe("J5 Connect S27: a suspended person's paired device is refused", () => {
  it.effect("AC27, AC31, AC56: every device of theirs is refused but the server's own", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.joinFromCli;
      const owner = yield* firstOwnerDevice(server);
      // The first owner adds a sign-in to themselves, and signs a laptop in with it (AC50).
      server.addAccount("root", "Root");
      assert.deepStrictEqual(yield* addSignIn(server, owner, "root"), {
        kind: "add-sign-in",
        outcome: "added",
      });
      // AC53: adding a sign-in to yourself is counted.
      assert.deepStrictEqual(connectEvents(server).slice(-3), [
        ["j5.connect.sign_in_started", { purpose: "attach", invitation: false }],
        ["j5.connect.sign_in_finished", { purpose: "attach", invitation: false, outcome: "added" }],
        ["j5.connect.sign_in_added", {}],
      ]);
      const laptop = makeDevice(server);
      const signedIn = yield* laptop.signInAs("root");
      if (signedIn.kind !== "credential") return assert.fail(JSON.stringify(signedIn));
      yield* laptop.pair(signedIn.credential);
      const [ownerReach, laptopReach] = [yield* reach(owner), yield* reach(laptop)];
      if (ownerReach.kind !== "person" || laptopReach.kind !== "person") {
        return assert.fail(`${ownerReach.kind}, ${laptopReach.kind}`);
      }
      assert.strictEqual(laptopReach.personId, ownerReach.personId);

      const grace = yield* letIn(server, owner, "grace", "Grace", "viewer");
      const socket = yield* grace.device.openSocket;
      if (socket.kind !== "open") return assert.fail(`refused: ${String(socket.status)}`);
      // A phone of Grace's paired from a device link, with no sign-in of its own.
      const graceReach = yield* reach(grace.device);
      if (graceReach.kind !== "person") return assert.fail(graceReach.kind);
      const phone = makeDevice(server, "app");
      yield* phone.pair(yield* server.oldLinkCredential({ personId: graceReach.personId }));
      assert.strictEqual((yield* reach(phone)).kind, "person");

      // IT disables both accounts. A day of hourly checks with no answer suspends, no sooner.
      server.connect.users.get("grace")!.active = false;
      server.connect.users.get("root")!.active = false;
      yield* server.hourlyPasses(23);
      assert.isTrue((yield* grace.device.session).authenticated);
      assert.isTrue(yield* socket.isOpen);
      const beforeSuspending = server.connectEvents().length;
      yield* server.hourlyPasses(1);
      // AC53: one event for each person suspended, naming no one.
      assert.deepStrictEqual(connectEvents(server, beforeSuspending), [
        ["j5.connect.person_suspended", {}],
        ["j5.connect.person_suspended", {}],
      ]);

      yield* socket.closed;
      for (const [device, email] of [
        [grace.device, "grace@example.test"],
        [phone, "grace@example.test"],
        [laptop, "root@example.test"],
      ] as const) {
        assert.deepStrictEqual(yield* device.openSocket, { kind: "refused", status: 401 });
        assert.isFalse((yield* device.session).authenticated);
        // AC31: each device is told why.
        const told = yield* device.suspension;
        assert.strictEqual(told !== "not-paired" && told.suspended?.email, email);
      }
      // AC56: the first owner's device from the server's own machine still manages the server.
      const { requests } = yield* owner.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.getIdentity]({}));
      assert.deepStrictEqual(requests, []);
      assert.isTrue((yield* owner.session).authenticated);

      // AC70: leaving clears both accounts, which lifts both suspensions.
      const beforeLeaving = server.connectEvents().length;
      yield* owner.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.leave]({}));
      assert.deepStrictEqual(connectEvents(server, beforeLeaving), [
        ["j5.connect.left", { connect: "company" }],
        ["j5.connect.suspension_lifted", { by: "left" }],
        ["j5.connect.suspension_lifted", { by: "left" }],
      ]);
    }),
  );
});

describe("J5 Connect S4 and S8: a device that signs in and waits is let in by itself", () => {
  // Live: a held read waits out the server's coalescing window on its clock, over the network,
  // where a test clock could move on before the read reaches it.
  it.live(
    "AC18: the waiting page opens the server, or hands back to the app that started the sign-in",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        yield* server.joinFromCli;
        const owner = yield* firstOwnerDevice(server);

        // S8: a browser waits, and its held read opens the server once an Owner lets it in.
        server.addAccount("bree", "Bree");
        const browser = makeDevice(server);
        const browserWaits = yield* Effect.forkChild(
          browser.requestStatus(yield* waitAs(browser, "bree"), true),
        );
        const breeId = yield* grantFrom(owner, "bree", "collaborator");
        const opened = yield* Fiber.join(browserWaits);
        if (opened.kind !== "let-in") return assert.fail(opened.kind);
        assert.isNull(opened.appLink);
        yield* browser.pair(opened.credential);
        assert.strictEqual((yield* personOf(browser)).personId, breeId);

        // S4: the desktop app's system browser waits, and hands back to the app by itself.
        server.addAccount("ash", "Ash");
        const systemBrowser = makeDevice(server);
        const appWaits = yield* Effect.forkChild(
          systemBrowser.requestStatus(yield* waitAs(systemBrowser, "ash", "j5code"), true),
        );
        const ashId = yield* grantFrom(owner, "ash", "collaborator");
        const handedBack = yield* Fiber.join(appWaits);
        if (handedBack.kind !== "let-in" || handedBack.appLink === null) {
          return assert.fail(JSON.stringify(handedBack));
        }
        const desktop = yield* pairedFromAppLink(server, handedBack.appLink);
        assert.strictEqual((yield* personOf(desktop)).personId, ashId);
        // The system browser that carried the sign-in isn't paired, by anything it was sent.
        assert.isFalse((yield* systemBrowser.session).authenticated);

        // Had Ash closed the waiting page, signing in again from the app goes straight back to it:
        // a mobile app's auth session, or a desktop build that doesn't say it is one, by the link.
        const retryBrowser = makeDevice(server);
        const again = yield* retryBrowser.signInAs("ash", "j5code");
        if (again.kind !== "elsewhere") return assert.fail(again.kind);
        const desktopAgain = yield* pairedFromAppLink(server, again.location);
        assert.strictEqual((yield* personOf(desktopAgain)).personId, ashId);
        assert.isFalse((yield* retryBrowser.session).authenticated);
        // The desktop app's lands on a page that opens it, with the link to paste if it can't.
        const pageBrowser = makeDevice(server);
        const page = yield* pageBrowser.signInAs("ash", "j5code", true);
        if (page.kind !== "open-app" || page.pairingUrl === null) {
          return assert.fail(JSON.stringify(page));
        }
        assert.strictEqual(page.scheme, "j5code");
        const pasted = yield* pairedFromAppLink(server, appPairingLink("j5code", page.pairingUrl));
        assert.strictEqual((yield* personOf(pasted)).personId, ashId);
        assert.isFalse((yield* pageBrowser.session).authenticated);
      }),
  );
});

describe("J5 Connect S14: an account that is already a person's signs in", () => {
  it.effect(
    "AC12, AC13: the device is paired as them at their level, and ends with the sign-in",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        yield* server.joinFromCli;
        const owner = yield* firstOwnerDevice(server);
        const teo = yield* letIn(server, owner, "teo", "Teo", "collaborator");

        const devices: Array<Device> = [];
        for (const as of ["browser", "app"] as const) {
          yield* TestClock.adjust("1 hour");
          const device = yield* signedIn(server, "teo", as);
          devices.push(device.device);
          assert.deepStrictEqual(device.scopes, LEVEL_PERMISSIONS.collaborator, as);
          const reached = yield* personOf(device.device);
          assert.strictEqual(reached.personId, teo.personId, as);
          assert.deepStrictEqual(reached.levels, [
            { scope: { kind: "server" }, level: "collaborator" },
          ]);
          assert.deepStrictEqual(yield* waiting(owner), [], as);
          // The sign-in confirms the account.
          assert.strictEqual(
            yield* lastConfirmed(owner, teo.personId),
            yield* Clock.currentTimeMillis,
            as,
          );
        }

        // Whatever ends Teo's sign-in ends these devices too.
        yield* owner.call((rpc) =>
          rpc[J5_IDENTITY_WS_METHODS.removeSignIn]({ personId: teo.personId }),
        );
        for (const device of devices) assert.strictEqual(yield* device.suspension, "not-paired");
      }),
  );

  it.effect("P&A AC56, AC81: a new name reaches the server at the next check or sign-in", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.joinFromCli;
      const owner = yield* firstOwnerDevice(server);
      const teo = yield* letIn(server, owner, "teo", "Teo", "collaborator");
      const renamedAt = (account: { readonly name?: string; readonly emailVerified?: boolean }) =>
        server.connect.users.set("teo", { email: "teo@example.test", active: true, ...account });

      // The identity provider renames Teo: the next hourly check brings the name.
      renamedAt({ name: "Teodor Brandt" });
      yield* server.hourlyPasses(1);
      assert.strictEqual((yield* personOf(teo.device)).name, "Teodor Brandt");

      // A check whose token gives no name, email or username keeps the name Teo has.
      renamedAt({ emailVerified: false });
      yield* server.hourlyPasses(1);
      assert.strictEqual((yield* personOf(teo.device)).name, "Teodor Brandt");
      // Signing in with such an account is refused, and pairs nothing.
      const unnamed = makeDevice(server);
      assert.deepStrictEqual(yield* unnamed.signInAs("teo"), {
        kind: "sign-in",
        outcome: "unnamed",
        ticket: null,
      });
      assert.isFalse((yield* unnamed.session).authenticated);

      // A sign-in brings a new name at once, with no check in between.
      renamedAt({ name: "Teo Brandt" });
      yield* signedIn(server, "teo");
      assert.strictEqual((yield* personOf(teo.device)).name, "Teo Brandt");
    }),
  );
});

describe("J5 Connect S16: an Owner declines", () => {
  it.effect("AC19, AC92: the account is told, and for seven days signing in asks no Owner", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.joinFromCli;
      const owner = yield* firstOwnerDevice(server);
      server.addAccount("nia", "Nia");
      const device = makeDevice(server);
      const ticket = yield* waitAs(device, "nia");
      // The Owner decides a day after the request, so the week runs from the decline.
      yield* TestClock.adjust("1 day");
      const [request] = yield* waiting(owner);
      yield* owner.call((rpc) =>
        rpc[J5_IDENTITY_WS_METHODS.decline]({ accountId: request!.accountId }),
      );
      assert.deepStrictEqual(connectEvents(server).at(-1), ["j5.connect.request_declined", {}]);
      const askAgainAt = (yield* Clock.currentTimeMillis) + Duration.toMillis(Duration.days(7));

      const told = yield* device.requestStatus(ticket);
      if (told.kind !== "declined") return assert.fail(told.kind);
      assert.strictEqual(DateTime.toEpochMillis(told.askAgainAt), askAgainAt);

      // A minute before the week is over, signing in again shows only the same decline.
      yield* TestClock.adjust(Duration.subtract(Duration.days(7), Duration.minutes(1)));
      const again = yield* device.signInAs("nia");
      if (again.kind !== "sign-in" || again.outcome !== "declined" || again.ticket === null) {
        return assert.fail(JSON.stringify(again));
      }
      const toldAgain = yield* device.requestStatus(again.ticket);
      assert.strictEqual(
        toldAgain.kind === "declined" && DateTime.toEpochMillis(toldAgain.askAgainAt),
        askAgainAt,
      );
      assert.deepStrictEqual(yield* waiting(owner), []);
      assert.isFalse((yield* device.session).authenticated);
      const { people } = yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.listPeople]({}));
      assert.strictEqual(people.length, 1);

      // Once the week is over, the account may ask again.
      yield* TestClock.adjust("1 minute");
      yield* waitAs(device, "nia");
      assert.strictEqual((yield* waiting(owner)).length, 1);
    }),
  );
});

describe("J5 Connect S17: nobody answers for seven days", () => {
  it.effect("AC93, AC94, AC95: the request runs out, says so, and the account asks again", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.joinFromCli;
      const owner = yield* firstOwnerDevice(server);
      server.addAccount("ola", "Ola");
      const device = makeDevice(server);
      const requestedAt = yield* Clock.currentTimeMillis;
      const ticket = yield* waitAs(device, "ola");

      // A minute before the week is over, the request still waits.
      yield* TestClock.adjust(Duration.subtract(Duration.days(7), Duration.minutes(1)));
      assert.strictEqual((yield* device.requestStatus(ticket)).kind, "waiting");
      assert.strictEqual((yield* waiting(owner)).length, 1);
      yield* TestClock.adjust("1 minute");
      const told = yield* device.requestStatus(ticket);
      if (told.kind !== "ran-out") return assert.fail(told.kind);
      assert.strictEqual(DateTime.toEpochMillis(told.requestedAt), requestedAt);
      assert.deepStrictEqual(yield* waiting(owner), []);
      assert.isFalse((yield* device.session).authenticated);
      // AC53: telling the device counts the request that ran out, and the hourly check that
      // follows doesn't count it again.
      const ranOut = () =>
        connectEvents(server).filter(([event]) => event === "j5.connect.request_ran_out");
      yield* server.hourlyPasses(1);
      assert.lengthOf(ranOut(), 1);

      // Asking again at once files a new request.
      const again = yield* waitAs(device, "ola");
      const [request] = yield* waiting(owner);
      assert.strictEqual(
        request && DateTime.toEpochMillis(request.requestedAt),
        yield* Clock.currentTimeMillis,
      );
      // AC53: when the hourly check finds that one ran out first, it counts it, and telling the
      // device doesn't count it again.
      yield* TestClock.adjust("7 days");
      yield* server.hourlyPasses(1);
      assert.lengthOf(ranOut(), 2);
      assert.strictEqual((yield* device.requestStatus(again)).kind, "ran-out");
      assert.lengthOf(ranOut(), 2);
    }),
  );
});

describe("J5 Connect S18: someone already on the server, with no sign-in, signs in", () => {
  it.effect(
    "AC15, AC177: they wait, until adding the sign-in from their old laptop settles it",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        const owner = yield* firstOwnerDevice(server);
        const oldLaptop = yield* pairedWithNoSignIn(server, owner, "Eve");
        const eve = yield* personOf(oldLaptop);
        yield* server.joinFromCli;
        server.addAccount("eve", "Eve");

        // A new laptop waits as anyone new does, and no person is made.
        const newLaptop = makeDevice(server);
        const ticket = yield* waitAs(newLaptop, "eve");
        assert.deepStrictEqual(yield* newLaptop.requestStatus(ticket), {
          kind: "waiting",
          email: "eve@example.test",
        });
        assert.deepStrictEqual(
          (yield* waiting(owner)).map(({ email, name }) => ({ email, name })),
          [{ email: "eve@example.test", name: "Eve" }],
        );
        const { people } = yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.listPeople]({}));
        assert.strictEqual(people.length, 2);
        assert.isFalse((yield* newLaptop.session).authenticated);

        assert.deepStrictEqual(yield* addSignIn(server, oldLaptop, "eve"), {
          kind: "add-sign-in",
          outcome: "added",
        });
        assert.deepStrictEqual(yield* waiting(owner), []);
        // Signing in on the new laptop now pairs it as Eve (S14).
        const landing = yield* newLaptop.signInAs("eve");
        if (landing.kind !== "credential") return assert.fail(JSON.stringify(landing));
        yield* newLaptop.pair(landing.credential);
        assert.strictEqual((yield* personOf(newLaptop)).personId, eve.personId);
      }),
  );
});

/** The backup Owner, with a laptop that signed in, a phone paired from it and an MCP client. */
const backupOwner = Effect.fn("test.backupOwner")(function* (server: TestServer, owner: Device) {
  const bo = yield* letIn(server, owner, "bo", "Bo", "owner");
  const phone = makeDevice(server, "app");
  yield* phone.pair(yield* bo.device.connectionsLink);
  return {
    ...bo,
    laptop: bo.device,
    phone,
    mcpClient: yield* server.mcpClientApprovedBy(bo.personId),
  };
});

/** How `/mcp` refuses a suspended person's MCP client. */
const refusedAsSuspended = { diagnostic: SUSPENDED_DIAGNOSTIC, cause: null };

/** Who `owner`'s suspension Inbox item lists. */
const suspendedList = (owner: Device) =>
  owner.call((rpc) => rpc[J5_CLIENT_READ_WS_METHODS.listSuspendedPeople]({}));

describe("J5 Connect S27: a suspended Owner's devices, removed or restored", () => {
  /**
   * IT disables the backup Owner's account while J5 Connect keeps answering, as it does for a
   * teammate's healthy account; the first answered check after a day unconfirmed suspends them.
   */
  const suspended = Effect.gen(function* () {
    const server = yield* startServer;
    yield* server.joinFromCli;
    const owner = yield* firstOwnerDevice(server);
    const bo = yield* backupOwner(server, owner);
    const kim = yield* letIn(server, owner, "kim", "Kim", "viewer");
    assert.isNull(yield* server.mcpClientRefusal(bo.mcpClient));
    server.connect.users.get("bo")!.active = false;

    // Only two checks run, at hours 23 and 24, so a run of 24 unanswered ones can't suspend Bo.
    yield* TestClock.adjust("22 hours");
    for (const boGetsIn of [true, false]) {
      yield* server.hourlyPasses(1);
      // Each check is answered: Kim's account is confirmed at it.
      assert.strictEqual(yield* lastConfirmed(owner, kim.personId), yield* Clock.currentTimeMillis);
      for (const device of [bo.laptop, bo.phone]) {
        assert.strictEqual(yield* getsIn(device), boGetsIn);
      }
    }
    return { server, owner, bo };
  });

  it.effect(
    "AC27, AC31, AC51, AC128, AC131: Owners are asked to remove them; everything of theirs is refused, and kept",
    () =>
      Effect.gen(function* () {
        const { server, owner, bo } = yield* suspended;
        assert.deepStrictEqual(yield* suspendedList(owner), {
          host: new URL(FakeConnect.ISSUER).host,
          people: [
            {
              personId: bo.personId,
              personName: "Bo",
              email: "bo@example.test",
              lastConfirmedAt: DateTime.makeUnsafe(0),
            },
          ],
        });
        for (const device of [bo.laptop, bo.phone]) {
          assert.isFalse(yield* getsIn(device));
          // Told why, and since when; the session is kept.
          const told = yield* device.suspension;
          if (told === "not-paired") return assert.fail("the session was ended");
          assert.strictEqual(told.suspended?.email, "bo@example.test");
          assert.deepStrictEqual(told.suspended?.lastConfirmedAt, DateTime.makeUnsafe(0));
        }
        assert.deepStrictEqual(yield* server.mcpClientRefusal(bo.mcpClient), refusedAsSuspended);
      }),
  );

  it.effect("(b) AC132, AC133, AC134: removing them ends every device, and the item goes", () =>
    Effect.gen(function* () {
      const { server, owner, bo } = yield* suspended;
      yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.removePerson]({ personId: bo.personId }));
      assert.deepStrictEqual((yield* suspendedList(owner)).people, []);
      // AC54: a removed person isn't counted, nor is the account still tied to them.
      yield* server.countPeople;
      assert.deepStrictEqual(connectEvents(server).at(-1), [
        "j5.connect.people",
        { people: 2, withAccount: 1, withoutAccount: 1, connect: "company" },
      ]);
      // Removing Bo's sign-in, or leaving, then lifts no one: Bo is gone, not lifted.
      const beforeRemoving = server.connectEvents().length;
      yield* owner.call((rpc) =>
        rpc[J5_IDENTITY_WS_METHODS.removeSignIn]({ personId: bo.personId }),
      );
      yield* owner.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.leave]({}));
      assert.deepStrictEqual(connectEvents(server, beforeRemoving), [
        ["j5.connect.left", { connect: "company" }],
      ]);
      // Ended, not still suspended: the server no longer holds their sessions.
      for (const device of [bo.laptop, bo.phone]) {
        assert.strictEqual(yield* device.suspension, "not-paired");
      }
      // So is the MCP client they approved.
      assert.strictEqual(
        (yield* server.mcpClientRefusal(bo.mcpClient))?.cause,
        "SessionTokenRevokedError",
      );
    }),
  );

  it.effect("AC138: removing their sign-in lifts the suspension, and is counted so", () =>
    Effect.gen(function* () {
      const { server, owner, bo } = yield* suspended;
      yield* owner.call((rpc) =>
        rpc[J5_IDENTITY_WS_METHODS.removeSignIn]({ personId: bo.personId }),
      );
      assert.deepStrictEqual((yield* suspendedList(owner)).people, []);
      assert.deepStrictEqual(connectEvents(server).at(-1), [
        "j5.connect.suspension_lifted",
        { by: "sign-in-removed" },
      ]);
    }),
  );

  it.effect("(c) AC52, AC136: the next check that confirms them gives everything back", () =>
    Effect.gen(function* () {
      const { server, owner, bo } = yield* suspended;
      server.connect.users.get("bo")!.active = true;
      const beforeLifting = server.connectEvents().length;
      yield* server.hourlyPasses(1);
      assert.deepStrictEqual(connectEvents(server, beforeLifting), [
        ["j5.connect.suspension_lifted", { by: "confirmation" }],
      ]);
      assert.deepStrictEqual((yield* suspendedList(owner)).people, []);
      for (const device of [bo.laptop, bo.phone]) assert.isTrue(yield* getsIn(device));
      assert.isNull(yield* server.mcpClientRefusal(bo.mcpClient));
    }),
  );
});

describe("J5 Connect S28: a suspended person signs in", () => {
  it.effect(
    "AC12, AC137: the sign-in lifts the suspension; a disabled account changes nothing",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        yield* server.joinFromCli;
        const owner = yield* firstOwnerDevice(server);
        const cy = yield* letIn(server, owner, "cy", "Cy", "collaborator");
        const mcpClient = yield* server.mcpClientApprovedBy(cy.personId);
        assert.isNull(yield* server.mcpClientRefusal(mcpClient));
        // J5 Connect's token endpoint gives no answer for a day.
        server.connect.outage = true;
        yield* server.hourlyPasses(24);
        server.connect.outage = false;
        assert.isFalse(yield* getsIn(cy.device));
        assert.deepStrictEqual(yield* server.mcpClientRefusal(mcpClient), refusedAsSuspended);

        // While the account is disabled, J5 Connect refuses the sign-in, and nothing changes.
        server.connect.users.get("cy")!.active = false;
        const refused = makeDevice(server);
        const beforeRefusal = server.connectEvents().length;
        const landing = yield* refused.signInAs("cy");
        assert.strictEqual(landing.kind === "sign-in" && landing.outcome, "failed");
        assert.deepStrictEqual(connectEvents(server, beforeRefusal), [
          ["j5.connect.sign_in_started", { purpose: "pair", invitation: false }],
          ["j5.connect.sign_in_failed", { stage: "finish", reason: "j5-connect" }],
        ]);
        assert.isFalse((yield* refused.session).authenticated);
        assert.isFalse(yield* getsIn(cy.device));
        assert.deepStrictEqual(yield* server.mcpClientRefusal(mcpClient), refusedAsSuspended);
        assert.strictEqual((yield* suspendedList(owner)).people.length, 1);

        // One sign-in, on a new laptop, lifts the suspension for everything of Cy's.
        server.connect.users.get("cy")!.active = true;
        const laptop = yield* signedIn(server, "cy");
        // AC53: the sign-in is counted as lifting the suspension.
        assert.deepStrictEqual(connectEvents(server).at(-1), [
          "j5.connect.suspension_lifted",
          { by: "sign-in" },
        ]);
        assert.deepStrictEqual(laptop.scopes, cy.scopes);
        assert.strictEqual((yield* personOf(laptop.device)).personId, cy.personId);
        assert.isTrue(yield* getsIn(cy.device));
        assert.isNull(yield* server.mcpClientRefusal(mcpClient));
        assert.deepStrictEqual((yield* suspendedList(owner)).people, []);
      }),
  );
});

describe("J5 Connect S29: an account signs in after its person, or its sign-in, was removed", () => {
  it.effect("(a) AC15, AC86: a removed person's account waits, and is let in as someone new", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.joinFromCli;
      const owner = yield* firstOwnerDevice(server);
      const cal = yield* letIn(server, owner, "cal", "Cal", "collaborator");
      const socket = yield* cal.device.openSocket;
      if (socket.kind !== "open") return assert.fail(`refused: ${String(socket.status)}`);
      yield* owner.call((rpc) =>
        rpc[J5_PEOPLE_WS_METHODS.removePerson]({ personId: cal.personId }),
      );
      yield* socket.closed;
      assert.strictEqual(yield* cal.device.suspension, "not-paired");

      const device = makeDevice(server);
      const ticket = yield* waitAs(device, "cal");
      // Nothing on the waiting page tells of the removal.
      assert.deepStrictEqual(yield* device.requestStatus(ticket), {
        kind: "waiting",
        email: "cal@example.test",
      });
      const calAgain = yield* grantFrom(owner, "cal", "viewer");
      assert.notStrictEqual(calAgain, cal.personId);
      const status = yield* device.requestStatus(ticket);
      if (status.kind !== "let-in") return assert.fail(status.kind);
      yield* device.pair(status.credential);
      assert.strictEqual((yield* personOf(device)).personId, calAgain);
    }),
  );

  it.effect("(b) AC13, AC97, AC98: removing a sign-in ends its devices and theirs alone", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.joinFromCli;
      const owner = yield* firstOwnerDevice(server);
      const tam = yield* letIn(server, owner, "tam", "Tam", "owner");
      // A phone paired from Tam's signed-in laptop inherits that sign-in.
      const phone = makeDevice(server, "app");
      yield* phone.pair(yield* tam.device.connectionsLink);
      // A tablet paired from a device link has no sign-in.
      const tablet = makeDevice(server);
      yield* tablet.pair(yield* server.oldLinkCredential({ personId: tam.personId }));

      yield* owner.call((rpc) =>
        rpc[J5_IDENTITY_WS_METHODS.removeSignIn]({ personId: tam.personId }),
      );
      assert.isFalse(yield* getsIn(tam.device));
      assert.isFalse(yield* getsIn(phone));
      assert.isTrue(yield* getsIn(tablet));
      const kept = yield* personOf(tablet);
      assert.strictEqual(kept.personId, tam.personId);
      // The last name J5 Connect gave stays, with what Tam reaches.
      assert.strictEqual(kept.name, "Tam");
      assert.deepStrictEqual(kept.levels, [{ scope: { kind: "server" }, level: "owner" }]);

      // The account is no one's, so it waits, with no sign of the removal.
      const laptop = makeDevice(server);
      assert.deepStrictEqual(yield* laptop.requestStatus(yield* waitAs(laptop, "tam")), {
        kind: "waiting",
        email: "tam@example.test",
      });
      // From the tablet, Tam adds the sign-in back (S30), and the next sign-in is Tam's.
      assert.deepStrictEqual(yield* addSignIn(server, tablet, "tam"), {
        kind: "add-sign-in",
        outcome: "added",
      });
      assert.deepStrictEqual(yield* waiting(owner), []);
      const back = yield* signedIn(server, "tam");
      assert.strictEqual((yield* personOf(back.device)).personId, tam.personId);
    }),
  );
});

describe("J5 Connect S30: someone already on the server adds a sign-in", () => {
  it.effect("AC50, AC82, AC177: the account is theirs, with no Owner, and lifts a decline", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      const owner = yield* firstOwnerDevice(server);
      const laptop = yield* pairedWithNoSignIn(server, owner, "Eli");
      const eli = yield* personOf(laptop);
      yield* server.joinFromCli;
      server.addAccount("eli", "Elias Ng");
      // Eli tried a new device first, and an Owner declined the account.
      yield* waitAs(makeDevice(server), "eli");
      const [request] = yield* waiting(owner);
      yield* owner.call((rpc) =>
        rpc[J5_IDENTITY_WS_METHODS.decline]({ accountId: request!.accountId }),
      );

      assert.deepStrictEqual(yield* addSignIn(server, laptop, "eli"), {
        kind: "add-sign-in",
        outcome: "added",
      });
      assert.strictEqual((yield* personOf(laptop)).personId, eli.personId);
      assert.deepStrictEqual(
        yield* laptop.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.getOwnSignIn]({})),
        {
          connect: { host: new URL(FakeConnect.ISSUER).host, issuer: FakeConnect.ISSUER },
          account: { email: "eli@example.test", name: "Elias Ng" },
          left: false,
        },
      );
      // The decline is lifted: Eli's next device signs in (S14).
      const next = yield* signedIn(server, "eli");
      assert.strictEqual((yield* personOf(next.device)).personId, eli.personId);
    }),
  );

  it.effect(
    "P&A AC57, AC59, AC63, AC81: the account's name replaces the local name, for good",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        const owner = yield* firstOwnerDevice(server);
        const laptop = yield* pairedWithNoSignIn(server, owner, "Eli");
        const eli = yield* personOf(laptop);
        // With no account, an Owner may correct Eli's local name (AC63).
        yield* owner.call((rpc) =>
          rpc[J5_PEOPLE_WS_METHODS.renamePerson]({ personId: eli.personId, name: "Eli N" }),
        );
        assert.strictEqual((yield* personOf(laptop)).name, "Eli N");

        yield* server.joinFromCli;
        // An account with no name, verified email or username is refused, and nothing changes (AC81).
        server.connect.users.set("eli", {
          email: "eli@example.test",
          emailVerified: false,
          active: true,
        });
        assert.deepStrictEqual(yield* addSignIn(server, laptop, "eli"), {
          kind: "add-sign-in",
          outcome: "unnamed",
        });
        assert.isNull(
          (yield* laptop.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.getOwnSignIn]({}))).account,
        );
        assert.strictEqual((yield* personOf(laptop)).name, "Eli N");

        server.addAccount("eli", "Elias Ng");
        yield* addSignIn(server, laptop, "eli");
        assert.strictEqual((yield* personOf(laptop)).name, "Elias Ng");

        // From now on the account names Eli: neither Eli nor an Owner renames them in J5 (AC59).
        for (const rename of [
          laptop.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.renameSelf]({ name: "Eli" })),
          owner.call((rpc) =>
            rpc[J5_PEOPLE_WS_METHODS.renamePerson]({ personId: eli.personId, name: "Eli" }),
          ),
        ]) {
          const refused = yield* Effect.flip(rename);
          assert.strictEqual(
            refused._tag === "J5ActionError" && refused.code,
            "PersonNamedByAccountError",
          );
        }
        assert.strictEqual((yield* personOf(laptop)).name, "Elias Ng");
      }),
  );
});

describe("J5 Connect S31: the sign-in they add is someone else's", () => {
  it.effect("AC83, AC96; P&A AC56: told whose it is, and only that account's name moves", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      const owner = yield* firstOwnerDevice(server);
      const laptop = yield* pairedWithNoSignIn(server, owner, "Eli");
      yield* server.joinFromCli;
      const pat = yield* letIn(server, owner, "pat", "Pat", "viewer");
      // Pat's name changed at the identity provider since.
      server.addAccount("pat", "Pat Moreno");

      assert.deepStrictEqual(yield* addSignIn(server, laptop, "pat"), {
        kind: "add-sign-in",
        outcome: "taken",
        name: "Pat Moreno",
      });
      // AC53: told it failed, so counted as failed, in its own bucket.
      assert.deepStrictEqual(connectEvents(server).at(-1), [
        "j5.connect.sign_in_failed",
        { stage: "finish", reason: "account-taken" },
      ]);
      assert.isNull(
        (yield* laptop.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.getOwnSignIn]({}))).account,
      );
      assert.strictEqual((yield* personOf(laptop)).name, "Eli");
      // The refused sign-in's verified token still names its account's person (P&A AC56).
      assert.strictEqual((yield* personOf(pat.device)).name, "Pat Moreno");
      const patAgain = yield* signedIn(server, "pat");
      assert.strictEqual((yield* personOf(patAgain.device)).personId, pat.personId);
    }),
  );
});

/** A server joined to J5 Connect, its first owner named, and their device that shares. */
const joinedServerWithOwner = Effect.gen(function* () {
  const server = yield* startServer;
  yield* server.joinFromCli;
  const owner = yield* firstOwnerDevice(server);
  yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.renameSelf]({ name: "Test owner" }));
  return { server, owner };
});

/** An Owner makes an invitation from the Share dialog: one person, with a label, or many. */
const invite = (
  owner: Device,
  invitation:
    | {
        readonly use: "one";
        readonly label?: string;
        readonly level: "viewer" | "collaborator";
        readonly lifetime?: "1h";
      }
    | { readonly use: "many"; readonly scope?: PersonScope },
) =>
  owner.call((rpc) =>
    rpc[J5_PEOPLE_WS_METHODS.createLink](
      invitation.use === "one"
        ? {
            kind: "invite",
            scope: { kind: "server" },
            level: invitation.level,
            use: "one",
            ...(invitation.label === undefined ? {} : { name: invitation.label }),
            ...(invitation.lifetime === undefined ? {} : { lifetime: invitation.lifetime }),
          }
        : {
            kind: "invite",
            scope: invitation.scope ?? { kind: "server" },
            level: "viewer",
            use: "many",
            name: null,
          },
    ),
  );

/** The invitations in force, as the Share dialog and People list them. */
const invitationsInForce = (owner: Device) =>
  owner
    .call((rpc) => rpc[J5_PEOPLE_WS_METHODS.listLinks]({}))
    .pipe(Effect.map(({ links }) => links.map((link) => link.linkId)));

/** Signs in with an invitation on a new device and pairs it with what the sign-in gave. */
const pairedThroughInvitation = Effect.fn("test.pairedThroughInvitation")(function* (
  server: TestServer,
  token: string,
  subject: string,
) {
  const device = makeDevice(server);
  const landing = yield* device.signInWithInvitation(token, subject);
  return { device, landing };
});

describe("J5 Connect S10: a browser opens an invitation link", () => {
  it.effect(
    "AC23, AC57, AC68: the page names what it opens, never the label, and pairs nothing",
    () =>
      Effect.gen(function* () {
        const { server, owner } = yield* joinedServerWithOwner;
        const invitation = yield* invite(owner, {
          use: "one",
          label: "Sam, design",
          level: "collaborator",
        });
        const browser = makeDevice(server);
        const opened = yield* browser.describeLink(invitation.token);
        if (!("description" in opened)) return assert.fail(JSON.stringify(opened));
        assert.deepStrictEqual(opened.description.opens, { kind: "server" });
        assert.strictEqual(opened.description.level, "collaborator");
        assert.deepStrictEqual(opened.description.signIn, { host: "connect.example.test" });
        assert.deepStrictEqual(opened.description.device, { state: "unpaired" });
        assert.isNull(opened.description.personName);
        assert.isFalse((yield* browser.session).authenticated);
      }),
  );
});

describe("J5 Connect S19: an invitation for one person", () => {
  it.effect("AC21, AC99, AC100; P&A AC53: the first new account becomes the person", () =>
    Effect.gen(function* () {
      const { server, owner } = yield* joinedServerWithOwner;
      const invitation = yield* invite(owner, {
        use: "one",
        label: "Sam, design",
        level: "collaborator",
      });
      server.addAccount("sam", "Sam Okafor");
      const { device, landing } = yield* pairedThroughInvitation(server, invitation.token, "sam");
      if (landing.kind !== "credential") return assert.fail(JSON.stringify(landing));
      yield* device.pair(landing.credential);
      const reached = yield* reach(device);
      if (reached.kind !== "person") return assert.fail(reached.kind);
      // Named by the account, never by the label, at the invitation's level, with no one asked.
      assert.strictEqual(reached.name, "Sam Okafor");
      assert.deepStrictEqual(reached.levels, [
        { scope: { kind: "server" }, level: "collaborator" },
      ]);
      assert.notInclude(yield* invitationsInForce(owner), invitation.linkId);
      const { requests } = yield* owner.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.getIdentity]({}));
      assert.deepStrictEqual(requests, []);
      // AC53: the invitation is counted as made and used, without its label.
      assert.deepStrictEqual(connectEvents(server).slice(-4), [
        ["j5.connect.invitation_made", { use: "one", level: "collaborator", scope: "server" }],
        ["j5.connect.sign_in_started", { purpose: "pair", invitation: true }],
        ["j5.connect.sign_in_finished", { purpose: "pair", invitation: true, outcome: "pair" }],
        ["j5.connect.invitation_used", {}],
      ]);
      assert.notInclude(JSON.stringify(server.connectEvents()), "Sam");
    }),
  );
});

describe("J5 Connect S20: an invitation for many", () => {
  it.effect("AC22, AC104; P&A AC40, AC41: each new account becomes its own person", () =>
    Effect.gen(function* () {
      const { server, owner } = yield* joinedServerWithOwner;
      const threadId = yield* server.seedThread("thread-billing");
      const invitation = yield* invite(owner, { use: "many", scope: { kind: "thread", threadId } });
      const people: Array<string> = [];
      for (const [subject, name] of [
        ["sam", "Sam Okafor"],
        ["lee", "Lee Park"],
      ] as const) {
        server.addAccount(subject, name);
        const { device, landing } = yield* pairedThroughInvitation(
          server,
          invitation.token,
          subject,
        );
        if (landing.kind !== "credential") return assert.fail(JSON.stringify(landing));
        yield* device.pair(landing.credential);
        const reached = yield* reach(device);
        if (reached.kind !== "person") return assert.fail(reached.kind);
        assert.strictEqual(reached.name, name);
        assert.deepStrictEqual(reached.levels, [
          { scope: { kind: "thread", threadId }, level: "viewer" },
        ]);
        people.push(reached.personId);
      }
      assert.notStrictEqual(people[0], people[1]);
      assert.include(yield* invitationsInForce(owner), invitation.linkId);
    }),
  );

  it.effect(
    "P&A AC55, AC61, AC69, AC81: named by the account, its email or username, or refused",
    () =>
      Effect.gen(function* () {
        const { server, owner } = yield* joinedServerWithOwner;
        const threadId = yield* server.seedThread("thread-billing");
        const invitation = yield* invite(owner, {
          use: "many",
          scope: { kind: "thread", threadId },
        });
        const account = (
          subject: string,
          given: {
            readonly name?: string;
            readonly emailVerified?: boolean;
            readonly username?: string;
          },
        ) =>
          server.connect.users.set(subject, {
            email: `${subject}@example.test`,
            active: true,
            ...given,
          });
        account("alex", { name: "Alex Kim" });
        account("other-alex", { name: "Alex Kim" });
        account("mo", { name: " Mo [ops]  " });
        account("rowan.ito", {});
        account("blank", { name: "   " });
        account("kai", { emailVerified: false, username: "kai_n" });
        account("nobody", { emailVerified: false });

        const named = new Map<
          string,
          { readonly personId: string; readonly name: string | null }
        >();
        for (const subject of ["alex", "other-alex", "mo", "rowan.ito", "blank", "kai"]) {
          const { device, landing } = yield* pairedThroughInvitation(
            server,
            invitation.token,
            subject,
          );
          if (landing.kind !== "credential") return assert.fail(JSON.stringify(landing));
          yield* device.pair(landing.credential);
          const reached = yield* personOf(device);
          named.set(subject, { personId: reached.personId, name: reached.name });
        }
        // Two people may share a name; neither sign-in is refused (AC61).
        assert.strictEqual(named.get("alex")?.name, "Alex Kim");
        assert.strictEqual(named.get("other-alex")?.name, "Alex Kim");
        assert.notStrictEqual(named.get("alex")?.personId, named.get("other-alex")?.personId);
        // Exactly as sent (AC69), then the verified email's local part, then the username (AC55).
        assert.strictEqual(named.get("mo")?.name, " Mo [ops]  ");
        assert.strictEqual(named.get("rowan.ito")?.name, "rowan.ito");
        // A name of only spaces is no name.
        assert.strictEqual(named.get("blank")?.name, "blank");
        assert.strictEqual(named.get("kai")?.name, "kai_n");

        // None of the three: refused, with no person made and nothing paired (AC81), through the
        // invitation and through signing in alike.
        const { people: before } = yield* owner.call((rpc) =>
          rpc[J5_PEOPLE_WS_METHODS.listPeople]({}),
        );
        const { device, landing } = yield* pairedThroughInvitation(
          server,
          invitation.token,
          "nobody",
        );
        assert.strictEqual(landing.kind === "invitation" && landing.outcome, "unnamed");
        assert.isFalse((yield* device.session).authenticated);
        assert.deepStrictEqual(yield* makeDevice(server).signInAs("nobody"), {
          kind: "sign-in",
          outcome: "unnamed",
          ticket: null,
        });
        assert.deepStrictEqual(yield* waiting(owner), []);
        const { people: after } = yield* owner.call((rpc) =>
          rpc[J5_PEOPLE_WS_METHODS.listPeople]({}),
        );
        assert.strictEqual(after.length, before.length);
        assert.include(yield* invitationsInForce(owner), invitation.linkId);
      }),
  );

  it.effect(
    "P&A AC78, AC79 (Two people called Alex): agents are told each name with that person's id, never the email, after one has left too",
    () =>
      Effect.gen(function* () {
        const { server, owner } = yield* joinedServerWithOwner;
        const threadId = yield* server.seedThread("thread-billing");
        const invitation = yield* invite(owner, {
          use: "many",
          scope: { kind: "thread", threadId },
        });
        const people: Array<string> = [];
        // A third account gives an email as its name (P&A AC69).
        for (const [subject, name] of [
          ["alex", "Alex Kim"],
          ["other-alex", "Alex Kim"],
          ["sam", "sam.ito@contractor.example"],
        ] as const) {
          server.addAccount(subject, name);
          const { device, landing } = yield* pairedThroughInvitation(
            server,
            invitation.token,
            subject,
          );
          if (landing.kind !== "credential") return assert.fail(JSON.stringify(landing));
          yield* device.pair(landing.credential);
          const { personId } = yield* personOf(device);
          // All three contractors write to the thread.
          yield* owner.call((rpc) =>
            rpc[J5_PEOPLE_WS_METHODS.setLevel]({
              personId,
              scope: { kind: "thread", threadId },
              level: "collaborator",
            }),
          );
          people.push(personId);
        }
        const [alex, otherAlex, sam] = people as [string, string, string];

        const told = yield* server.messageFrom(alex, threadId, "Ready for review.");
        assert.include(
          told,
          `[Message from Alex Kim (collaborator) (${alex})]\n\nReady for review.`,
        );
        assert.include(told, `Alex Kim (collaborator) (${otherAlex})`);
        assert.include(
          yield* server.messageFrom(otherAlex, threadId, "Me too."),
          `[Message from Alex Kim (collaborator) (${otherAlex})]\n\nMe too.`,
        );
        // Sam's account names Sam by an email: the agent reads only its local part, in the note's
        // list and on Sam's own line (AC79).
        assert.include(told, "sam.ito (collaborator)");
        assert.notInclude(told, "contractor.example");
        const fromSam = yield* server.messageFrom(sam, threadId, "Looks fine.");
        assert.include(fromSam, "[Message from sam.ito (collaborator)]\n\nLooks fine.");
        assert.notInclude(fromSam, "contractor.example");

        // A year later one of them has left; the other is still told with the id.
        yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.removePerson]({ personId: otherAlex }));
        const later = yield* server.messageFrom(alex, threadId, "Still here.");
        assert.include(later, `[Message from Alex Kim (collaborator) (${alex})]\n\nStill here.`);
        // The owner's name was never anyone else's.
        assert.include(
          yield* server.messageFrom((yield* personOf(owner)).personId, threadId, "Thanks, all."),
          "[Message from Test owner (owner)]\n\nThanks, all.",
        );
      }),
  );
});

describe("J5 Connect S21: an invitation opened on a new device by someone already on the server", () => {
  it.effect("AC171 to AC173, AC176; P&A AC33: paired as themselves, and nothing changes", () =>
    Effect.gen(function* () {
      const { server, owner } = yield* joinedServerWithOwner;
      // Kai reaches one thread; the invitation for many opens another.
      const kaisThread = yield* server.seedThread("thread-kai");
      const otherThread = yield* server.seedThread("thread-other");
      const teammate = yield* letIn(server, owner, "kai", "Kai", "collaborator", {
        kind: "thread",
        threadId: kaisThread,
      });
      const kai = yield* reach(teammate.device);
      if (kai.kind !== "person") return assert.fail(kai.kind);
      const forSomeoneElse = yield* invite(owner, { use: "one", level: "viewer" });
      const forMany = yield* invite(owner, {
        use: "many",
        scope: { kind: "thread", threadId: otherThread },
      });

      for (const [scenario, token] of [
        ["(a) one person, for someone else", forSomeoneElse.token],
        ["(b) many", forMany.token],
      ] as const) {
        const { device, landing } = yield* pairedThroughInvitation(server, token, "kai");
        // One sign-in pairs the laptop as Kai, and the page says who they are (AC172).
        if (landing.kind !== "invitation" || landing.outcome !== "here") {
          return assert.fail(`${scenario}: ${JSON.stringify(landing)}`);
        }
        assert.strictEqual(landing.person, "Kai", scenario);
        yield* device.pair(landing.credential!);
        const laptop = yield* reach(device);
        if (laptop.kind !== "person") return assert.fail(laptop.kind);
        assert.strictEqual(laptop.personId, kai.personId, scenario);
        assert.deepStrictEqual(laptop.levels, kai.levels, scenario);
      }
      assert.deepStrictEqual(yield* levelsOf(teammate.device), [
        { scope: { kind: "thread", threadId: kaisThread }, level: "collaborator" },
      ]);
      // (a): the invitation for someone else stays unused, and still works once.
      assert.include(yield* invitationsInForce(owner), forSomeoneElse.linkId);
      server.addAccount("sam", "Sam Okafor");
      const forSam = yield* pairedThroughInvitation(server, forSomeoneElse.token, "sam");
      assert.strictEqual(forSam.landing.kind, "credential");
      assert.notInclude(yield* invitationsInForce(owner), forSomeoneElse.linkId);
    }),
  );

  it.effect("(c) AC176: someone here with no sign-in becomes a second person, for now", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      const owner = yield* firstOwnerDevice(server);
      yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.renameSelf]({ name: "Test owner" }));
      // An engineer came in by a link before the server joined, and has no sign-in.
      const laptop = makeDevice(server);
      yield* laptop.pair(yield* server.oldLinkCredential({ name: "Ines", level: "collaborator" }));
      const engineer = yield* reach(laptop);
      if (engineer.kind !== "person") return assert.fail(engineer.kind);

      yield* server.joinFromCli;
      const invitation = yield* invite(owner, { use: "one", level: "viewer" });
      server.addAccount("ines", "Ines Ortega");
      const { device, landing } = yield* pairedThroughInvitation(server, invitation.token, "ines");
      if (landing.kind !== "credential") return assert.fail(JSON.stringify(landing));
      yield* device.pair(landing.credential);
      const second = yield* reach(device);
      if (second.kind !== "person") return assert.fail(second.kind);
      assert.notStrictEqual(second.personId, engineer.personId);
      assert.strictEqual(second.name, "Ines Ortega");
      assert.notInclude(yield* invitationsInForce(owner), invitation.linkId);
    }),
  );
});

describe("J5 Connect S22: an invitation for one person that was already used", () => {
  it.effect("AC103, AC108, AC109: the page says it was used, and nothing pairs", () =>
    Effect.gen(function* () {
      const { server, owner } = yield* joinedServerWithOwner;
      const invitation = yield* invite(owner, { use: "one", level: "viewer" });
      server.addAccount("sam", "Sam Okafor");
      const used = yield* pairedThroughInvitation(server, invitation.token, "sam");
      assert.strictEqual(used.landing.kind, "credential");

      const later = makeDevice(server);
      assert.deepStrictEqual(yield* later.describeLink(invitation.token), {
        status: 410,
        error: "invitation_used",
      });
      assert.isFalse((yield* later.session).authenticated);
    }),
  );
});

describe("J5 Connect S23: an invitation that has ended", () => {
  it.effect("AC108, AC109; P&A AC39: a revoked invitation says it ended, and pairs nothing", () =>
    Effect.gen(function* () {
      const { server, owner } = yield* joinedServerWithOwner;
      const invitation = yield* invite(owner, { use: "many" });
      yield* owner.call((rpc) =>
        rpc[J5_PEOPLE_WS_METHODS.revokeLink]({ linkId: invitation.linkId }),
      );
      const browser = makeDevice(server);
      assert.deepStrictEqual(yield* browser.describeLink(invitation.token), {
        status: 404,
        error: "invitation_ended",
      });
      server.addAccount("sam", "Sam Okafor");
      const signIn = yield* Effect.exit(browser.signInWithInvitation(invitation.token, "sam"));
      assert.isTrue(signIn._tag === "Failure");
      assert.isFalse((yield* browser.session).authenticated);
    }),
  );

  it.effect("AC108, AC109: an expired invitation says it ended, pairs nothing, files nothing", () =>
    Effect.gen(function* () {
      const { server, owner } = yield* joinedServerWithOwner;
      const invitation = yield* invite(owner, { use: "one", level: "viewer", lifetime: "1h" });
      yield* TestClock.adjust("1 hour");
      const browser = makeDevice(server);
      assert.deepStrictEqual(yield* browser.describeLink(invitation.token), {
        status: 404,
        error: "invitation_ended",
      });
      server.addAccount("sam", "Sam Okafor");
      const signIn = yield* Effect.exit(browser.signInWithInvitation(invitation.token, "sam"));
      assert.isTrue(signIn._tag === "Failure");
      assert.isFalse((yield* browser.session).authenticated);
      assert.deepStrictEqual(yield* waiting(owner), []);
    }),
  );
});

describe("J5 Connect S24: an invitation on a device already paired", () => {
  it.effect("AC58, AC127, AC172: the page says who they are, suspended or not", () =>
    Effect.gen(function* () {
      const { server, owner } = yield* joinedServerWithOwner;
      const kaisThread = yield* server.seedThread("thread-kai");
      const otherThread = yield* server.seedThread("thread-other");
      const kaisLevels = [
        { scope: { kind: "thread", threadId: kaisThread }, level: "collaborator" },
      ] as const;
      const teammate = yield* letIn(
        server,
        owner,
        "kai",
        "Kai",
        "collaborator",
        kaisLevels[0].scope,
      );
      const unused = yield* invite(owner, { use: "one", level: "viewer" });
      const forMany = yield* invite(owner, {
        use: "many",
        scope: { kind: "thread", threadId: otherThread },
      });
      const revoked = yield* invite(owner, { use: "many" });
      yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.revokeLink]({ linkId: revoked.linkId }));
      const used = yield* invite(owner, { use: "one", level: "viewer" });
      server.addAccount("sam", "Sam Okafor");
      const usedBySam = yield* pairedThroughInvitation(server, used.token, "sam");
      assert.strictEqual(usedBySam.landing.kind, "credential");

      const told = Effect.fn("test.told")(function* (token: string) {
        const opened = yield* teammate.device.describeLink(token);
        if ("description" in opened) {
          return opened.description.device.state === "paired"
            ? opened.description.device.name
            : "unpaired";
        }
        return opened.paired?.name ?? "unpaired";
      });
      // (a) one person, (b) many, (c) revoked or used: each says who they are, and starts no
      // sign-in.
      for (const token of [unused.token, forMany.token, revoked.token, used.token]) {
        assert.strictEqual(yield* told(token), "Kai");
      }
      // (a): the invitation stays unused. (b): Kai reaches only what they did before.
      assert.include(yield* invitationsInForce(owner), unused.linkId);
      assert.deepStrictEqual(yield* levelsOf(teammate.device), kaisLevels);

      // (d) Suspended: every other request is refused, and the invitation's page still says who.
      server.connect.users.get("kai")!.active = false;
      yield* server.hourlyPasses(24);
      assert.isFalse((yield* teammate.device.session).authenticated);
      assert.strictEqual(yield* told(forMany.token), "Kai");
    }),
  );
});

describe("J5 Connect S26: an invitation used by an account that is waiting or was declined", () => {
  it.effect("AC59, AC116, AC117: the account becomes a new person, and its request goes", () =>
    Effect.gen(function* () {
      const { server, owner } = yield* joinedServerWithOwner;
      const forOne = yield* invite(owner, { use: "one", level: "viewer" });
      const forMany = yield* invite(owner, { use: "many" });
      server.addAccount("waits", "Wren Waits");
      server.addAccount("declined", "Dee Clined");
      const waitingPages: Array<{ readonly device: Device; readonly ticket: string }> = [];
      for (const subject of ["waits", "declined"]) {
        const device = makeDevice(server);
        const landing = yield* device.signInAs(subject);
        if (
          landing.kind !== "sign-in" ||
          landing.outcome !== "waiting" ||
          landing.ticket === null
        ) {
          return assert.fail(JSON.stringify(landing));
        }
        waitingPages.push({ device, ticket: landing.ticket });
      }
      yield* owner.call((rpc) =>
        Effect.gen(function* () {
          const { requests } = yield* rpc[J5_IDENTITY_WS_METHODS.getIdentity]({});
          const dee = requests.find((entry) => entry.email === "declined@example.test")!;
          yield* rpc[J5_IDENTITY_WS_METHODS.decline]({ accountId: dee.accountId });
        }),
      );

      for (const [subject, token, name] of [
        ["waits", forOne.token, "Wren Waits"],
        ["declined", forMany.token, "Dee Clined"],
      ] as const) {
        const { device, landing } = yield* pairedThroughInvitation(server, token, subject);
        if (landing.kind !== "credential") return assert.fail(JSON.stringify(landing));
        yield* device.pair(landing.credential);
        const reached = yield* reach(device);
        if (reached.kind !== "person") return assert.fail(reached.kind);
        assert.strictEqual(reached.name, name);
      }
      const { requests } = yield* owner.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.getIdentity]({}));
      assert.deepStrictEqual(requests, []);
      assert.notInclude(yield* invitationsInForce(owner), forOne.linkId);
      // AC111: only the device that signed in pairs; the waiting page left open elsewhere ends.
      for (const { device, ticket } of waitingPages) {
        assert.deepStrictEqual(yield* device.requestStatus(ticket), { kind: "ended" });
        assert.isFalse((yield* device.session).authenticated);
      }
    }),
  );
});

describe("J5 Connect S33: a server joined to no J5 Connect lets no one new in", () => {
  it.effect(
    "AC8, AC76; P&A AC34: no invitation, no more access, and people already here stay",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        const owner = yield* firstOwnerDevice(server);
        yield* owner.call((rpc) => rpc[J5_ACCESS_WS_METHODS.setFirstOwnerName]({ name: "Root" }));
        const refusalOf = <A, E>(attempt: Effect.Effect<A, E>) =>
          Effect.flip(attempt).pipe(
            Effect.map((error) => (error as { readonly code?: unknown }).code),
          );

        for (const invitation of [{ use: "one", level: "viewer" }, { use: "many" }] as const) {
          assert.strictEqual(
            yield* refusalOf(invite(owner, invitation)),
            "SharingNeedsJ5ConnectError",
          );
        }
        assert.deepStrictEqual(yield* invitationsInForce(owner), []);

        // Someone who came in by a link before links for people retired keeps their device.
        const laptop = makeDevice(server);
        yield* laptop.pair(yield* server.oldLinkCredential({ name: "Lee", level: "collaborator" }));
        assert.isTrue(yield* getsIn(laptop));
        const lee = yield* personOf(laptop);
        const threadId = yield* server.seedThread("thread-s33");
        const setLevel = (scope: PersonScope, level: "viewer" | "collaborator" | "owner") =>
          owner.call((rpc) =>
            rpc[J5_PEOPLE_WS_METHODS.setLevel]({ personId: lee.personId, scope, level }),
          );
        // Raising them, or giving them a level somewhere new, is refused.
        assert.strictEqual(
          yield* refusalOf(setLevel({ kind: "server" }, "owner")),
          "SharingNeedsJ5ConnectError",
        );
        assert.strictEqual(
          yield* refusalOf(setLevel({ kind: "thread", threadId }, "viewer")),
          "SharingNeedsJ5ConnectError",
        );
        // The refusals leave their device in on its existing session.
        assert.isTrue(yield* getsIn(laptop));
        const leesLevels = owner
          .call((rpc) => rpc[J5_PEOPLE_WS_METHODS.listPeople]({}))
          .pipe(
            Effect.map(
              ({ people }) => people.find((entry) => entry.personId === lee.personId)?.levels,
            ),
          );
        // Lowering what they hold, or removing it, is not refused.
        yield* setLevel({ kind: "server" }, "viewer");
        assert.deepStrictEqual(yield* leesLevels, [{ scope: { kind: "server" }, level: "viewer" }]);
        yield* owner.call((rpc) =>
          rpc[J5_PEOPLE_WS_METHODS.removeLevel]({
            personId: lee.personId,
            scope: { kind: "server" },
          }),
        );
        assert.deepStrictEqual(yield* leesLevels, []);
      }),
  );
});

describe("J5 Connect S36: the server leaves its J5 Connect", () => {
  it.effect("P&A AC70: each person keeps the last name the J5 Connect gave, as a local name", () =>
    Effect.gen(function* () {
      const { server, owner } = yield* joinedServerWithOwner;
      const dana = yield* letIn(server, owner, "dana", "Dana Lee", "collaborator");
      yield* owner.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.leave]({}));

      const { people } = yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.listPeople]({}));
      const entry = people.find((person) => person.personId === dana.personId);
      assert.strictEqual(entry?.name, "Dana Lee");
      assert.isNull(entry?.signIn);
      // A local name now, so an Owner may correct it (AC63).
      yield* owner.call((rpc) =>
        rpc[J5_PEOPLE_WS_METHODS.renamePerson]({ personId: dana.personId, name: "Dana L" }),
      );
    }),
  );
});

describe("J5 Connect S34: an Owner pairs a new device from the server's own machine with `j5 pair`", () => {
  it.effect(
    "People and access AC4, AC65, AC82, AC85, AC86: the Owner is chosen by email, and leaving keeps the device",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        yield* server.joinFromCli;
        const owner = yield* firstOwnerDevice(server);
        const ownerReach = yield* personOf(owner);
        server.addAccount("root", "Root");
        assert.deepStrictEqual(yield* addSignIn(server, owner, "root"), {
          kind: "add-sign-in",
          outcome: "added",
        });
        yield* letIn(server, owner, "grace", "Grace", "collaborator");
        // The laptop that signed in is wiped, and J5 Connect is down.
        server.connect.down = true;

        // A Collaborator's email chooses no one, and the refusal lists the Owners.
        const collaborator = yield* server.pairOnMachine({ email: "grace@example.test" });
        if (collaborator.kind !== "refused") return assert.fail("made a link for a Collaborator");
        assert.strictEqual(collaborator.status, 400);
        assert.include(collaborator.message, ": --email root@example.test");
        assert.notInclude(collaborator.message, "--email grace@example.test");

        const made = yield* server.pairOnMachine({ email: "root@example.test" });
        if (made.kind !== "link") return assert.fail(made.message);
        const laptop = makeDevice(server);
        const scopes: ReadonlyArray<string> = yield* laptop.pair(made.credential);
        assert.isTrue(scopes.includes(AuthAccessWriteScope));
        const laptopReach = yield* personOf(laptop);
        assert.strictEqual(laptopReach.personId, ownerReach.personId);
        assert.isTrue(laptopReach.owner);

        // AC86: the pairing has no sign-in, so leaving J5 Connect doesn't end it.
        server.connect.down = false;
        yield* owner.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.leave]({}));
        assert.isTrue(yield* getsIn(laptop));
        assert.strictEqual((yield* personOf(laptop)).personId, ownerReach.personId);
      }),
  );
});

describe("J5 Connect S42: on a joined server, a new person gets an invitation and never a pairing link", () => {
  it.effect(
    "People and access AC82, AC84, AC85: `j5 pair` refuses the teammate and adds no one (the command's part)",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        yield* server.joinFromCli;
        const owner = yield* firstOwnerDevice(server);
        server.addAccount("tess", "Tess");
        const before = yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.listPeople]({}));

        for (const flags of [{ email: "tess@example.test" }, { person: "Tess" }]) {
          const refused = yield* server.pairOnMachine(flags);
          if (refused.kind !== "refused")
            return assert.fail(`made a link for ${JSON.stringify(flags)}`);
          assert.strictEqual(refused.status, 400);
          assert.include(refused.message, "Owners on this server:");
        }
        const after = yield* owner.call((rpc) => rpc[J5_PEOPLE_WS_METHODS.listPeople]({}));
        assert.deepStrictEqual(
          after.people.map((entry) => entry.personId),
          before.people.map((entry) => entry.personId),
        );
      }),
  );
});

describe("J5 Connect S9: a browser opens a joined server at an address it didn't register", () => {
  it.effect("AC10: sign-in is offered only where the server registered, and nothing pairs", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      yield* server.joinFromCli;
      const registered = (yield* makeDevice(server).describe).signIn;
      assert.strictEqual(registered?.registered, true);

      // The same server, reached by a name it didn't register when it joined.
      const elsewhere = makeDevice(
        server,
        "browser",
        server.origin.replace("127.0.0.1", "localhost"),
      );
      const description = yield* elsewhere.describe;
      assert.strictEqual(description.signIn?.registered, false);
      // A sign-in started there anyway goes back to the pairing page, which pairs nothing.
      assert.deepStrictEqual(yield* elsewhere.startSignIn, {
        kind: "sign-in",
        outcome: "failed",
        ticket: null,
      });
      assert.isFalse((yield* elsewhere.session).authenticated);
    }),
  );
});

/** What a device that leaving signed out is told, with the server's name as it gives it. */
const toldLeft = Effect.fn("test.toldLeft")(function* (device: Device) {
  const told = yield* device.suspension;
  if (told === "not-paired") return assert.fail("the device was told nothing");
  assert.isNull(told.suspended);
  return told.left?.host ?? null;
});

const CONNECT_HOST = new URL(FakeConnect.ISSUER).host;

describe("J5 Connect S36: the server leaves its J5 Connect", () => {
  it.effect(
    "AC67, AC68, AC71, AC72: the device left from stays, and each device signed out is told why",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        yield* server.joinFromCli;
        const owner = yield* firstOwnerDevice(server);
        server.addAccount("root", "Root");
        assert.deepStrictEqual(yield* addSignIn(server, owner, "root"), {
          kind: "add-sign-in",
          outcome: "added",
        });
        const laptop = (yield* signedIn(server, "root")).device;
        // The phone, paired from the laptop, inherits its sign-in.
        const phone = makeDevice(server, "app");
        yield* phone.pair(yield* laptop.connectionsLink);
        const grace = yield* letIn(server, owner, "grace", "Grace", "collaborator");
        server.addAccount("hal", "Hal");
        const halTicket = yield* waitAs(makeDevice(server), "hal");

        yield* laptop.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.leave]({}));

        // AC71: the laptop stays, as Root's, an Owner, with nothing to be told.
        assert.isTrue(yield* getsIn(laptop));
        assert.isTrue((yield* personOf(laptop)).owner);
        assert.isNull(yield* toldLeft(laptop));
        // AC67, AC72: every other device that signed in, or was paired from one, is signed out
        // and told the server left that J5 Connect.
        for (const device of [phone, grace.device]) {
          assert.isFalse(yield* getsIn(device));
          assert.strictEqual(yield* toldLeft(device), CONNECT_HOST);
        }
        // The first owner's device from the startup link had no sign-in, so it stays.
        assert.isTrue(yield* getsIn(owner));
        // AC68: the waiting request is dropped.
        assert.deepStrictEqual(yield* waiting(owner), []);
        assert.notStrictEqual((yield* makeDevice(server).requestStatus(halTicket)).kind, "waiting");
        // A browser that was never paired here is told nothing.
        assert.strictEqual(yield* makeDevice(server).suspension, "not-paired");
        // A phone that can't renew asks with its token as it is, with no proof.
        const askedAsDpop = Effect.map(phone.suspensionAsDpop, (told) =>
          told === "not-paired" ? null : (told.left?.host ?? null),
        );
        assert.strictEqual(yield* askedAsDpop, CONNECT_HOST);
        // A device away until its token has expired is still told.
        yield* TestClock.adjust(Duration.days(400));
        assert.strictEqual(yield* toldLeft(grace.device), CONNECT_HOST);
        assert.strictEqual(yield* askedAsDpop, CONNECT_HOST);
      }),
  );
});

describe("J5 Connect S37: the server starts under a policy that doesn't allow its J5 Connect", () => {
  it.effect(
    "AC49, AC72, AC167: every signed-in device ends and is told why; no-sign-in ones stay",
    () =>
      Effect.gen(function* () {
        const server = yield* startServer;
        yield* server.joinFromCli;
        const owner = yield* firstOwnerDevice(server);
        server.addAccount("root", "Root");
        assert.deepStrictEqual(yield* addSignIn(server, owner, "root"), {
          kind: "add-sign-in",
          outcome: "added",
        });
        const laptop = (yield* signedIn(server, "root")).device;
        const grace = yield* letIn(server, owner, "grace", "Grace", "collaborator");

        yield* server.restartUnderPolicy({
          schemaVersion: 1,
          organization: "Example Corp",
          limits: { j5Connect: "disabled" },
        });

        // Even the Owner's signed-in laptop ends this time: no device left.
        for (const device of [laptop, grace.device]) {
          assert.isFalse(yield* getsIn(device));
          assert.strictEqual(yield* toldLeft(device), CONNECT_HOST);
        }
        // The first owner's device from the server's own machine stays (P&A AC2, AC5).
        assert.isTrue(yield* getsIn(owner));
      }),
  );
});
