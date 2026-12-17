import { PLAYBOOK_EXCHANGE_PREFIX, type ThreadCrewMembership } from "@t3tools/contracts/j5";

interface AskLike {
  readonly exchangeId: string;
  readonly senderThreadId: string | null;
  readonly status: "open" | "answered";
  readonly urgency: "blocking" | "soon" | "fyi";
  readonly openedAt: string;
}

const URGENCY_ORDER = { blocking: 0, soon: 1, fyi: 2 } as const;

/** The excerpt is three lines; a body past that, or very long, offers "Show full question". */
const EXCERPT_LINES = 3;
const EXCERPT_CHARACTERS = 240;

export const hasMoreThanExcerpt = (message: string): boolean =>
  message.split("\n").length > EXCERPT_LINES || message.length > EXCERPT_CHARACTERS;

/**
 * The asks pinned above a thread's composer, most urgent first, then oldest: the open asks this
 * thread made to the person, read from the same list the Inbox shows, plus an ask a refused answer
 * left behind for as long as the person's words are still in its box.
 */
export function adjudicationAsks<Ask extends AskLike>(input: {
  readonly includeOrdinaryAsks: boolean;
  readonly items: ReadonlyArray<Ask>;
  readonly refused: ReadonlyArray<Ask>;
  readonly threadId: string | null | undefined;
  readonly hasWords: (exchangeId: string) => boolean;
}): ReadonlyArray<Ask> {
  if (input.threadId == null) return [];
  const open = input.items.filter(
    (item) =>
      item.status === "open" &&
      item.senderThreadId === input.threadId &&
      (input.includeOrdinaryAsks || item.exchangeId.startsWith(PLAYBOOK_EXCHANGE_PREFIX)),
  );
  const openIds = new Set(open.map((item) => item.exchangeId));
  const kept = input.refused.filter(
    (item) => !openIds.has(item.exchangeId) && input.hasWords(item.exchangeId),
  );
  // A fresh array, sorted in place: Hermes has no `toSorted`.
  return [...open, ...kept].sort(
    (left, right) =>
      URGENCY_ORDER[left.urgency] - URGENCY_ORDER[right.urgency] ||
      left.openedAt.localeCompare(right.openedAt) ||
      left.exchangeId.localeCompare(right.exchangeId),
  );
}

/**
 * The ask shown in full, the rest behind the "more questions" row, and the one that row moves to:
 * the next after the shown ask, wrapping, so every ask is reachable. The person's pick wins while
 * it is still pinned; otherwise the first, so answering one returns to the first still open.
 */
export function pickShownAsk<Ask extends { readonly exchangeId: string }>(
  asks: ReadonlyArray<Ask>,
  pickedExchangeId: string | null,
): {
  readonly shown: Ask;
  readonly others: ReadonlyArray<Ask>;
  readonly next: Ask | null;
} | null {
  const index = Math.max(
    0,
    asks.findIndex((ask) => ask.exchangeId === pickedExchangeId),
  );
  const shown = asks[index];
  if (shown === undefined) return null;
  return {
    shown,
    others: asks.filter((ask) => ask !== shown),
    next: asks.length > 1 ? asks[(index + 1) % asks.length]! : null,
  };
}

/** The refusals that mean someone else's answer, or the agent's withdrawal, closed the ask first. */
const CLOSED_ASK_CODES: ReadonlySet<string> = new Set([
  "A2AExchangeNotOpenError",
  "A2AExchangeAlreadyAnsweredError",
  "A2AAskAnsweredError",
]);

export const isAskAlreadyClosed = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  typeof error.code === "string" &&
  CLOSED_ASK_CODES.has(error.code);

/** Only a Captain pins ordinary asks alongside Playbook decisions. */
export const commandsACrew = (membership: ThreadCrewMembership | undefined): boolean =>
  membership?.kind === "captain" && membership.crews.length > 0;
