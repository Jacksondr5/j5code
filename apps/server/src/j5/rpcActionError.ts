import { J5_ACTION_FAILED, J5ActionError } from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";

/**
 * Turn a service failure into the error a J5 client action's RPC carries. A refusal (one of
 * `refusals`, or any failure when none are named) keeps its own words, and its `refusalCode` when
 * one tag covers refusals a client words apart. Anything else is the server's own failure: logged
 * here and sent as `J5_ACTION_FAILED` with the action's general words, which clients word themselves.
 */
export const failAsJ5ActionError =
  (options: { readonly refusals?: ReadonlyArray<string>; readonly failed: string }) =>
  (error: { readonly _tag: string; readonly message: string; readonly refusalCode?: string }) =>
    options.refusals === undefined || options.refusals.includes(error._tag)
      ? Effect.fail(
          new J5ActionError({ code: error.refusalCode ?? error._tag, message: error.message }),
        )
      : Effect.logError(options.failed, { cause: error }).pipe(
          Effect.andThen(
            Effect.fail(new J5ActionError({ code: J5_ACTION_FAILED, message: options.failed })),
          ),
        );

/** An error's own words for a person or agent; `String(error)` would prefix its class name. */
export const errorText = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);
