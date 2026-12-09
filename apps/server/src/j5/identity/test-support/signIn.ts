import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";

import type * as PersonAccess from "../../sharing/PersonAccess.ts";
import * as Identity from "../Identity.ts";
import * as FakeConnect from "./fakeConnect.ts";

/**
 * Sign-in steps over the `Identity` service and the fake J5 Connect, as a browser takes them,
 * for tests that drive the service directly.
 */

/** An address the server is reached at besides the ones it finds itself. */
export const SECOND_ADDRESS = "https://j5.example.test";

/** Joins the fake J5 Connect at `addresses` too, registering what the first try asks for. */
export const joinedAt = Effect.fn("test.joinedAt")(function* (addresses: ReadonlyArray<string>) {
  const identity = yield* Identity.Identity;
  const connect = yield* FakeConnect.FakeConnect;
  const join = identity.join({
    issuer: FakeConnect.ISSUER,
    clientId: FakeConnect.CLIENT_ID,
    clientSecret: FakeConnect.CLIENT_SECRET,
    addresses,
  });
  const first = yield* Effect.flip(join);
  if (first._tag !== "ReturnUrlsNotRegisteredError") return yield* Effect.die(first);
  for (const url of first.toRegister) connect.returnUrls.add(url);
  return yield* join;
});

/** Joins the fake J5 Connect at two addresses. */
export const joined = joinedAt([SECOND_ADDRESS]);

/** The first address the server registered with J5 Connect. */
export const firstOrigin = Effect.gen(function* () {
  const identity = yield* Identity.Identity;
  return new URL((yield* identity.state(null)).connect!.returnUrls[0]!).origin;
});

/** Starts a sign-in at `origin` and has J5 Connect sign `subject` in; returns its state and code. */
export const startedAs = Effect.fn("test.startedAs")(function* (
  subject: string,
  origin?: string,
  appScheme: string | null = null,
  desktop = false,
) {
  const identity = yield* Identity.Identity;
  const connect = yield* FakeConnect.FakeConnect;
  const at = origin ?? (yield* firstOrigin);
  const url = yield* identity.startSignIn({ origin: at, appScheme, desktop });
  return {
    origin: at,
    state: new URL(url).searchParams.get("state")!,
    code: connect.signIn(url, subject),
  };
});

/** One full sign-in by `subject` at the server's first address, as a browser would. */
export const signIn = Effect.fn("test.signIn")(function* (subject: string) {
  const identity = yield* Identity.Identity;
  return yield* identity.completeSignIn(yield* startedAs(subject));
});

/** A person's own device adds a sign-in to them, signing in as `subject` (J5 Connect AC50). */
export const addSignInAs = Effect.fn("test.addSignInAs")(function* (
  session: PersonAccess.SessionIdentity,
  subject: string,
) {
  const identity = yield* Identity.Identity;
  const connect = yield* FakeConnect.FakeConnect;
  const origin = yield* firstOrigin;
  const url = yield* identity.startAddSignIn({
    session,
    returnAddress: `${origin}/settings/people`,
  });
  const state = new URL(url).searchParams.get("state")!;
  // Known for what it is, so a failure on the way back still lands on adding a sign-in.
  assert.deepStrictEqual(yield* identity.signInStarted(state), {
    purpose: "attach",
    appScheme: null,
    desktop: false,
    invitation: false,
  });
  return yield* identity.completeSignIn({ origin, state, code: connect.signIn(url, subject) });
});
