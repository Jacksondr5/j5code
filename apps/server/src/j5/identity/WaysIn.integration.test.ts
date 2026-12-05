import { assert, describe, it } from "@effect/vitest";
import { AuthAccessWriteScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import {
  J5_ACCESS_WS_METHODS,
  J5_IDENTITY_WS_METHODS,
  J5_PEOPLE_WS_METHODS,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";

import { type Device, makeDevice } from "../test-support/deviceClient.ts";
import { startServer, type TestServer } from "../test-support/serverHarness.ts";
import * as FakeConnect from "./test-support/fakeConnect.ts";

/**
 * The ways into a server, walked over HTTP and the WebSocket as a client walks them, against the
 * server's real routes and a J5 Connect in-process.
 */

/** What the server says a device reaches, asked over its socket. */
const reach = (device: Device) =>
  device.call((rpc) => rpc[J5_ACCESS_WS_METHODS.getConnectionAccess]({}));

/** The server's first owner, on the device they paired with the link the server printed. */
const firstOwnerDevice = Effect.fn("test.firstOwnerDevice")(function* (server: TestServer) {
  const device = makeDevice(server);
  yield* device.pair(yield* server.startupCredential);
  return device;
});

/** `subject` signs in, waits, and an Owner lets them in from `owner` at `level` on the server. */
const letIn = Effect.fn("test.letIn")(function* (
  server: TestServer,
  owner: Device,
  subject: string,
  name: string,
  level: "viewer" | "collaborator" | "owner",
) {
  server.addAccount(subject, name);
  const device = makeDevice(server);
  const landing = yield* device.signInAs(subject);
  if (landing.kind !== "sign-in" || landing.outcome !== "waiting" || landing.ticket === null) {
    return yield* Effect.die(new Error(`expected to wait, got ${JSON.stringify(landing)}`));
  }
  assert.strictEqual((yield* device.requestStatus(landing.ticket)).kind, "waiting");

  yield* owner.call((rpc) =>
    Effect.gen(function* () {
      const { requests } = yield* rpc[J5_IDENTITY_WS_METHODS.getIdentity]({});
      const request = requests.find((entry) => entry.email === `${subject}@example.test`)!;
      yield* rpc[J5_IDENTITY_WS_METHODS.grant]({
        accountId: request.accountId,
        name,
        scope: { kind: "server" },
        level,
      });
    }),
  );

  // The waiting page reads its request again and is given the way in. The held read that opens
  // it by itself (AC18) is `Identity.test.ts`'s: over HTTP it would race the grant.
  const status = yield* device.requestStatus(landing.ticket);
  if (status.kind !== "let-in") return yield* Effect.die(new Error(status.kind));
  return { device, scopes: yield* device.pair(status.credential) };
});

describe("J5 Connect S32: an Owner joins J5 Connect by signing in", () => {
  it.effect("AC2, AC3, AC12: the server is joined, and the Owner's next devices are them", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      const owner = yield* firstOwnerDevice(server);
      const ownerReach = yield* reach(owner);
      if (ownerReach.kind !== "person") return assert.fail(ownerReach.kind);
      assert.isTrue(ownerReach.firstOwner);
      server.addAccount("ada", "Ada");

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
      const { authorizationUrl } = yield* owner.call((rpc) =>
        rpc[J5_IDENTITY_WS_METHODS.startAddSignIn]({
          returnAddress: `${server.origin}/settings/people`,
        }),
      );
      assert.deepStrictEqual(yield* owner.returnFrom(authorizationUrl, "root"), {
        kind: "add-sign-in",
        outcome: "added",
      });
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
      const link = yield* owner.call((rpc) =>
        rpc[J5_PEOPLE_WS_METHODS.createLink]({ kind: "device", personId: graceReach.personId }),
      );
      const phone = makeDevice(server, "app");
      const joined = yield* phone.joinLink(link.token);
      if (joined.kind !== "pair") return assert.fail(joined.kind);
      yield* phone.pair(joined.credential);
      assert.strictEqual((yield* reach(phone)).kind, "person");

      // IT disables both accounts. A day of hourly checks with no answer suspends, no sooner.
      server.connect.users.get("grace")!.active = false;
      server.connect.users.get("root")!.active = false;
      yield* server.hourlyPasses(23);
      assert.isTrue((yield* grace.device.session).authenticated);
      assert.isTrue(yield* socket.isOpen);
      yield* server.hourlyPasses(1);

      yield* socket.closed;
      for (const [device, email] of [
        [grace.device, "grace@example.test"],
        [phone, "grace@example.test"],
        [laptop, "root@example.test"],
      ] as const) {
        assert.deepStrictEqual(yield* device.openSocket, { kind: "refused", status: 401 });
        assert.isFalse((yield* device.session).authenticated);
        // AC31: each device is told why.
        assert.strictEqual((yield* device.suspension).suspended?.email, email);
      }
      // AC56: the first owner's device from the server's own machine still manages the server.
      const { requests } = yield* owner.call((rpc) => rpc[J5_IDENTITY_WS_METHODS.getIdentity]({}));
      assert.deepStrictEqual(requests, []);
      assert.isTrue((yield* owner.session).authenticated);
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
