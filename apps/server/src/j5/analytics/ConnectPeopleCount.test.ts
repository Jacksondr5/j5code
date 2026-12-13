import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import { AnalyticsService } from "../../telemetry/AnalyticsService.ts";
import { runJ5A2AMigrations } from "../a2a/Migrations.ts";
import { layer } from "./ConnectPeopleCount.ts";

it.effect("J5 Connect AC54: the count goes fifteen minutes after start, then each day", () =>
  Effect.gen(function* () {
    const recorded: Array<string> = [];
    yield* Effect.gen(function* () {
      yield* runJ5A2AMigrations();
      yield* TestClock.adjust("14 minutes");
      assert.deepStrictEqual(recorded, []);
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(recorded, ["j5.connect.people"]);
      yield* TestClock.adjust("23 hours");
      assert.lengthOf(recorded, 1);
      yield* TestClock.adjust("1 hour");
      assert.deepStrictEqual(recorded, ["j5.connect.people", "j5.connect.people"]);
    }).pipe(
      Effect.provide(
        layer.pipe(
          Layer.provide(
            Layer.succeed(
              AnalyticsService,
              AnalyticsService.of({
                record: (event) =>
                  Effect.sync(() => {
                    recorded.push(event);
                    return true;
                  }),
                flush: Effect.void,
                recordOwners: () => Effect.void,
              }),
            ),
          ),
          Layer.provideMerge(SqlitePersistence.layerMemory),
        ),
      ),
    );
  }),
);
