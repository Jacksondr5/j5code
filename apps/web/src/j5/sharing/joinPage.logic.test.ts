import type { LinkDescription } from "@t3tools/contracts/j5";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { joinPageState } from "./joinPage.logic";

const link = (overrides: Partial<LinkDescription>): LinkDescription => ({
  serverName: "openclaw",
  kind: "invite",
  use: "one",
  opens: {
    kind: "thread",
    threadTitle: "Replay fixture: proposed_plan",
    projectTitle: "Live test repo",
    projectIcon: null,
    projectFaviconUrl: null,
  },
  level: "collaborator",
  personName: "Marco R.",
  device: { state: "unpaired" },
  expiresAt: DateTime.makeUnsafe("2026-10-25T00:00:00Z"),
  signIn: null,
  ...overrides,
});

describe("what the pairing page does with a link", () => {
  it("hands an ordinary pairing link to upstream without asking", () => {
    expect(joinPageState({ marked: false, status: 200, body: link({}) })).toEqual({
      kind: "upstream",
    });
  });

  it("shows one state for every link that does not work", () => {
    expect(joinPageState({ marked: true, status: 404, body: { error: "link_refused" } })).toEqual({
      kind: "dead",
    });
    // A link an older server describes for joining without a sign-in (J5 Connect AC170).
    expect(joinPageState({ marked: true, status: 200, body: link({}) })).toEqual({ kind: "dead" });
  });

  it("tells an invitation already used apart from one that ended (J5 Connect AC23)", () => {
    expect(
      joinPageState({ marked: true, status: 410, body: { error: "invitation_used" } }),
    ).toEqual({ kind: "invitation-used" });
    expect(
      joinPageState({ marked: true, status: 404, body: { error: "invitation_ended" } }),
    ).toEqual({ kind: "invitation-ended" });
  });

  it("starts no sign-in on any paired browser, suspended or not (J5 Connect AC58, AC172)", () => {
    const signIn = { host: "connect.example.test" };
    const paired = { state: "paired", name: "Priya K.", samePerson: false } as const;
    const state = (body: unknown, status = 200) => joinPageState({ marked: true, status, body });
    const here = { kind: "already-here", name: "Priya K.", server: "openclaw" };
    // For one person and for many alike, named by the description.
    expect(state(link({ signIn, device: paired }))).toEqual(here);
    expect(state(link({ signIn, use: "many", device: paired }))).toEqual(here);
    // Used or ended, told with who this browser is; the page reads the server's name itself.
    expect(state({ error: "invitation_used", paired: { name: "Priya K." } }, 410)).toEqual({
      ...here,
      server: null,
    });
    expect(state({ error: "invitation_ended", paired: { name: null } }, 404)).toEqual({
      kind: "already-here",
      name: null,
      server: null,
    });
  });

  it("leaves a link to upstream when the server cannot be asked", () => {
    expect(joinPageState({ marked: true, status: null, body: null })).toEqual({ kind: "upstream" });
  });
});
