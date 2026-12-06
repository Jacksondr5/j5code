import { assert, it } from "@effect/vitest";
import { AuthOrchestrationReadScope, AuthStandardClientScopes } from "@t3tools/contracts";
import { LEVEL_PERMISSIONS, type PersonLevel } from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as PairingGrantStore from "../../auth/PairingGrantStore.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import { pairingLinkForPerson } from "./cliPairing.ts";
import { PairingIntents } from "./PairingIntents.ts";
import * as PersonAccess from "./PersonAccess.ts";
import { accessLayer, person } from "./test-support/accessHarness.ts";

/** `--scope` as given; left out, the command's default. */
const pair = (
  given: { readonly person?: string; readonly email?: string },
  scopes?: ReadonlyArray<(typeof AuthStandardClientScopes)[number]>,
  withoutPerson: "refuse" | "ask" = "refuse",
) =>
  Effect.gen(function* () {
    const grants = yield* PairingGrantStore.PairingGrantStore;
    return yield* pairingLinkForPerson({
      flags: {
        person: Option.fromUndefinedOr(given.person),
        email: Option.fromUndefinedOr(given.email),
      },
      scopes: { scopes: scopes ?? AuthStandardClientScopes, given: scopes !== undefined },
      mint: (minted) => grants.issueOneTimeToken({ scopes: [...minted] }),
      withoutPerson,
    });
  });

const refusal = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (error as { readonly message: string }).message),
  );

const atServer = (level: PersonLevel) => [{ scope: { kind: "server" as const }, level }];

/** Someone whose J5 Connect account is bound to them, with that account's verified email. */
const withAccount = Effect.fn("test.withAccount")(function* (
  name: string,
  level: PersonLevel,
  email: string | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const created = yield* person(name, atServer(level));
  yield* sql`
    INSERT INTO j5_identity_account (account_id, issuer, subject, email, name, person_id, bound_at)
    VALUES (
      ${`account:${name}`}, 'https://connect.example.test', ${name}, ${email}, ${name},
      ${created.personId}, '2026-12-01T00:00:00.000Z'
    )
  `;
  return created;
});

const linksMade = PairingGrantStore.PairingGrantStore.pipe(
  Effect.flatMap((grants) => grants.listActive()),
  Effect.map((links) => links.length),
);

it.layer(accessLayer)("j5 pair chooses an Owner", (it) => {
  it.effect("--email chooses an Owner with an account by its verified email (AC65)", () =>
    Effect.gen(function* () {
      const intents = yield* PairingIntents;
      const grants = yield* PairingGrantStore.PairingGrantStore;
      const ada = yield* withAccount("Ada", "owner", "ada@example.test");
      const made = yield* pair({ email: " ADA@example.test " });
      assert.strictEqual(
        made.said,
        "Made a link for a device of Ada, an Owner with the account ada@example.test. Whoever opens it pairs as them.",
      );
      assert.strictEqual((yield* intents.intentOf(made.link.credential))?.personId, ada.personId);
      const minted = (yield* grants.listActive()).find((link) => link.id === made.link.id);
      assert.deepStrictEqual([...(minted?.scopes ?? [])], [...LEVEL_PERMISSIONS.owner]);

      // An Owner with an account is chosen only by email (AC65, AC82).
      assert.include(
        yield* refusal(pair({ person: "Ada" })),
        "Ada has a J5 Connect account, so choose them with `j5 pair --email`.",
      );
      assert.include(
        yield* refusal(pair({ person: "Ada", email: "ada@example.test" })),
        "Give --email or --person, not both.",
      );
    }),
  );

  it.effect("--person chooses only an Owner with no account, by local name (AC66)", () =>
    Effect.gen(function* () {
      const intents = yield* PairingIntents;
      const sam = yield* person("Sam", atServer("owner"));
      const made = yield* pair({ person: " sam " });
      assert.strictEqual(
        made.said,
        "Made a link for a device of Sam, an Owner. Whoever opens it pairs as them.",
      );
      assert.strictEqual((yield* intents.intentOf(made.link.credential))?.personId, sam.personId);
    }),
  );

  it.effect(
    "refuses anyone but an Owner, adds no one, makes no link, and lists the Owners (AC82 to AC85)",
    () =>
      Effect.gen(function* () {
        const people = yield* PersonAccess.PersonAccess;
        yield* person("Owen", atServer("owner"));
        yield* person('Jo "JJ" Ray', atServer("owner"));
        yield* withAccount("Una", "owner", null);
        yield* withAccount("Quin", "owner", "q$uin@example.test");
        yield* withAccount("Cora", "collaborator", "cora@example.test");
        yield* person("Vic", atServer("viewer"));
        const everyone = (yield* people.listPeople).length;
        const links = yield* linksMade;

        const refusals = [
          yield* refusal(pair({})),
          yield* refusal(pair({ email: "cora@example.test" })),
          yield* refusal(pair({ person: "Vic" })),
          yield* refusal(pair({ person: "Newcomer" })),
          // `auth pairing create` with `--person` follows the same rules.
          yield* refusal(pair({ person: "Vic" }, undefined, "ask")),
          // An account with no verified email can't be chosen at all, so no `--email` is offered.
          yield* refusal(pair({ person: "Una" })),
        ];
        assert.include(refusals[0], "Choose the Owner this device is for");
        assert.include(refusals[1], "No Owner on this server has an account with the email");
        assert.include(refusals[2], "No Owner on this server with no account is called Vic.");
        assert.include(
          refusals[5],
          "Una has a J5 Connect account with no verified email, so the CLI can't choose them.",
        );
        assert.notInclude(refusals[5], "j5 pair --email");
        for (const message of refusals) {
          assert.include(message, "Owners on this server:");
          assert.include(message, '  Owen: --person "Owen"');
          // A name with a quote in it is printed as one shell word.
          assert.include(message, `  Jo "JJ" Ray: --person 'Jo "JJ" Ray'`);
          assert.include(message, "  Quin: --email 'q$uin@example.test'");
          assert.include(
            message,
            "  Una: has an account with no verified email, so the CLI can't choose them",
          );
          assert.notInclude(message, "Cora");
          assert.notInclude(message, "Vic:");
        }
        assert.strictEqual((yield* people.listPeople).length, everyone);
        assert.strictEqual(yield* linksMade, links);
      }),
  );

  it.effect("refuses an email more than one Owner's account has, and lists the Owners", () =>
    Effect.gen(function* () {
      yield* withAccount("Twin one", "owner", "twin@example.test");
      yield* withAccount("Twin two", "owner", "twin@example.test");
      const links = yield* linksMade;
      const message = yield* refusal(pair({ email: "twin@example.test" }));
      assert.include(
        message,
        "More than one Owner has an account with the email twin@example.test",
      );
      assert.include(message, "  Twin one: --email twin@example.test");
      assert.include(message, "  Twin two: --email twin@example.test");
      assert.strictEqual(yield* linksMade, links);
    }),
  );

  // quarantine: #1395 names are unique until it lands, so two Owners can't share a local name yet
  it.effect.skip(
    "refuses a name more than one Owner with no account has, and lists those Owners (AC67)",
    () =>
      Effect.gen(function* () {
        yield* person("Pat", atServer("owner"));
        yield* person("Pat", atServer("owner"));
        const message = yield* refusal(pair({ person: "Pat" }));
        assert.include(message, "More than one Owner with no account is called Pat");
        assert.strictEqual(message.match(/ {2}Pat \(/g)?.length, 2);
      }),
  );

  it.effect(
    "lets auth pairing create make upstream's link for a device of the first owner's (People and access AC5, and AC89's bare half)",
    () =>
      Effect.gen(function* () {
        const intents = yield* PairingIntents;
        const people = yield* PersonAccess.PersonAccess;
        const sessions = yield* SessionStore.SessionStore;
        const sql = yield* SqlClient.SqlClient;
        const owner = yield* people.firstOwner;
        const made = yield* pair({}, undefined, "ask");
        assert.include(made.said, "first owner");
        const intent = yield* intents.intentOf(made.link.credential);
        assert.strictEqual(intent?.personId, owner.personId);
        assert.isTrue(intent?.pairedOnMachine);
        assert.isNull(intent?.ceiling);

        // It pairs a device bound to the first owner as it is issued, and marked as paired on the
        // server's machine (J5 Connect AC56): nothing is left for the device to choose.
        const issued = yield* intents.issueSession({
          grant: { subject: "one-time-token", scopes: AuthStandardClientScopes },
          credential: made.link.credential,
          issue: sessions.issue({ scopes: AuthStandardClientScopes }),
        });
        const reach = yield* people.sessionReach({
          sessionId: issued.sessionId,
          subject: "one-time-token",
        });
        assert.strictEqual(reach.kind === "person" ? reach.person.personId : null, owner.personId);
        const [bound] = yield* sql<{ readonly paired_on_machine: number }>`
          SELECT paired_on_machine FROM j5_a2a_person_session WHERE session_id = ${issued.sessionId}
        `;
        assert.strictEqual(bound?.paired_on_machine, 1);

        // `--scope` caps it, as for anyone's link (AC90).
        const capped = yield* pair({}, [AuthOrchestrationReadScope], "ask");
        assert.deepStrictEqual(
          [...((yield* intents.intentOf(capped.link.credential))?.ceiling ?? [])],
          [AuthOrchestrationReadScope],
        );
      }),
  );

  it.effect("keeps --scope as the ceiling only when it was given (AC90)", () =>
    Effect.gen(function* () {
      const intents = yield* PairingIntents;
      yield* person("Ceiling owner", atServer("owner"));
      const followsLevel = yield* pair({ person: "Ceiling owner" });
      assert.isNull((yield* intents.intentOf(followsLevel.link.credential))?.ceiling);
      // Every default named by hand is a ceiling all the same.
      const capped = yield* pair({ person: "Ceiling owner" }, AuthStandardClientScopes);
      assert.deepStrictEqual(
        [...((yield* intents.intentOf(capped.link.credential))?.ceiling ?? [])],
        [...AuthStandardClientScopes],
      );
    }),
  );

  it.effect("makes no link when whose it is cannot be recorded", () =>
    Effect.gen(function* () {
      const grants = yield* PairingGrantStore.PairingGrantStore;
      const people = yield* PersonAccess.PersonAccess;
      const sql = yield* SqlClient.SqlClient;
      const gone = yield* person("Removed meanwhile", atServer("owner"));
      const failed = yield* pairingLinkForPerson({
        flags: { person: Option.some("Removed meanwhile") },
        scopes: { scopes: AuthStandardClientScopes, given: false },
        withoutPerson: "refuse",
        // Upstream makes the link; the person goes before it is recorded as theirs.
        mint: (minted) =>
          grants
            .issueOneTimeToken({ scopes: [...minted], label: "Removed meanwhile" })
            .pipe(
              Effect.tap(
                () =>
                  sql`UPDATE j5_a2a_human_person SET removed_at = 'now' WHERE person_id = ${gone.personId}`,
              ),
            ),
      }).pipe(Effect.flip);
      assert.strictEqual(failed._tag, "PairingIntentError");
      assert.isFalse(
        (yield* grants.listActive()).some((link) => link.label === "Removed meanwhile"),
      );
      assert.isNotNull(yield* people.readPerson(gone.personId));
    }),
  );
});
