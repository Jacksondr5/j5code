import { describe, expect, it, vi } from "vite-plus/test";

const browser = vi.hoisted(() => ({
  openAuthSessionAsync: vi.fn(),
}));
vi.mock("expo-web-browser", () => browser);
vi.mock("expo-constants", () => ({ default: { expoConfig: { scheme: "j5code-dev" } } }));

import { m as resolve } from "../../i18n/messages";
import { appScheme, isSignInReturn, signInThroughBrowser } from "./signInThroughBrowser";

const BASE = "https://j5.example.test";
const JOINED = {
  serverLabel: "Test",
  signIn: { host: "connect.example.test", issuer: "https://connect.example.test" },
};

function setup(description: unknown, session?: { type: string; url?: string }) {
  browser.openAuthSessionAsync.mockReset();
  if (session !== undefined) browser.openAuthSessionAsync.mockResolvedValue(session);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      description === null
        ? new Response(null, { status: 502 })
        : new Response(JSON.stringify(description), { status: 200 }),
    ),
  );
}

describe("signing in to add a server from the app (J5 Connect AC10)", () => {
  it("starts at the server's sign-in with this build's scheme, and takes only its own pairing link back", async () => {
    expect(appScheme()).toBe("j5code-dev");
    const pairingUrl = "https://j5.example.test/pair#token=PAIRCODE";
    setup(JOINED, {
      type: "success",
      url: `j5code-dev://pair?pairingUrl=${encodeURIComponent(pairingUrl)}`,
    });
    expect(await signInThroughBrowser(BASE, "j5code-dev", resolve)).toEqual({ pairingUrl });
    expect(browser.openAuthSessionAsync).toHaveBeenCalledWith(
      "https://j5.example.test/api/j5/identity/sign-in?app=j5code-dev",
      "j5code-dev://pair",
    );

    const refused = { note: "The sign-in came back without a way to add Test. Try again." };
    for (const url of [
      "j5code-dev://elsewhere?pairingUrl=x",
      // Another build's scheme, and a pairing link for a server other than the one signed in at.
      `j5code://pair?pairingUrl=${encodeURIComponent(pairingUrl)}`,
      `j5code-dev://pair?pairingUrl=${encodeURIComponent("https://other.example.test/pair#token=PAIRCODE")}`,
    ]) {
      setup(JOINED, { type: "success", url });
      expect(await signInThroughBrowser(BASE, "j5code-dev", resolve)).toEqual(refused);
    }
  });

  it("opens no browser for a server that isn't joined or doesn't answer", async () => {
    // J5 Connect S9: joined, but at an address it didn't register.
    setup({ ...JOINED, signIn: { ...JOINED.signIn, addressRegistered: false } });
    expect(await signInThroughBrowser(BASE, "j5code-dev", resolve)).toEqual({
      note: "To sign in to Test, use its own address, not j5.example.test.",
    });
    setup({ serverLabel: "Test", signIn: null });
    expect(await signInThroughBrowser(BASE, "j5code-dev", resolve)).toEqual({
      note: "j5.example.test hasn't joined a J5 Connect. Add it with a pairing code instead.",
    });
    setup(null);
    expect(await signInThroughBrowser(BASE, "j5code-dev", resolve)).toEqual({
      note: "Couldn't reach j5.example.test. Check the address and try again.",
    });
    expect(browser.openAuthSessionAsync).not.toHaveBeenCalled();
  });

  it("says to sign in again from the app when the browser is closed while waiting", async () => {
    setup(JOINED, { type: "dismiss" });
    expect(await signInThroughBrowser(BASE, "j5code-dev", resolve)).toEqual({
      note: "You're not signed in yet. If you're waiting for an owner of Test to let you in, sign in again here once they have.",
    });
  });
});

it("keeps a sign-in's return from the navigator, and nothing else", () => {
  expect(isSignInReturn("j5code-dev://pair?pairingUrl=https%3A%2F%2Fj5.example.test%2Fpair")).toBe(
    true,
  );
  expect(isSignInReturn("j5code-dev://threads/env-1/thread-1")).toBe(false);
  expect(isSignInReturn("j5code-dev://connections/new")).toBe(false);
});
