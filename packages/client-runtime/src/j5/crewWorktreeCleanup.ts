import type { EnvironmentId } from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import type {
  CrewWorktreeCleanupEntry,
  CrewWorktreeCleanupItem,
  CrewWorktreeCleanupListResponse,
} from "@t3tools/contracts/j5";

import type { J5ReadSources } from "./readSources.ts";
import { failureText } from "./sharing.ts";

export type ScopedWorktreeCleanup = CrewWorktreeCleanupItem & {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly connected: boolean;
  readonly sourceReady: boolean;
};

export const worktreeCleanupKey = (item: Pick<ScopedWorktreeCleanup, "environmentId" | "id">) =>
  JSON.stringify([item.environmentId, item.id]);

/** Open ones oldest first, like asks of one urgency; decided ones newest first. */
export function mergeWorktreeCleanupSources(
  sources: J5ReadSources<typeof CrewWorktreeCleanupListResponse.Type>,
): ReadonlyArray<ScopedWorktreeCleanup> {
  return sources.sources
    .flatMap((source) =>
      (source.data?.items ?? []).map((item) => ({
        ...item,
        environmentId: source.environmentId,
        environmentLabel: source.environmentLabel,
        connected: source.connected,
        sourceReady: source.status === "ready",
      })),
    )
    .sort((left, right) =>
      left.status === "open"
        ? left.filedAt.localeCompare(right.filedAt)
        : (right.decidedAt ?? "").localeCompare(left.decidedAt ?? ""),
    );
}

/**
 * Where each cleanup shows. Open ones and those answered on this device stay in place; an answered
 * one shows as the decided read has it, or as its answer returned it until that read arrives. A
 * refused answer (`null`) waits for the decided read. The other decided ones go on the shelf.
 */
export function placeWorktreeCleanups(input: {
  readonly open: ReadonlyArray<ScopedWorktreeCleanup>;
  readonly decided: ReadonlyArray<ScopedWorktreeCleanup>;
  readonly answeredHere: ReadonlyMap<string, ScopedWorktreeCleanup | null>;
}) {
  const decidedByKey = new Map(input.decided.map((item) => [worktreeCleanupKey(item), item]));
  const openKeys = input.open.map(worktreeCleanupKey);
  const inPlace = [...new Set([...openKeys, ...input.answeredHere.keys()])].flatMap((key) => {
    const item = input.answeredHere.has(key)
      ? (decidedByKey.get(key) ?? input.answeredHere.get(key))
      : input.open[openKeys.indexOf(key)];
    return item === null || item === undefined ? [] : [item];
  });
  const shelf = input.decided.filter((item) => !input.answeredHere.has(worktreeCleanupKey(item)));
  return { inPlace, shelf };
}

/** Five rows show before "Show N more". */
const WORKTREE_CLEANUP_VISIBLE_ROWS = 5;

/** Uncommitted work first, then commits only; the more of each, the nearer the top. */
export const orderCleanupRows = (entries: ReadonlyArray<CrewWorktreeCleanupEntry>) =>
  [...entries].sort(
    (left, right) =>
      right.uncommittedFiles - left.uncommittedFiles ||
      (right.commitsAhead ?? 0) - (left.commitsAhead ?? 0),
  );

export const sliceCleanupRows = <Row>(rows: ReadonlyArray<Row>, showAll: boolean) => ({
  shown: showAll ? rows : rows.slice(0, WORKTREE_CLEANUP_VISIBLE_ROWS),
  hidden: showAll ? 0 : Math.max(0, rows.length - WORKTREE_CLEANUP_VISIBLE_ROWS),
});

export const toggleCleanupPath = (selected: ReadonlySet<string>, path: string) => {
  const next = new Set(selected);
  if (!next.delete(path)) next.add(path);
  return next;
};

/** What the person picked that the item still lists, in the item's order. */
export const pickedCleanupPaths = (
  selected: ReadonlySet<string>,
  entries: ReadonlyArray<CrewWorktreeCleanupEntry>,
) => entries.map((entry) => entry.path).filter((path) => selected.has(path));

export const cleanupButtons = (
  selected: ReadonlySet<string>,
  entries: ReadonlyArray<CrewWorktreeCleanupEntry>,
  resolve: MFunctionType = mFallback,
) => {
  const picked = pickedCleanupPaths(selected, entries).length;
  return {
    removeLabel: resolve(msg("Remove selected ({count})", { count: picked })),
    removeDisabled: picked === 0,
    selectAllDisabled: picked === entries.length,
  };
};

export const uncommittedFilesLabel = (count: number, resolve: MFunctionType = mFallback) =>
  resolve(
    msg("{count, plural, one {{count} uncommitted file} other {{count} uncommitted files}}", {
      count,
    }),
  );

/** Null commits means the default branch could not be compared. */
export const commitsAheadLabel = (count: number | null, resolve: MFunctionType = mFallback) =>
  count === null
    ? resolve(msg("commits not compared"))
    : resolve(
        msg(
          "{count, plural, one {{count} commit not on the default branch} other {{count} commits not on the default branch}}",
          { count },
        ),
      );

export const cleanupTitle = (
  item: Pick<ScopedWorktreeCleanup, "crewName" | "entries">,
  resolve: MFunctionType = mFallback,
) =>
  resolve(
    msg(
      '{count, plural, one {{count} worktree from "{crewName}" still holds unfinished work} other {{count} worktrees from "{crewName}" still hold unfinished work}}',
      { count: item.entries.length, crewName: item.crewName },
    ),
  );

type SkipReason = NonNullable<CrewWorktreeCleanupEntry["reason"]>;

const skipReasonText: Record<SkipReason, string> = {
  changed: msg("Changed since this was filed"),
  shared: msg("Another thread uses it"),
  in_use: msg("A session is open in it"),
  gone: msg("Already gone"),
  unverified: msg("Couldn't be checked"),
};

const OUTCOME_GROUPS = [
  { outcome: "removed", label: msg("Removed", { $context: "worktree cleanup outcome" }) },
  { outcome: "kept", label: msg("Kept", { $context: "worktree cleanup outcome" }) },
  { outcome: "skipped", label: msg("Skipped", { $context: "worktree cleanup outcome" }) },
  { outcome: "failed", label: msg("Failed", { $context: "worktree cleanup outcome" }) },
] as const;

const OUTCOME_COUNTS = {
  removed: (count: number) => msg("{count} removed", { count }),
  kept: (count: number) => msg("{count} kept", { count }),
  skipped: (count: number) => msg("{count} skipped", { count }),
  failed: (count: number) => msg("{count} failed", { count, $context: "worktrees" }),
} as const;

/** Why a decided worktree is where it is: nothing for removed, the git error for a failure. */
export const outcomeReason = (
  entry: CrewWorktreeCleanupEntry,
  resolve: MFunctionType = mFallback,
): string | null => {
  switch (entry.outcome) {
    case "kept":
      return resolve(msg("Not picked"));
    case "skipped":
      return entry.reason === null ? null : resolve(skipReasonText[entry.reason]);
    case "failed":
      return entry.detail;
    default:
      return null;
  }
};

/** The decided item's worktrees by outcome, in the mockup's order, leaving out empty groups. */
export const groupCleanupOutcomes = (
  entries: ReadonlyArray<CrewWorktreeCleanupEntry>,
  resolve: MFunctionType = mFallback,
) =>
  OUTCOME_GROUPS.flatMap((group) => {
    const rows = entries.filter((entry) => entry.outcome === group.outcome);
    return rows.length === 0 ? [] : [{ outcome: group.outcome, label: resolve(group.label), rows }];
  });

/** The shelf's one line: "1 removed · 3 kept · 3 skipped · 1 failed". */
export const outcomeSummary = (
  entries: ReadonlyArray<CrewWorktreeCleanupEntry>,
  resolve: MFunctionType = mFallback,
) =>
  groupCleanupOutcomes(entries)
    .map((group) => resolve(OUTCOME_COUNTS[group.outcome](group.rows.length)))
    .join(" · ");

/** Whether every worktree went as asked: a skip or a failure is what to look at. */
export const cleanupNeedsAttention = (entries: ReadonlyArray<CrewWorktreeCleanupEntry>) =>
  entries.some((entry) => entry.outcome === "skipped" || entry.outcome === "failed");

/** The pull request's number when its link names one, else a plain "Pull request". */
export const pullRequestLabel = (url: string, resolve: MFunctionType = mFallback) => {
  const number = /\/pull\/(\d+)/.exec(url)?.[1];
  return number === undefined
    ? resolve(msg("Pull request"))
    : resolve(msg("PR #{number}", { number }));
};

/**
 * When it was answered: `justNow` when the client's own formatter would read the time as "just
 * now", else `elapsed` as it formats it ("5m"); an empty `elapsed` when the time is unknown.
 */
export const answeredAgeLabel = (
  age: { readonly elapsed: string; readonly justNow: boolean },
  resolve: MFunctionType = mFallback,
) =>
  age.justNow
    ? resolve(msg("answered just now"))
    : age.elapsed
      ? resolve(msg("answered {elapsed} ago", { elapsed: age.elapsed }))
      : resolve(msg("answered", { $context: "a worktree cleanup was answered" }));

export const ANSWERED_ALREADY = msg("This worktree cleanup was already answered.");

/**
 * What a failed answer means for the item. A refused second answer says so in the server's own
 * words and shows the decided item; anything else is the message to show, and the item stays open.
 */
export const answerFailure = (
  cause: unknown,
  server: string | null,
  resolve: MFunctionType = mFallback,
) => {
  const message = failureText(
    cause,
    server,
    resolve(msg("Could not answer the worktree cleanup.")),
    resolve,
  );
  const alreadyAnswered =
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    cause.code === "CrewWorktreeCleanupAnsweredError";
  return { message: alreadyAnswered ? resolve(ANSWERED_ALREADY) : message, alreadyAnswered };
};

/** The Inbox's count line: worktree cleanups are approvals of their own, not questions. */
export const inboxSummary = (
  input: {
    readonly questions: number;
    readonly complete: boolean;
    readonly agentRequests: number;
    readonly worktreeCleanups: number;
    /** People waiting to be let in through J5 Connect, for an Owner (J5 Connect AC15). */
    readonly waitingToBeLetIn?: number;
    /** People suspended on the servers this Owner answers for (Inbox AC29). */
    readonly suspendedPeople?: number;
    /** Servers where the reader's own account needs a new sign-in (Inbox AC31). */
    readonly ownSignInsEnding?: number;
    /** People who need to sign in again on the servers this Owner answers for (Inbox AC33). */
    readonly signInNeededPeople?: number;
  },
  resolve: MFunctionType = mFallback,
) =>
  [
    input.complete
      ? resolve(
          msg("{count, plural, one {{count} question open} other {{count} questions open}}", {
            count: input.questions,
          }),
        )
      : resolve(
          msg("{count, plural, one {{count} question loaded} other {{count} questions loaded}}", {
            count: input.questions,
          }),
        ),
    input.agentRequests === 0
      ? null
      : resolve(
          msg("{count, plural, one {{count} agent request} other {{count} agent requests}}", {
            count: input.agentRequests,
          }),
        ),
    input.worktreeCleanups === 0
      ? null
      : resolve(
          msg("{count, plural, one {{count} worktree cleanup} other {{count} worktree cleanups}}", {
            count: input.worktreeCleanups,
          }),
        ),
    (input.waitingToBeLetIn ?? 0) === 0
      ? null
      : resolve(
          msg(
            "{count, plural, one {{count} person waiting to be let in} other {{count} people waiting to be let in}}",
            { count: input.waitingToBeLetIn },
          ),
        ),
    (input.suspendedPeople ?? 0) === 0
      ? null
      : resolve(
          msg("{count, plural, one {{count} person suspended} other {{count} people suspended}}", {
            count: input.suspendedPeople,
          }),
        ),
    (input.ownSignInsEnding ?? 0) === 0
      ? null
      : resolve(
          msg(
            "{count, plural, one {{count} sign-in ending soon} other {{count} sign-ins ending soon}}",
            { count: input.ownSignInsEnding },
          ),
        ),
    (input.signInNeededPeople ?? 0) === 0
      ? null
      : resolve(
          msg(
            "{count, plural, one {{count} person needs to sign in again} other {{count} people need to sign in again}}",
            { count: input.signInNeededPeople },
          ),
        ),
  ]
    .filter((part) => part !== null)
    .join(" · ");
