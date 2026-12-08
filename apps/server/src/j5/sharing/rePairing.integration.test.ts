import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeDevice } from "../test-support/deviceClient.ts";
import { startServer } from "../test-support/serverHarness.ts";

describe("a browser that pairs again", () => {
  it.effect("closes the socket another tab holds on the session it replaced (#1221)", () =>
    Effect.gen(function* () {
      const server = yield* startServer;
      const browser = makeDevice(server);
      yield* browser.pair(yield* server.startupCredential);
      const otherTab = yield* browser.openSocket;
      if (otherTab.kind !== "open") return assert.fail(`refused: ${String(otherTab.status)}`);

      // Upstream ends the old session inside J5's pairing transaction.
      yield* browser.pair(yield* server.startupCredential);
      yield* otherTab.closed;
      assert.isTrue((yield* browser.session).authenticated);
    }),
  );
});
