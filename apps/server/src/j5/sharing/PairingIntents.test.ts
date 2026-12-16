import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { LEVEL_PERMISSIONS } from "@t3tools/contracts/j5";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { Access } from "./Access.ts";
import * as AccessGate from "./AccessGate.ts";
import {
  J5_LINK_PAIRING_SUBJECT,
  PairingIntentError,
  PairingIntents,
  isConnectionsLinkRefusal,
  recordConnectionsLinkCreator,
} from "./PairingIntents.ts";
import * as PersonAccess from "./PersonAccess.ts";
import { accessLayer, device, isLive, person } from "./test-support/accessHarness.ts";

it.layer(accessLayer)("PairingIntents", (it) => {
  it.effect("pairs a device as the person a credential was made for, with its ceiling", () =>
    Effect.gen(function* () {
      const intents = yield* PairingIntents;
      const people = yield* PersonAccess.PersonAccess;
      const sessions = yield* SessionStore.SessionStore;
      const priya = yield* person("Priya", [{ scope: { kind: "server" }, level: "collaborator" }]);
      yield* intents.record({
        pairingLinkId: "pairing:priya",
        credential: "credential-priya",
        personId: priya.personId,
        linkId: null,
        ceiling: [AuthOrchestrationReadScope, "terminal:operate"],
      });

      // The credential carries both; the device asks for one.
      const issued = yield* intents.issueSession({
        grant: {
          subject: "one-time-token",
          scopes: [AuthOrchestrationReadScope, "terminal:operate"],
        },
        credential: "credential-priya",
        issue: sessions.issue({ scopes: [AuthOrchestrationReadScope] }),
      });
      const reach = yield* people.sessionReach({ sessionId: issued.sessionId, subject: "x" });
      assert.strictEqual(reach.kind === "person" ? reach.person.personId : null, priya.personId);
      // It asked for less than its ceiling, and keeps to what it asked for.
      assert.deepStrictEqual(reach.kind === "person" ? reach.ceiling : null, [
        AuthOrchestrationReadScope,
      ]);
      // The credential is used up.
      assert.isNull(yield* intents.intentOf("credential-priya"));

      // A pairing code is found however it is typed, as upstream spends it.
      yield* intents.record({
        pairingLinkId: "pairing:priya-code",
        credential: "Q8RZ3NWD5KTC",
        personId: priya.personId,
        linkId: null,
        ceiling: null,
      });
      for (const typed of ["q8rz3nwd5ktc", "Q8RZ-3NWD-5KTC", " q8rz 3nwd-5ktc "]) {
        assert.strictEqual((yield* intents.intentOf(typed))?.personId, priya.personId, typed);
      }
    }),
  );

  it.effect("pairs nothing from a credential that carries more than its person may hold now", () =>
    Effect.gen(function* () {
      const intents = yield* PairingIntents;
      const sessions = yield* SessionStore.SessionStore;
      const sam = yield* person("Sam", [{ scope: { kind: "server" }, level: "viewer" }]);
      yield* intents.record({
        pairingLinkId: "pairing:sam",
        credential: "credential-sam",
        personId: sam.personId,
        linkId: null,
        ceiling: null,
      });
      const refused = yield* intents
        .issueSession({
          grant: { subject: "one-time-token", scopes: LEVEL_PERMISSIONS.collaborator },
          credential: "credential-sam",
          issue: sessions.issue({ scopes: LEVEL_PERMISSIONS.collaborator }),
        })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag === "PairingIntentError" ? refused.reason : null, "scopes");

      const retired = yield* intents
        .issueSession({
          grant: { subject: "j5:guest", scopes: [AuthOrchestrationReadScope] },
          credential: "an-old-share-link",
          issue: sessions.issue({ scopes: [AuthOrchestrationReadScope] }),
        })
        .pipe(Effect.flip);
      assert.strictEqual(retired._tag === "PairingIntentError" ? retired.reason : null, "retired");
    }),
  );

  it.effect("never leaves a device paired while its person was lowered above its new level", () =>
    Effect.gen(function* () {
      const intents = yield* PairingIntents;
      const access = yield* Access;
      const sessions = yield* SessionStore.SessionStore;
      const lead = yield* person("Lowered lead", [{ scope: { kind: "server" }, level: "owner" }]);
      yield* intents.record({
        pairingLinkId: "pairing:race",
        credential: "credential-race",
        personId: lead.personId,
        linkId: null,
        ceiling: null,
      });
      // The pairing is held open between its read of the level and its issue, and the level is
      // lowered in that gap.
      const gate = yield* Deferred.make<void>();
      const pairing = yield* Effect.forkChild(
        intents
          .issueSession({
            grant: { subject: "one-time-token", scopes: LEVEL_PERMISSIONS.owner },
            credential: "credential-race",
            issue: Deferred.await(gate).pipe(
              Effect.andThen(sessions.issue({ scopes: LEVEL_PERMISSIONS.owner })),
            ),
          })
          .pipe(Effect.result),
      );
      yield* Effect.yieldNow;
      const lowering = yield* Effect.forkChild(
        access.setLevel({ personId: lead.personId, scope: { kind: "server" }, level: "viewer" }),
      );
      yield* Effect.yieldNow;
      yield* Deferred.succeed(gate, undefined);
      const paired = yield* Fiber.join(pairing);
      yield* Fiber.join(lowering);
      // Either the lowering came first and the stale credential was refused, or the pairing did
      // and the lowering then ended the new device's session for renewal.
      if (Result.isSuccess(paired)) {
        assert.isFalse(yield* isLive(paired.success.sessionId));
      } else {
        assert.strictEqual(
          paired.failure._tag === "PairingIntentError" ? paired.failure.reason : null,
          "scopes",
        );
      }
    }),
  );

  it.effect("pairs nothing from a credential upstream took before its person was removed", () =>
    Effect.gen(function* () {
      const intents = yield* PairingIntents;
      const access = yield* Access;
      const sessions = yield* SessionStore.SessionStore;
      // A Connections link made by an Owner, under Manage access.
      const leaving = yield* person("Leaving owner", [
        { scope: { kind: "server" }, level: "owner" },
      ]);
      yield* intents.record({
        pairingLinkId: "pairing:connections-taken",
        credential: "credential-connections-taken",
        personId: leaving.personId,
        linkId: null,
        ceiling: LEVEL_PERMISSIONS.owner,
      });
      // Upstream has taken the credential and is about to issue; the Owner is removed first.
      yield* access.removePerson(leaving.personId);
      const refused = yield* intents
        .issueSession({
          grant: { subject: "one-time-token", scopes: LEVEL_PERMISSIONS.owner },
          credential: "credential-connections-taken",
          issue: sessions.issue({ scopes: LEVEL_PERMISSIONS.owner }),
        })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "PairingIntentError" ? refused.reason : null,
        "no_person",
      );
    }),
  );

  it.effect(
    "binds the startup link's, the desktop app's and T3 Connect's devices to the first owner",
    () =>
      Effect.gen(function* () {
        const intents = yield* PairingIntents;
        const people = yield* PersonAccess.PersonAccess;
        const sessions = yield* SessionStore.SessionStore;
        const owner = yield* people.firstOwner;
        for (const subject of ["administrative-bootstrap", "desktop-bootstrap", "cloud-connect"]) {
          const issued = yield* intents.issueSession({
            grant: { subject, scopes: LEVEL_PERMISSIONS.owner },
            credential: `credential-${subject}`,
            issue: sessions.issue({ subject, scopes: LEVEL_PERMISSIONS.owner }),
          });
          const devices = yield* people.listDevices(owner.personId);
          assert.isTrue(
            devices.some((device) => device.sessionId === issued.sessionId),
            subject,
          );
        }
      }),
  );

  it.effect("pairs nothing from a J5 link's credential whose person is gone", () =>
    Effect.gen(function* () {
      const intents = yield* PairingIntents;
      const sessions = yield* SessionStore.SessionStore;
      const refused = yield* intents
        .issueSession({
          grant: { subject: J5_LINK_PAIRING_SUBJECT, scopes: LEVEL_PERMISSIONS.viewer },
          credential: "credential-of-someone-removed",
          issue: sessions.issue({ scopes: LEVEL_PERMISSIONS.viewer }),
        })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "PairingIntentError" ? refused.reason : null,
        "no_person",
      );
    }),
  );

  it.effect("lets only a code an Owner's level backs approve an MCP client", () =>
    Effect.gen(function* () {
      const intents = yield* PairingIntents;
      const owner = yield* person("Owner two", [{ scope: { kind: "server" }, level: "owner" }]);
      const collaborator = yield* person("Collaborator", [
        { scope: { kind: "server" }, level: "collaborator" },
      ]);
      for (const [credential, personId] of [
        ["code-owner", owner.personId],
        ["code-collaborator", collaborator.personId],
      ] as const) {
        yield* intents.record({
          pairingLinkId: credential,
          credential,
          personId,
          linkId: null,
          ceiling: null,
        });
      }
      const grant = { subject: "one-time-token", scopes: LEVEL_PERMISSIONS.owner };
      assert.isTrue(yield* intents.approvesMcpClient(grant, "code-owner"));
      assert.isFalse(yield* intents.approvesMcpClient(grant, "code-collaborator"));
      // A J5 link's credential holds what its level gives, not what an Owner chose to hand out.
      assert.isFalse(
        yield* intents.approvesMcpClient(
          { subject: J5_LINK_PAIRING_SUBJECT, scopes: LEVEL_PERMISSIONS.collaborator },
          "code-from-a-link",
        ),
      );
      // A code with no person recorded is the server's own, as upstream issues it.
      assert.isTrue(yield* intents.approvesMcpClient(grant, "code-from-the-startup-link"));

      // An Owner lowered since making a code no longer backs it, even typed in lowercase.
      const lowered = yield* person("Lowered owner", [
        { scope: { kind: "server" }, level: "owner" },
      ]);
      yield* intents.record({
        pairingLinkId: "pairing:lowered-owner",
        credential: "AUTO-Q8RZ3NWD5KTC",
        personId: lowered.personId,
        linkId: null,
        ceiling: null,
      });
      yield* (yield* Access).setLevel({
        personId: lowered.personId,
        scope: { kind: "server" },
        level: "collaborator",
      });
      assert.isFalse(yield* intents.approvesMcpClient(grant, "auto-q8rz3nwd5ktc"));
    }),
  );

  it.effect(
    "records a Connections link as its Owner's, and refuses one from anyone else (People and access AC5)",
    () =>
      Effect.gen(function* () {
        const intents = yield* PairingIntents;
        const maker = yield* person("Maker", [{ scope: { kind: "server" }, level: "owner" }]);
        const laptop = yield* device(maker.personId, LEVEL_PERMISSIONS.owner);
        yield* intents.recordForCreator({
          creator: laptop.identity,
          pairingLinkId: "pairing:connections",
          credential: "credential-connections",
          scopes: [AuthOrchestrationReadScope],
        });
        const intent = yield* intents.intentOf("credential-connections");
        assert.strictEqual(intent?.personId, maker.personId);
        assert.deepStrictEqual(intent?.ceiling, [AuthOrchestrationReadScope]);
        assert.isFalse(intent?.pairedOnMachine);

        // A session that is no person's: a peer server's, the CLI's own, a device no one placed.
        // And a person's below Owner, even one whose device holds the permission to make links.
        const collaborator = yield* person("Below", [
          { scope: { kind: "server" }, level: "collaborator" },
        ]);
        const makers = [
          yield* device(null, [AuthOrchestrationReadScope], { subject: "peer:home" }),
          yield* device(null, LEVEL_PERMISSIONS.owner, { subject: "cli-issued-session" }),
          yield* device(null, LEVEL_PERMISSIONS.owner),
          yield* device(collaborator.personId, LEVEL_PERMISSIONS.owner),
        ];
        for (const [index, made] of makers.entries()) {
          const refused = yield* intents
            .recordForCreator({
              creator: made.identity,
              pairingLinkId: `pairing:refused-${String(index)}`,
              credential: `credential-refused-${String(index)}`,
              scopes: [AuthOrchestrationReadScope],
            })
            .pipe(Effect.flip);
          assert.strictEqual(refused.reason, "not_an_owner");
          assert.isNull(yield* intents.intentOf(`credential-refused-${String(index)}`));
        }
      }),
  );

  it.effect("refuses a Connections link whose maker was removed while it was made", () =>
    Effect.gen(function* () {
      const intents = yield* PairingIntents;
      const access = yield* Access;
      const maker = yield* person("Leaving", [{ scope: { kind: "server" }, level: "owner" }]);
      const laptop = yield* device(maker.personId, LEVEL_PERMISSIONS.owner);
      // Upstream has minted the link; the maker is removed before J5 records whose it is.
      yield* access.removePerson(maker.personId);
      const refused = yield* recordConnectionsLinkCreator({
        creator: laptop.identity,
        link: { id: "pairing:late", credential: "credential-late" },
        scopes: LEVEL_PERMISSIONS.owner,
      }).pipe(Effect.flip);
      // Upstream's handler revokes a link whose maker is not recorded, and tells the maker why.
      assert.isTrue(isConnectionsLinkRefusal(refused));
      assert.isNull(yield* intents.intentOf("credential-late"));
    }),
  );

  it.effect(
    "records a link made while its maker's device is ending as the maker's, never no one's",
    () =>
      Effect.gen(function* () {
        const intents = yield* PairingIntents;
        const sessions = yield* SessionStore.SessionStore;
        const maker = yield* person("Ending", [{ scope: { kind: "server" }, level: "owner" }]);
        const laptop = yield* device(maker.personId, LEVEL_PERMISSIONS.owner);
        // Upstream's revoke waits here; the gate cuts the laptop loose only once it has ended.
        const revoking = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        const auth = yield* EnvironmentAuth.EnvironmentAuth.pipe(
          Effect.provide(
            AccessGate.layerGatedEnvironmentAuth.pipe(
              Layer.provide(
                Layer.mock(EnvironmentAuth.EnvironmentAuth)({
                  revokeSession: (sessionId) =>
                    Deferred.succeed(revoking, undefined).pipe(
                      Effect.andThen(Deferred.await(resume)),
                      Effect.andThen(sessions.revoke(sessionId)),
                      Effect.orDie,
                    ),
                }),
              ),
            ),
          ),
        );

        // Another device ends the laptop just as upstream has minted a link on it.
        const ending = yield* auth.revokeSession(laptop.sessionId).pipe(Effect.forkChild);
        yield* Deferred.await(revoking);
        // The record runs while the revoke is paused, with the laptop still live and still its
        // person's: a session is cut loose only after upstream has ended it.
        const recording = yield* recordConnectionsLinkCreator({
          creator: laptop.identity,
          link: { id: "pairing:ending", credential: "credential-ending" },
          scopes: LEVEL_PERMISSIONS.owner,
        }).pipe(Effect.forkChild({ startImmediately: true }));
        yield* Deferred.succeed(resume, undefined);
        yield* Fiber.join(ending);

        yield* Fiber.join(recording);
        assert.strictEqual(
          (yield* intents.intentOf("credential-ending"))?.personId,
          maker.personId,
          "the link was recorded as no one's",
        );
      }),
  );

  it.effect("keeps a device that paired again on its key after upstream ended the old one", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const sql = yield* SqlClient.SqlClient;
      const holder = yield* person("Rekeyed", [{ scope: { kind: "server" }, level: "owner" }]);
      const dpop = { method: "dpop-access-token" } as const;
      const ended = yield* device(holder.personId, LEVEL_PERMISSIONS.owner, dpop);
      yield* sessions.revoke(ended.sessionId);
      // Paired on the same key once upstream's revoke committed, before J5 cuts the key loose.
      const paired = yield* device(holder.personId, LEVEL_PERMISSIONS.owner, dpop);
      const auth = yield* EnvironmentAuth.EnvironmentAuth.pipe(
        Effect.provide(
          AccessGate.layerGatedEnvironmentAuth.pipe(
            Layer.provide(
              Layer.mock(EnvironmentAuth.EnvironmentAuth)({
                revokeConnectDevice: () => Effect.succeed(true),
                revokeOtherClientSessions: () => Effect.succeed(0),
              }),
            ),
          ),
        ),
      );
      const bound = (sessionId: string) =>
        sql<{ readonly n: number }>`
          SELECT COUNT(*) AS n FROM j5_a2a_person_session WHERE session_id = ${sessionId}
        `.pipe(Effect.map((rows) => rows[0]?.n ?? 0));

      yield* auth.revokeConnectDevice("test-key");
      assert.deepStrictEqual(
        [yield* bound(ended.sessionId), yield* bound(paired.sessionId)],
        [0, 1],
      );

      // Revoke every other client: only ended sessions lose their person.
      const again = yield* device(holder.personId, LEVEL_PERMISSIONS.owner, dpop);
      yield* sessions.revoke(again.sessionId);
      const caller = yield* device(holder.personId, LEVEL_PERMISSIONS.owner);
      yield* auth.revokeOtherClientSessions(caller.sessionId);
      assert.deepStrictEqual(
        [yield* bound(again.sessionId), yield* bound(paired.sessionId)],
        [0, 1],
      );
    }),
  );
});

it.effect("reports an MCP approval check it could not read as a server error, not a refusal", () =>
  Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const pairing = yield* auth.issuePairingCredential({ access: "full-access" });

    const error = yield* auth
      .consumeMcpApprovalCode(pairing.credential, "full-access")
      .pipe(Effect.flip);
    assert.isTrue(EnvironmentAuth.isServerAuthInternalError(error));
  }).pipe(
    Effect.provide(
      EnvironmentAuth.layer.pipe(
        Layer.provide(
          Layer.mock(PairingIntents)({
            approvesMcpClient: () => Effect.fail(new PairingIntentError({ reason: "storage" })),
          }),
        ),
        Layer.provide(ManagedPolicy.layerTest()),
        Layer.provide(SqlitePersistence.layerMemory),
        Layer.provide(ServerSecretStore.layer),
        Layer.provide(ServerEnvironment.layerIdentity),
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "j5-mcp-approval-" })),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);
