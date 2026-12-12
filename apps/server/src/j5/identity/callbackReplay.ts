import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

/** How long a callback that finished answers a repeat of itself. */
export const CALLBACK_REPEAT_WINDOW = Duration.minutes(1);

interface Held<A, E> {
  readonly callback: string;
  readonly answer: Deferred.Deferred<A, E>;
  settledAt: number | null;
}

/**
 * A link-scanning or isolating proxy loads J5 Connect's return to the server before the person's
 * browser does, and the first load spends the state. So the same callback loaded again
 * within a minute gets the first load's answer, and one that comes while the first is running
 * waits for it. `callbackOf` names what must match besides the state. Failures aren't kept.
 */
export const replayCallback = <I extends { readonly state: string }, A, E>(
  callbackOf: (input: I) => string,
  run: (input: I) => Effect.Effect<A, E>,
) => {
  const held = new Map<string, Held<A, E>>();
  return Effect.fn("j5.identity.replayCallback")(function* (input: I) {
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        for (const [state, entry] of held) {
          if (
            entry.settledAt !== null &&
            now - entry.settledAt >= Duration.toMillis(CALLBACK_REPEAT_WINDOW)
          ) {
            held.delete(state);
          }
        }
        const answer = yield* Deferred.make<A, E>();
        const callback = callbackOf(input);
        const earlier = held.get(input.state);
        if (earlier !== undefined) {
          return yield* restore(
            earlier.callback === callback ? Deferred.await(earlier.answer) : run(input),
          );
        }
        const entry: Held<A, E> = { callback, answer, settledAt: null };
        held.set(input.state, entry);
        // Not interruptible: a proxy that hangs up must not leave the state spent unanswered.
        const exit = yield* Effect.exit(run(input));
        yield* Deferred.done(answer, exit);
        if (Exit.isSuccess(exit)) entry.settledAt = yield* Clock.currentTimeMillis;
        else held.delete(input.state);
        return yield* exit;
      }),
    );
  });
};
