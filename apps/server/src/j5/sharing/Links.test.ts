import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as PairingGrantStore from "../../auth/PairingGrantStore.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import { Links, mintPairingCredential } from "./Links.ts";
import { PairingIntents } from "./PairingIntents.ts";
import { People } from "./People.ts";
import * as PersonAccess from "./PersonAccess.ts";
import { anySessionId, peopleLayer, person, thread } from "./test-support/accessHarness.ts";

/** The first owner's desktop app, which is theirs by how it was issued. */
const ownerDesktop = { sessionId: anySessionId("owner-desktop"), subject: "desktop-bootstrap" };

const namedOwner = Effect.gen(function* () {
  const people = yield* PersonAccess.PersonAccess;
  const owner = yield* people.firstOwner;
  if (owner.displayName === null) {
    yield* people.setName({ personId: owner.personId, displayName: "Jackson" });
  }
  return owner;
});

/** The server joined to a J5 Connect, as a join commits it. */
const joined = SqlClient.SqlClient.use(
  (sql) => sql`
    INSERT OR IGNORE INTO j5_identity_connect (issuer, client_id, return_urls_json, joined_at)
    VALUES ('https://connect.example.test', 'j5-test-server', '[]', '2026-01-01T00:00:00.000Z')
  `,
);

const left = SqlClient.SqlClient.use((sql) => sql`DELETE FROM j5_identity_connect`);

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (error as { readonly _tag: string })._tag),
  );

const forMany = (scope: { readonly kind: "server" }) =>
  ({ kind: "invite", scope, level: "viewer", use: "many", name: null }) as const;

it.layer(peopleLayer)("Links", (it) => {
  it.effect("keeps an invitation to copy again, with its label, for seven days", () =>
    Effect.gen(function* () {
      const links = yield* Links;
      yield* namedOwner;
      yield* joined;
      const room = yield* thread("thread:room");
      const invite = yield* links.create(ownerDesktop, {
        kind: "invite",
        scope: { kind: "thread", threadId: room },
        level: "collaborator",
        use: "one",
        name: "The contractor",
      });

      const listed = (yield* links.list).find((link) => link.linkId === invite.linkId);
      assert.strictEqual(listed?.token, invite.token);
      assert.isTrue(listed?.signIn);
      // The label never names anyone (People and access AC53).
      assert.strictEqual(listed?.label, "The contractor");
      assert.isNull(listed?.personName);
      assert.strictEqual(
        invite.expiresAt.epochMilliseconds - invite.createdAt.epochMilliseconds,
        Duration.toMillis(Duration.days(7)),
      );
    }),
  );

  it.effect("gives an invitation for many Viewer only, and Owner only at server scope", () =>
    Effect.gen(function* () {
      const links = yield* Links;
      yield* namedOwner;
      yield* joined;
      const lecture = yield* thread("thread:lecture");
      const scope = { kind: "thread" as const, threadId: lecture };
      assert.strictEqual(
        yield* failure(
          links.create(ownerDesktop, {
            kind: "invite",
            scope,
            level: "collaborator",
            use: "many",
            name: null,
          }),
        ),
        "LinkForManyIsViewerError",
      );
      assert.strictEqual(
        yield* failure(
          links.create(ownerDesktop, { kind: "invite", scope, level: "owner", use: "one" }),
        ),
        "OwnerOutsideServerError",
      );
    }),
  );

  it.effect("makes no invitation on a server joined to no J5 Connect (J5 Connect AC76)", () =>
    Effect.gen(function* () {
      const links = yield* Links;
      yield* namedOwner;
      yield* left;
      const before = yield* links.list;
      assert.strictEqual(
        yield* failure(links.create(ownerDesktop, forMany({ kind: "server" }))),
        "SharingNeedsJ5ConnectError",
      );
      assert.deepStrictEqual(yield* links.list, before);
    }),
  );

  it.effect(
    "gives no level and raises no one on a server joined to no J5 Connect, and lowers (P&A AC34)",
    () =>
      Effect.gen(function* () {
        const people = yield* People;
        yield* left;
        const lee = yield* person("Lee", [{ scope: { kind: "server" }, level: "collaborator" }]);
        const room = yield* thread("thread:lee");
        const at =
          (scope: Parameters<People["Service"]["setLevel"]>[0]["scope"]) =>
          (level: "viewer" | "collaborator" | "owner") =>
            people.setLevel({ personId: lee.personId, scope, level });
        assert.strictEqual(
          yield* failure(at({ kind: "server" })("owner")),
          "SharingNeedsJ5ConnectError",
        );
        assert.strictEqual(
          yield* failure(at({ kind: "thread", threadId: room })("viewer")),
          "SharingNeedsJ5ConnectError",
        );
        yield* at({ kind: "server" })("collaborator");
        yield* at({ kind: "server" })("viewer");
        assert.deepStrictEqual(
          (yield* (yield* PersonAccess.PersonAccess).listLevels(lee.personId)).map(
            (held) => held.level,
          ),
          ["viewer"],
        );
      }),
  );

  it.effect(
    "answers a link made before links for people retired as one that doesn't work (J5 Connect AC8, AC170)",
    () =>
      Effect.gen(function* () {
        const links = yield* Links;
        const sql = yield* SqlClient.SqlClient;
        yield* namedOwner;
        yield* joined;
        const priya = yield* person("Priya", [{ scope: { kind: "server" }, level: "viewer" }]);
        yield* sql`
          INSERT INTO j5_a2a_link (link_id, token, kind, use, person_id, created_at, expires_at)
          VALUES ('link:old-device', 'old-device-token', 'device', 'one', ${priya.personId},
            '2026-01-01T00:00:00.000Z', '2999-01-01T00:00:00.000Z')
        `;
        yield* sql`
          INSERT INTO j5_a2a_link (
            link_id, token, kind, scope_kind, scope_id, level, use, offered_name, created_at,
            expires_at
          ) VALUES ('link:old-invite', 'old-invite-token', 'invite', 'server', '', 'viewer', 'one',
            'Sam', '2026-01-01T00:00:00.000Z', '2999-01-01T00:00:00.000Z')
        `;
        for (const token of ["old-device-token", "old-invite-token"]) {
          assert.strictEqual(yield* failure(links.describe(token, null)), "LinkRefusedError");
        }
        assert.isFalse((yield* links.list).some((link) => link.linkId.startsWith("link:old-")));
      }),
  );

  it.effect("answers every invitation that does not work alike, and revoking removes no one", () =>
    Effect.gen(function* () {
      const links = yield* Links;
      const sql = yield* SqlClient.SqlClient;
      yield* namedOwner;
      yield* joined;
      const gone = yield* thread("thread:gone");
      const open = (threadId = gone) =>
        links.create(ownerDesktop, {
          kind: "invite",
          scope: { kind: "thread", threadId },
          level: "viewer",
          use: "many",
          name: null,
        });
      const revoked = yield* open(yield* thread("thread:kept"));
      yield* links.revoke(revoked.linkId);
      const deleted = yield* open();
      yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at = 'now' WHERE thread_id = ${gone}`;
      const expiring = yield* links.create(ownerDesktop, {
        ...forMany({ kind: "server" }),
        lifetime: "1h",
      });
      yield* TestClock.adjust(Duration.hours(2));

      for (const token of [revoked.token, deleted.token, expiring.token]) {
        assert.strictEqual(yield* failure(links.describe(token, null)), "InvitationEndedError");
      }
      assert.strictEqual(yield* failure(links.describe("no-such-link", null)), "LinkRefusedError");
    }),
  );

  it.effect(
    "pairs nothing once an invitation is revoked, whether its credential was taken or not",
    () =>
      Effect.gen(function* () {
        const links = yield* Links;
        const grants = yield* PairingGrantStore.PairingGrantStore;
        const intents = yield* PairingIntents;
        const sessions = yield* SessionStore.SessionStore;
        yield* namedOwner;
        yield* joined;
        // A sign-in with the invitation mints its credential with the invitation's link id.
        const signedInWith = Effect.fn("test.signedInWith")(function* (name: string) {
          const invite = yield* links.create(ownerDesktop, forMany({ kind: "server" }));
          const newcomer = yield* person(name, [{ scope: { kind: "server" }, level: "viewer" }]);
          const credential = yield* mintPairingCredential({
            linkId: invite.linkId,
            signInAccountId: null,
            personId: newcomer.personId,
            name,
          });
          return { invite, credential };
        });
        const issue = (credential: string) =>
          Effect.gen(function* () {
            const grant = yield* grants.consume(credential);
            return yield* intents.issueSession({
              grant,
              credential,
              issue: sessions.issue({ subject: grant.subject, scopes: grant.scopes }),
            });
          });

        // Revoked between the sign-in and the exchange: the credential is revoked with it.
        const waiting = yield* signedInWith("Before");
        yield* links.revoke(waiting.invite.linkId);
        assert.strictEqual(
          (yield* grants.consume(waiting.credential).pipe(Effect.flip))._tag,
          "UnavailableBootstrapCredentialError",
        );

        // Revoked after upstream took the credential, before the session is issued.
        const taken = yield* signedInWith("During");
        const grant = yield* grants.consume(taken.credential);
        yield* links.revoke(taken.invite.linkId);
        const refused = yield* intents
          .issueSession({
            grant,
            credential: taken.credential,
            issue: sessions.issue({ subject: grant.subject, scopes: grant.scopes }),
          })
          .pipe(Effect.flip);
        assert.strictEqual(
          refused._tag === "PairingIntentError" ? refused.reason : null,
          "link_revoked",
        );

        // An invitation still in force still pairs its device.
        const kept = yield* signedInWith("Kept");
        const session = yield* issue(kept.credential);
        assert.include([...session.scopes], "orchestration:read");
      }),
  );
});
