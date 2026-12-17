import { expect, it } from "vite-plus/test";

import {
  adjudicationAsks,
  commandsACrew,
  hasMoreThanExcerpt,
  isAskAlreadyClosed,
  pickShownAsk,
} from "./adjudicationDock.ts";

const ask = (
  exchangeId: string,
  overrides: Partial<{
    senderThreadId: string | null;
    status: "open" | "answered";
    urgency: "blocking" | "soon" | "fyi";
    openedAt: string;
  }> = {},
) => ({
  exchangeId,
  senderThreadId: "captain",
  status: "open" as const,
  urgency: "soon" as const,
  openedAt: "2026-10-27T10:00:00.000Z",
  ...overrides,
});

it("pins only this thread's open asks, most urgent first, then oldest", () => {
  const input = {
    items: [
      ask("later", { openedAt: "2026-10-27T10:05:00.000Z" }),
      ask("other-thread", { senderThreadId: "builder" }),
      ask("answered", { status: "answered" }),
      ask("fyi", { urgency: "fyi", openedAt: "2026-10-27T09:00:00.000Z" }),
      ask("blocking", { urgency: "blocking", openedAt: "2026-10-27T11:00:00.000Z" }),
      ask("first"),
      ask("exchange:j5-playbook:step"),
      ask("exchange:j5-playbook:persona:review"),
      ask("exchange:j5-playbook:elsewhere", { senderThreadId: "other" }),
    ],
    refused: [],
    threadId: "captain",
    hasWords: () => false,
  };
  const pinned = (includeOrdinaryAsks: boolean) =>
    adjudicationAsks({ ...input, includeOrdinaryAsks }).map((item) => item.exchangeId);
  const decisions = ["exchange:j5-playbook:persona:review", "exchange:j5-playbook:step"];
  expect(pinned(true)).toEqual(["blocking", ...decisions, "first", "later", "fyi"]);
  expect(pinned(false)).toEqual(decisions);
  expect(adjudicationAsks({ ...input, includeOrdinaryAsks: true, threadId: null })).toEqual([]);
});

it("keeps an ask a refused answer left behind only while its words are in the box", () => {
  const input = {
    includeOrdinaryAsks: true,
    items: [ask("open", { openedAt: "2026-10-27T10:05:00.000Z" })],
    refused: [ask("closed"), ask("open", { openedAt: "2026-10-27T10:05:00.000Z" })],
    threadId: "captain",
  };
  expect(
    adjudicationAsks({ ...input, hasWords: () => true }).map((item) => item.exchangeId),
  ).toEqual(["closed", "open"]);
  expect(
    adjudicationAsks({ ...input, hasWords: () => false }).map((item) => item.exchangeId),
  ).toEqual(["open"]);
});

it("shows the oldest ask in full, or the one the person picked while it is still pinned", () => {
  const asks = [ask("first"), ask("second"), ask("third")];
  expect(pickShownAsk([], null)).toBeNull();
  expect(pickShownAsk(asks, null)?.shown.exchangeId).toBe("first");
  expect(pickShownAsk(asks, null)?.others.map((item) => item.exchangeId)).toEqual([
    "second",
    "third",
  ]);
  expect(pickShownAsk(asks, "second")?.shown.exchangeId).toBe("second");
  expect(pickShownAsk(asks, "gone")?.shown.exchangeId).toBe("first");
  expect(pickShownAsk([ask("only")], null)?.next).toBeNull();
});

it("moves through every pinned ask from the more-questions row, wrapping to the oldest", () => {
  const asks = [ask("first"), ask("second"), ask("third")];
  const visited: Array<string> = [];
  let picked: string | null = null;
  for (let step = 0; step < 4; step += 1) {
    const view: ReturnType<typeof pickShownAsk<(typeof asks)[number]>> = pickShownAsk(asks, picked);
    visited.push(view!.shown.exchangeId);
    picked = view!.next!.exchangeId;
  }
  expect(visited).toEqual(["first", "second", "third", "first"]);
});

it("offers the full question only for a body longer than the three-line excerpt", () => {
  expect(hasMoreThanExcerpt("One short line.")).toBe(false);
  expect(hasMoreThanExcerpt("a\nb\nc")).toBe(false);
  expect(hasMoreThanExcerpt("a\nb\nc\nd")).toBe(true);
  expect(hasMoreThanExcerpt("x".repeat(241))).toBe(true);
});

it("reads the server's closed-ask refusals as already answered and nothing else", () => {
  expect(isAskAlreadyClosed({ _tag: "J5ActionError", code: "A2AExchangeNotOpenError" })).toBe(true);
  expect(isAskAlreadyClosed({ code: "A2AAskAnsweredError" })).toBe(true);
  expect(isAskAlreadyClosed({ code: "A2AAskNotYoursError" })).toBe(false);
  expect(isAskAlreadyClosed(new Error("offline"))).toBe(false);
  expect(isAskAlreadyClosed(null)).toBe(false);
});

it("pins asks only in a Captain's thread, not a Crew member's or a plain agent's", () => {
  const crew = { crewInstanceId: "crew-1", crewName: "Steer" };
  expect(commandsACrew({ kind: "captain", crews: [crew] })).toBe(true);
  expect(commandsACrew({ kind: "captain", crews: [] })).toBe(false);
  expect(commandsACrew({ kind: "member", seat: "Builder", crew })).toBe(false);
  expect(commandsACrew(undefined)).toBe(false);
});
