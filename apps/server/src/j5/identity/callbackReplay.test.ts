import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { replayCallback } from "./callbackReplay.ts";

const callback = { state: "state", code: "code" };

/** A callback whose first run waits at `gate`, counting its runs; it fails for code "refused". */
const gated = Effect.fn("test.gated")(function* () {
  const gate = yield* Deferred.make<void>();
  const started = yield* Deferred.make<void>();
  let runs = 0;
  const replay = replayCallback(
    (input: typeof callback) => input.code,
    (input) =>
      Effect.gen(function* () {
        runs += 1;
        yield* Deferred.succeed(started, undefined);
        yield* Deferred.await(gate);
        if (input.code === "refused") return yield* Effect.fail("refused" as const);
        return `answer ${runs}`;
      }),
  );
  return { replay, gate, started, runs: () => runs };
});

it.effect("a repeat that comes while the first runs waits for it, even if the first hangs up", () =>
  Effect.gen(function* () {
    const { replay, gate, started, runs } = yield* gated();
    const first = yield* Effect.forkChild(replay(callback));
    yield* Deferred.await(started);
    const repeat = yield* Effect.forkChild(replay(callback));
    // The proxy hangs up: its load still finishes, and the browser's gets its answer.
    first.interruptUnsafe();
    yield* Deferred.succeed(gate, undefined);
    yield* Fiber.await(first);
    assert.strictEqual(yield* Fiber.join(repeat), "answer 1");
    assert.strictEqual(runs(), 1);
  }),
);

it.effect("a failed callback isn't kept, and another code for the state isn't replayed", () =>
  Effect.gen(function* () {
    const { replay, gate, runs } = yield* gated();
    yield* Deferred.succeed(gate, undefined);
    const refused = { state: "state", code: "refused" };
    assert.strictEqual(yield* Effect.flip(replay(refused)), "refused");
    assert.strictEqual(yield* Effect.flip(replay(refused)), "refused");
    assert.strictEqual(runs(), 2);
    assert.strictEqual(yield* replay(callback), "answer 3");
    assert.strictEqual(yield* replay({ state: "state", code: "other" }), "answer 4");
    assert.strictEqual(yield* replay(callback), "answer 3");
  }),
);
