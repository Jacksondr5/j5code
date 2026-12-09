import { describe, expect, it } from "vite-plus/test";

import {
  addSignInResultOf,
  appSignInRetryOf,
  desktopAppScheme,
  invitationResultOf,
  isSignInReturn,
  joinAddresses,
  pairingDoor,
  requestStatusOf,
  requestTicketOf,
  serverBaseFromHost,
  appOpenOf,
  asksToOpenAppOf,
  signInAppOf,
  signInDesktopOf,
  signInDescription,
  signInOutcomeOf,
  signInUrl,
} from "./signIn.ts";

describe("sign-in on the pairing page", () => {
  it("names the server, and the J5 Connect only when the server offers sign-in", () => {
    expect(
      signInDescription({
        signIn: { host: "connect.example.test", issuer: "https://connect.example.test" },
        serverLabel: "Test",
      }),
    ).toEqual({
      host: "connect.example.test",
      issuer: "https://connect.example.test",
      registered: true,
      serverLabel: "Test",
    });
    expect(
      signInDescription({
        signIn: {
          host: "connect.example.test",
          issuer: "https://connect.example.test",
          registered: false,
        },
        serverLabel: "Test",
      })?.registered,
    ).toBe(false);
    expect(signInDescription({ signIn: null, serverLabel: "Test" })).toEqual({
      host: null,
      issuer: null,
      registered: true,
      serverLabel: "Test",
    });
    expect(signInDescription("not a description")).toBeNull();
  });

  it("reads what the J5 Connect's return said, and nothing else", () => {
    for (const outcome of ["waiting", "declined", "ran-out", "failed"]) {
      expect(signInOutcomeOf(`https://j5.example.test/pair?j5-sign-in=${outcome}`)).toBe(outcome);
    }
    expect(signInOutcomeOf("https://j5.example.test/pair?j5-sign-in=not-let-in")).toBeNull();
    expect(signInOutcomeOf("https://j5.example.test/pair#token=abc")).toBeNull();
  });

  it("knows a sign-in's return, so a signed-out browser's old refusal doesn't cover it (S36)", () => {
    for (const returned of [
      "/pair?j5-sign-in=waiting#request=ticket-1",
      "/pair?j5-sign-in=failed",
      "/pair?j5-invitation=used",
      "/pair?j5-join=refused",
      "/pair?j5-add-sign-in=added",
    ]) {
      expect(isSignInReturn(`https://j5.example.test${returned}`), returned).toBe(true);
    }
    expect(isSignInReturn("https://j5.example.test/pair")).toBe(false);
    expect(isSignInReturn("https://j5.example.test/pair?j5-sign-in=not-let-in")).toBe(false);
  });

  it("finds the request's ticket in the fragment only", () => {
    expect(
      requestTicketOf("https://j5.example.test/pair?j5-sign-in=waiting#request=ticket-1"),
    ).toBe("ticket-1");
    expect(requestTicketOf("https://j5.example.test/pair?request=ticket-1")).toBeNull();
    expect(requestTicketOf("https://j5.example.test/pair?j5-sign-in=waiting#request=")).toBeNull();
  });

  it("doesn't show someone waiting the token form when the server doesn't answer", () => {
    const plain = "https://j5.example.test/pair";
    const waiting = `${plain}?j5-sign-in=waiting#request=ticket-1`;
    expect(pairingDoor(null, waiting)).toEqual({ kind: "unreachable" });
    expect(pairingDoor(null, plain)).toEqual({ kind: "token" });
    expect(pairingDoor({ host: null, registered: true }, waiting)).toEqual({ kind: "token" });
    expect(pairingDoor({ host: "connect.example.test", registered: true }, waiting)).toEqual({
      kind: "sign-in",
      host: "connect.example.test",
    });
    // J5 Connect S9: no sign-in at an address the server didn't register.
    expect(pairingDoor({ host: "connect.example.test", registered: false }, plain)).toEqual({
      kind: "elsewhere",
    });
  });

  it("reads a request's answer, with its dates", () => {
    const declined = requestStatusOf({
      kind: "declined",
      email: "grace@example.test",
      askAgainAt: "2026-12-05T15:00:00.000Z",
    });
    expect(declined?.kind).toBe("declined");
    expect(requestStatusOf({ kind: "let-in", credential: "c", appLink: null })).toEqual({
      kind: "let-in",
      credential: "c",
      appLink: null,
    });
    expect(requestStatusOf({ kind: "maybe" })).toBeNull();
  });

  it("reads adding a sign-in to yourself as it came back", () => {
    expect(addSignInResultOf("https://j5.example.test/pair?j5-add-sign-in=added")).toEqual({
      outcome: "added",
      personName: null,
    });
    expect(
      addSignInResultOf(
        "https://j5.example.test/pair?j5-add-sign-in=taken&j5-add-sign-in-name=Grace+Hopper",
      ),
    ).toEqual({ outcome: "taken", personName: "Grace Hopper" });
    expect(addSignInResultOf("https://j5.example.test/pair?j5-add-sign-in=maybe")).toBeNull();
  });

  it("reads an invitation's result, with its details from the fragment only", () => {
    expect(
      invitationResultOf(
        "https://j5.example.test/pair?j5-invitation=here&account=leak#token=c1&person=Kai",
      ),
    ).toEqual({ outcome: "here", email: null, personName: "Kai", credential: "c1" });
    expect(
      invitationResultOf(
        "https://j5.example.test/pair?j5-invitation=used#account=a%40example.test",
      ),
    ).toEqual({ outcome: "used", email: "a@example.test", personName: null, credential: null });
    expect(invitationResultOf("https://j5.example.test/pair?j5-invitation=maybe")).toBeNull();
  });

  it("starts at the server's sign-in path, carrying an app's scheme when it has one", () => {
    expect(signInUrl("https://j5.example.test/")).toBe(
      "https://j5.example.test/api/j5/identity/sign-in",
    );
    expect(signInUrl("http://192.0.2.4:3773", "j5code-dev")).toBe(
      "http://192.0.2.4:3773/api/j5/identity/sign-in?app=j5code-dev",
    );
    // Only the desktop app says what it is; a mobile app's link goes back to its auth session.
    expect(signInUrl("http://192.0.2.4:3773", "j5code", true)).toBe(
      "http://192.0.2.4:3773/api/j5/identity/sign-in?app=j5code&client=desktop",
    );
    expect(signInUrl("https://j5.example.test/", null, true)).toBe(
      "https://j5.example.test/api/j5/identity/sign-in",
    );
  });
});

describe("the address a joining server is offered at", () => {
  it("is the page's own only for the server serving the page", () => {
    const page = "https://j5.example.test/settings/people";
    const other = { route: "BearerConnectionTarget", httpBaseUrl: "http://192.0.2.4:3773/" };
    expect(joinAddresses({ servesPage: true, pageHref: page, reachedAt: other })).toEqual([
      "https://j5.example.test",
    ]);
    expect(joinAddresses({ servesPage: false, pageHref: page, reachedAt: other })).toEqual([
      "http://192.0.2.4:3773",
    ]);
    expect(joinAddresses({ servesPage: false, pageHref: page, reachedAt: null })).toEqual([]);
    // An SSH tunnel's loopback port changes with each tunnel, and a relay's address isn't the server's.
    for (const route of ["SshConnectionTarget", "RelayConnectionTarget"]) {
      const tunnel = { route, httpBaseUrl: "http://127.0.0.1:41234/" };
      expect(joinAddresses({ servesPage: false, pageHref: page, reachedAt: tunnel })).toEqual([]);
    }
    expect(
      joinAddresses({ servesPage: true, pageHref: "j5code://app/settings", reachedAt: null }),
    ).toEqual([]);
    // The desktop app's page is its own scheme, so its server is the address it reaches.
    expect(
      joinAddresses({
        servesPage: true,
        pageHref: "j5code://app/settings",
        reachedAt: { route: "PrimaryConnectionTarget", httpBaseUrl: "http://127.0.0.1:3773/" },
      }),
    ).toEqual(["http://127.0.0.1:3773"]);
  });
});

describe("sign-in from the desktop app", () => {
  it("knows its own scheme only inside the desktop app", () => {
    expect(desktopAppScheme("j5code:")).toBe("j5code");
    expect(desktopAppScheme("j5code-dev:")).toBe("j5code-dev");
    expect(desktopAppScheme("j5code-preview:")).toBe("j5code-preview");
    expect(desktopAppScheme("j5code-evil:")).toBeNull();
    expect(desktopAppScheme("https:")).toBeNull();
  });

  it("keeps the app a sign-in came back from, so the next try goes back to it", () => {
    expect(signInAppOf("https://j5.example.test/pair?j5-sign-in=waiting&app=j5code")).toBe(
      "j5code",
    );
    expect(signInAppOf("https://j5.example.test/pair?j5-sign-in=waiting&app=j5code-evil")).toBe(
      null,
    );
    expect(signInAppOf("https://j5.example.test/pair?j5-sign-in=waiting")).toBeNull();
    expect(
      signInDesktopOf("https://j5.example.test/pair?j5-sign-in=waiting&app=j5code&client=desktop"),
    ).toBe(true);
    expect(signInDesktopOf("https://j5.example.test/pair?j5-sign-in=waiting&app=j5code")).toBe(
      false,
    );
  });

  it("opens the app from its page only with an allowed app and a pairing link", () => {
    const pairingUrl = "https://j5.example.test/#token=fixture-token";
    const page = (query: string, link: string) =>
      `https://j5.example.test/pair?${query}#${new URLSearchParams({ "j5-pairing-url": link })}`;
    expect(appOpenOf(page("j5-open-app=j5code", pairingUrl))).toEqual({
      appLink: `j5code://pair?${new URLSearchParams({ pairingUrl })}`,
      pairingUrl,
    });
    expect(appOpenOf(page("j5-open-app=j5code-evil", pairingUrl))).toBeNull();
    expect(appOpenOf(page("j5-open-app=j5code", "javascript:alert(1)"))).toBeNull();
    const otherPort = "http://j5.example.test:3773/#token=fixture-token";
    expect(appOpenOf(page("j5-open-app=j5code", otherPort))).toEqual({
      appLink: `j5code://pair?${new URLSearchParams({ pairingUrl: otherPort })}`,
      pairingUrl: otherPort,
    });
    expect(
      appOpenOf(page("j5-open-app=j5code", "https://other.example.test/#token=fixture-token")),
    ).toBeNull();
    expect(
      appOpenOf(
        page(
          "j5-open-app=j5code",
          "https://j5.example.test/pair?host=other.example.test#token=fixture-token",
        ),
      ),
    ).toBeNull();
    expect(
      appOpenOf(page("j5-open-app=j5code", "wss://j5.example.test/#token=fixture-token")),
    ).toBeNull();
    expect(appOpenOf("https://j5.example.test/pair?j5-open-app=j5code")).toBeNull();
    // The page stays a sign-in result once its fragment is gone from the address bar.
    expect(asksToOpenAppOf("https://j5.example.test/pair?j5-open-app=j5code")).toBe(true);
    expect(asksToOpenAppOf("https://j5.example.test/pair?j5-open-app=j5code-evil")).toBe(false);
  });

  it("shows an app's retry only for an outcome and an allowed app together", () => {
    expect(appSignInRetryOf("https://j5.example.test/pair?j5-sign-in=waiting&app=j5code")).toEqual({
      outcome: "waiting",
      app: "j5code",
    });
    expect(
      appSignInRetryOf("https://j5.example.test/pair?j5-sign-in=declined&app=j5code-preview"),
    ).toEqual({ outcome: "declined", app: "j5code-preview" });
    expect(appSignInRetryOf("https://j5.example.test/pair?j5-sign-in=waiting")).toBeNull();
    expect(appSignInRetryOf("https://j5.example.test/pair?app=j5code")).toBeNull();
    expect(
      appSignInRetryOf("https://j5.example.test/pair?j5-sign-in=waiting&app=j5code-evil"),
    ).toBeNull();
  });

  it("turns a typed host into a server address", () => {
    expect(serverBaseFromHost("j5.example.test")).toBe("https://j5.example.test");
    // A name goes to HTTPS, with a port too, as upstream reads a host; only this machine and an
    // IP address stay plain HTTP.
    expect(serverBaseFromHost("j5.example.test:3773")).toBe("https://j5.example.test:3773");
    expect(serverBaseFromHost("192.0.2.4:3773")).toBe("http://192.0.2.4:3773");
    expect(serverBaseFromHost("localhost:3773")).toBe("http://localhost:3773");
    expect(serverBaseFromHost("http://j5.example.test/pair")).toBe("http://j5.example.test");
    expect(serverBaseFromHost("  ")).toBeNull();
  });
});
