import type { LinkDescription } from "@t3tools/contracts/j5";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  asYourselfWords,
  joinPageState,
  joinRefusal,
  joinView,
  refusalWords,
} from "./joinPage.logic";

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

describe("what the join page asks", () => {
  it("offers the name an Owner gave, to confirm or change", () => {
    expect(joinView(link({}))).toEqual({ kind: "name", prefill: "Marco R.", placeholder: null });
  });

  it("asks someone opening a link for many what to call them", () => {
    expect(joinView(link({ use: "many", personName: null, level: "viewer" }))).toEqual({
      kind: "name",
      prefill: "",
      placeholder: "What should people and agents on openclaw call you?",
    });
  });

  it("lets a browser already on the server join a link for many as itself", () => {
    const description = link({
      use: "many",
      personName: null,
      level: "viewer",
      device: { state: "paired", name: "Priya K.", samePerson: false, reaches: false },
    });
    expect(joinView(description)).toEqual({ kind: "as-yourself", name: "Priya K." });
    expect(asYourselfWords(description, "Priya K.")).toBe(
      "You are already on openclaw as Priya K. This link adds Replay fixture: proposed_plan as a Viewer.",
    );
  });

  it("refuses a link for one person on a device that is someone else's", () => {
    expect(
      joinView(
        link({ device: { state: "paired", name: "Priya K.", samePerson: false, reaches: false } }),
      ),
    ).toEqual({ kind: "someone-elses", name: "Marco R." });
  });

  it("refuses a link for one person on a device that is already theirs", () => {
    expect(
      joinView(
        link({ device: { state: "paired", name: "Marco R.", samePerson: true, reaches: false } }),
      ),
    ).toEqual({
      kind: "already-yours",
    });
  });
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
  });

  it("tells an invitation already used apart from one that ended (J5 Connect AC23)", () => {
    expect(
      joinPageState({ marked: true, status: 410, body: { error: "invitation_used" } }),
    ).toEqual({ kind: "invitation-used" });
    expect(
      joinPageState({ marked: true, status: 404, body: { error: "invitation_ended" } }),
    ).toEqual({ kind: "invitation-ended" });
  });

  it("starts no sign-in on a paired browser an invitation adds nothing for (J5 Connect AC58)", () => {
    const signIn = { host: "connect.example.test" };
    const paired = (reaches: boolean) =>
      ({ state: "paired", name: "Priya K.", samePerson: false, reaches }) as const;
    const state = (body: unknown, status = 200) => joinPageState({ marked: true, status, body });
    const here = { kind: "already-here", name: "Priya K.", server: "openclaw" };
    // For one person, and for many to what they already reach, named by the description.
    expect(state(link({ signIn, device: paired(false) }))).toEqual(here);
    expect(state(link({ signIn, use: "many", device: paired(true) }))).toEqual(here);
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
    // An invitation for many that adds something still describes.
    expect(state(link({ signIn, use: "many", device: paired(false) })).kind).toBe("described");
  });

  it("leaves a link to upstream when the server cannot be asked", () => {
    expect(joinPageState({ marked: true, status: null, body: null })).toEqual({ kind: "upstream" });
  });
});

describe("a refused join", () => {
  it("says a name is taken in the server's name, and what to do if it is theirs", () => {
    const refusal = joinRefusal(409, { error: "name_taken" });
    expect(refusal).toBe("name_taken");
    expect(refusalWords(refusal!, link({ use: "many", personName: null }))).toBe(
      "Someone on openclaw already has that name. If it is yours, open the link on the device you paired before, or ask for a link for this device.",
    );
  });

  it("sends someone whose name a link for one person takes for a link of their own", () => {
    // A device already on the server is turned away by a link for one person.
    expect(refusalWords("name_taken", link({ use: "one", personName: null }))).toBe(
      "Someone on openclaw already has that name. If it is yours, ask whoever sent this link for a link for this device.",
    );
  });

  it("asks for a name when the join needed one", () => {
    const refusal = joinRefusal(400, { error: "invalid_request", message: "A name is needed." });
    expect(refusal).toBe("invalid_request");
    expect(refusalWords(refusal!, link({}))).toBe(
      "Give the name people and agents should call you, then join.",
    );
  });

  it("does not take an unknown refusal for one it knows", () => {
    expect(joinRefusal(409, { error: "something_new" })).toBeNull();
  });
});
