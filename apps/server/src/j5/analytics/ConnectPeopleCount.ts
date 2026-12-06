/**
 * Records `j5.connect.people` soon after the server starts and once a day after: how many people the
 * server has, and how many of them have a J5 Connect account (J5 Connect AC54). It says how many
 * servers still have people to move, and goes when adding a sign-in to yourself goes.
 */
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AnalyticsService } from "../../telemetry/AnalyticsService.ts";
import { connectKind } from "../identity/connectAnalytics.ts";

const FIRST_COUNT_AFTER = Duration.minutes(15);

const Counts = Schema.Struct({
  people: Schema.Number,
  withAccount: Schema.Number,
  issuer: Schema.NullOr(Schema.String),
});
const decodeCounts = Schema.decodeUnknownEffect(Counts);

export interface ConnectPeopleCountShape {
  /** Counts the server's people and records the count. */
  readonly record: Effect.Effect<void>;
}

export class ConnectPeopleCount extends Context.Service<
  ConnectPeopleCount,
  ConnectPeopleCountShape
>()("t3/j5/analytics/ConnectPeopleCount") {}

const makeLayer = (daemon: boolean) =>
  Layer.effect(
    ConnectPeopleCount,
    Effect.gen(function* () {
      const analytics = yield* AnalyticsService;
      const sql = yield* SqlClient.SqlClient;

      const record = Effect.gen(function* () {
        const rows = yield* sql`
          SELECT
            (SELECT COUNT(*) FROM j5_a2a_human_person WHERE removed_at IS NULL) AS "people",
            (
              SELECT COUNT(DISTINCT account.person_id)
              FROM j5_identity_account AS account
              JOIN j5_a2a_human_person AS person
                ON person.person_id = account.person_id AND person.removed_at IS NULL
            ) AS "withAccount",
            (SELECT issuer FROM j5_identity_connect) AS "issuer"
        `;
        const counts = yield* decodeCounts(rows[0]);
        yield* analytics.record("j5.connect.people", {
          people: counts.people,
          withAccount: counts.withAccount,
          withoutAccount: counts.people - counts.withAccount,
          connect: counts.issuer === null ? "none" : connectKind(counts.issuer),
        });
      }).pipe(
        Effect.withSpan("j5.analytics.connectPeopleCount"),
        Effect.catchCause((cause) =>
          Effect.logWarning("J5 Connect people count skipped", { cause }),
        ),
      );

      // The first count waits a while: until the desktop app's shell says whether usage data is
      // on, the server sends nothing, and a count dropped then would wait a day for the next.
      if (daemon) {
        yield* Effect.sleep(FIRST_COUNT_AFTER).pipe(
          Effect.andThen(record.pipe(Effect.repeat(Schedule.spaced(Duration.days(1))))),
          Effect.forkScoped,
        );
      }

      return ConnectPeopleCount.of({ record });
    }),
  );

/** For tests, which take the count themselves. */
export const manualLayer = makeLayer(false);
export const layer = makeLayer(true);
