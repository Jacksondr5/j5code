import { allowsJ5Connect } from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopManagedPolicy from "../app/DesktopManagedPolicy.ts";
import * as IpcChannels from "../ipc/channels.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";

/**
 * Whether this machine's managed policy lets the app sign in through the J5 Connect at `issuer`
 * (J5 Connect AC46, AC47), asked before the app opens a sign-in in the system browser. A policy
 * that can't be read allows none, as nothing fails open.
 */
export const j5ConnectAllowed = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.J5_CONNECT_ALLOWED_CHANNEL,
  payload: Schema.String,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.j5.j5ConnectAllowed")(function* (issuer: string) {
    const policy = yield* DesktopManagedPolicy.DesktopManagedPolicy;
    return yield* policy.read.pipe(
      Effect.map((found) => allowsJ5Connect(found?.document, issuer)),
      Effect.orElseSucceed(() => false),
    );
  }),
});
