import { assert, it } from "@effect/vitest";
import { ManagedPolicyFileError } from "@t3tools/shared/managedPolicyFile";
import * as Effect from "effect/Effect";

import * as DesktopManagedPolicy from "../app/DesktopManagedPolicy.ts";
import { j5ConnectAllowed } from "./j5ConnectPolicy.ts";

const ISSUER = "https://connect.example.test/public";

const policy = (j5Connect: string) => ({
  schemaVersion: 1 as const,
  organization: "Acme Corp",
  limits: { j5Connect },
});

// J5 Connect AC161, AC163, S35: the refusal says whether the policy names another J5 Connect or
// turns them off, and a policy that can't be read allows none.
it.effect("answers whether the machine's policy allows a J5 Connect, and if not, why", () =>
  Effect.gen(function* () {
    const ask = (found?: Parameters<typeof DesktopManagedPolicy.layerTest>[0]) =>
      j5ConnectAllowed.handler(ISSUER).pipe(Effect.provide(DesktopManagedPolicy.layerTest(found)));
    assert.deepEqual(
      [
        yield* ask(),
        yield* ask(policy(ISSUER)),
        yield* ask(policy("https://connect.example.test/company")),
        yield* ask(policy("disabled")),
        yield* ask(
          new ManagedPolicyFileError({
            path: "/test/policy.json",
            reason: "the file cannot be read",
          }),
        ),
      ],
      ["allowed", "allowed", "locked", "disabled", "disabled"],
    );
  }),
);
