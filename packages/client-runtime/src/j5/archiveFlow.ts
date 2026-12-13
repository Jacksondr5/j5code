import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import type {
  CrewArchiveWorktreeEstimate,
  CrewWorktreeReason,
  PreArchiveCrewSeat,
  PreArchiveFacts,
} from "@t3tools/contracts/j5";
import * as Cause from "effect/Cause";
import type { AtomRegistry } from "effect/reactivity";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

import { type AtomCommand, runAtomCommand } from "../state/runtime.ts";

import {
  participantIdentitiesFromResponse,
  presentParticipantIdentity,
  type ParticipantIdentities,
} from "./participantIdentity.ts";
import type { createJ5EnvironmentAtoms } from "./state.ts";

export type { PreArchiveFacts, PreArchiveLiveCrew as LiveCrew } from "@t3tools/contracts/j5";

type J5Reads = Pick<
  ReturnType<typeof createJ5EnvironmentAtoms<never, unknown>>,
  "readPreArchiveFacts" | "readParticipantIdentities" | "readCrewArchiveWorktrees"
>;

/** Runs a read from outside Effect; its callers turn a failure into "couldn't check". */
const settle = <W, A, E>(
  registry: AtomRegistry.AtomRegistry,
  command: AtomCommand<W, A, E>,
  input: W,
) => runAtomCommand(registry, command, input, { reportFailure: false, reportDefect: false });

/** Unknown participants stay absent, and so does every one when the read fails. */
export async function readParticipantIdentities(
  j5: Pick<J5Reads, "readParticipantIdentities">,
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  participantIds: ReadonlyArray<string>,
): Promise<ParticipantIdentities> {
  if (participantIds.length === 0) return { labels: new Map(), threads: new Map() };
  const result = await settle(registry, j5.readParticipantIdentities, {
    environmentId,
    input: { participantIds },
  });
  return result._tag === "Failure"
    ? { labels: new Map(), threads: new Map() }
    : participantIdentitiesFromResponse(environmentId, result.value);
}

export interface ArchivePreflight {
  readonly facts: PreArchiveFacts | null;
  readonly participantLabels: ReadonlyMap<string, string>;
  /**
   * What archiving the Crews the thread commands would do with their seats' worktrees; null when
   * that couldn't be read. Absent when the thread commands no Crew.
   */
  readonly worktrees?: ArchiveWarningWorktrees;
}

/** The worktree estimate for these Crews, or null when the read failed: "couldn't check". */
export async function readCrewArchiveWorktrees(
  j5: Pick<J5Reads, "readCrewArchiveWorktrees">,
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  crewInstanceIds: ReadonlyArray<string>,
): Promise<ArchiveWarningWorktrees> {
  const result = await settle(registry, j5.readCrewArchiveWorktrees, {
    environmentId,
    input: { crewInstanceIds },
  });
  return result._tag === "Failure" ? null : result.value.worktrees;
}

/** Facts remain useful without identity labels; literal participant ids are the honest fallback. */
export async function readArchivePreflight(
  j5: J5Reads,
  registry: AtomRegistry.AtomRegistry,
  threadRef: ScopedThreadRef,
): Promise<ArchivePreflight> {
  const result = await settle(registry, j5.readPreArchiveFacts, {
    environmentId: threadRef.environmentId,
    input: { threadId: threadRef.threadId },
  });
  if (result._tag === "Failure") throw Cause.squash(result.cause);
  const facts = result.value;
  if (facts.state !== "registered") return { facts, participantLabels: new Map() };
  const ids = Array.from(
    new Set([
      ...facts.openExchanges.map((exchange) => exchange.counterpartyId),
      ...(facts.placementSubtree.state === "known" ? facts.placementSubtree.participantIds : []),
      ...(facts.liveCrews ?? []).flatMap((crew) => crew.seats.map((seat) => seat.participantId)),
    ]),
  );
  const crewIds = (facts.liveCrews ?? []).map((crew) => crew.crewInstanceId);
  const [identities, worktrees] = await Promise.all([
    readParticipantIdentities(j5, registry, threadRef.environmentId, ids),
    crewIds.length === 0
      ? undefined
      : readCrewArchiveWorktrees(j5, registry, threadRef.environmentId, crewIds),
  ]);
  return {
    facts,
    participantLabels: identities.labels,
    ...(worktrees === undefined ? {} : { worktrees }),
  };
}

export type ArchiveWarningUrgency = "blocking" | "soon" | "fyi" | null;

export interface ArchiveWarningParticipant {
  readonly displayName: string;
  /** Present only for the tooltip on an honest unknown-identity fallback. */
  readonly tooltipParticipantId: string | null;
}

export interface ArchiveWarningRow {
  readonly direction: "inbound" | "outbound";
  readonly participant: ArchiveWarningParticipant;
  readonly urgency: ArchiveWarningUrgency;
  readonly intent: string;
  readonly openedAt: string;
}

export type ArchiveWarningPlacement =
  | { readonly state: "none" }
  | { readonly state: "unknown" }
  | { readonly state: "known"; readonly participants: ReadonlyArray<ArchiveWarningParticipant> };

export interface ArchiveWarningCrewSeat {
  readonly seat: string;
  readonly participant: ArchiveWarningParticipant;
  readonly runningTurn: boolean;
  readonly openAsks: number;
  /** On another machine, whose worktrees the estimate doesn't cover. */
  readonly elsewhere?: boolean;
}

/** One live Crew the agent commands; it retires as a unit, seat by seat, before the agent does. */
export interface ArchiveWarningCrew {
  readonly crewInstanceId: string;
  readonly crewName: string;
  readonly seats: ReadonlyArray<ArchiveWarningCrewSeat>;
}

export type ArchiveWarningCrews =
  | { readonly state: "unknown" }
  | { readonly state: "known"; readonly crews: ReadonlyArray<ArchiveWarningCrew> };

export type ArchiveWarningWorktrees = ReadonlyArray<CrewArchiveWorktreeEstimate> | null;

export interface ArchiveWarningPayload {
  readonly threadTitle: string;
  readonly factsUnavailable: boolean;
  readonly placement: ArchiveWarningPlacement;
  readonly openAsks: ReadonlyArray<ArchiveWarningRow>;
  /** Live Crews the agent commands; absent when the caller has no Crew facts to show. */
  readonly crews?: ArchiveWarningCrews;
  /**
   * What archiving the Crews would do with their seats' worktrees: null when it couldn't be
   * read, absent when there are no Crews to read it for.
   */
  readonly worktrees?: ArchiveWarningWorktrees;
}

export interface ArchiveWarning {
  readonly title: string;
  /** Null when the thread is not an agent, so there are no facts to show. */
  readonly payload: ArchiveWarningPayload | null;
  readonly confirmLabel: string;
}

export const archiveWarningSeatConsequences = (
  seat: ArchiveWarningCrewSeat,
  resolve: MFunctionType = mFallback,
) =>
  [
    seat.runningTurn ? resolve(msg("running turn")) : null,
    seat.openAsks > 0
      ? resolve(
          msg("{count, plural, one {{count} open ask} other {{count} open asks}}", {
            count: seat.openAsks,
          }),
        )
      : null,
  ]
    .filter((part) => part !== null)
    .join(", ");

export const archiveWarningAskHeader = (askCount: number, resolve: MFunctionType = mFallback) =>
  resolve(
    msg(
      "{count, plural, one {{count} open ask will be terminated (counterparty is notified)} other {{count} open asks will be terminated (counterparties are notified)}}",
      { count: askCount },
    ),
  );

export const ARCHIVE_WARNING_WORKSPACE_NOTE = msg(
  "Worktrees, branches, and pull requests remain. Cleanup is a separate action.",
);

/** Why a worktree stays, in the words the archive warning uses. Values are `msg()` keys. */
export const worktreeReasonLabel: Record<CrewWorktreeReason, string> = {
  uncommitted_changes: msg("has uncommitted changes"),
  unmerged_commits: msg("has commits that aren't merged"),
  shared: msg("another thread or project uses it"),
  in_use: msg("a session or terminal is open in it"),
  task_folder: msg("part of a multi-repo task folder, checked as a whole by storage cleanup"),
  unverified: msg("couldn't be checked"),
  failed: msg("couldn't be removed"),
};

/** The estimate split the way the warning lists it: what goes, and what stays and why. */
export function groupWorktreeEstimates(worktrees: ReadonlyArray<CrewArchiveWorktreeEstimate>) {
  return {
    removed: worktrees.filter((worktree) => worktree.verdict === "remove"),
    kept: worktrees.filter((worktree) => worktree.verdict === "keep"),
  };
}

/** What the warning says under the estimate, for the seats it covers. Values are `msg()` keys. */
export const archiveWorktreeNotes = (
  estimated: number,
  seats: ReadonlyArray<Pick<ArchiveWarningCrewSeat, "elsewhere">>,
): ReadonlyArray<string> => {
  const elsewhere = seats.some((seat) => seat.elsewhere === true)
    ? [
        msg(
          "Worktrees on other machines aren't listed here. When you archive, each linked machine removes its own clean, merged ones that nothing else uses, and keeps the rest. It may ask in its Inbox whether to remove unfinished ones.",
        ),
      ]
    : [];
  if (estimated > 0)
    return [
      msg(
        "This is an estimate; each is checked again when you archive. Branches and pull requests remain.",
      ),
      ...elsewhere,
    ];
  return elsewhere.length > 0
    ? [...elsewhere, msg("Branches and pull requests remain.")]
    : [msg("No worktrees were created for these seats. Branches and pull requests remain.")];
};

/** The last folders of a path, which tell worktrees of one project apart. */
export function worktreeShortPath(path: string): string {
  const parts = path.split(/[\\/]+/).filter((part) => part !== "");
  return parts.slice(-2).join("/");
}

/** Agent names can be a whole brief, so one may already end its own sentence. */
export const sentenceEnd = (lastWords: string) => (/[.!?…]$/.test(lastWords.trimEnd()) ? "" : ".");

const displayParticipant = (
  participantId: string,
  labels: ReadonlyMap<string, string>,
  resolve: MFunctionType,
): ArchiveWarningParticipant => {
  const presentation = presentParticipantIdentity({
    participantId,
    participantLabels: labels,
    annotateHumanInbox: true,
    resolve,
  });
  return {
    displayName: presentation.label,
    tooltipParticipantId: presentation.tooltipParticipantId,
  };
};

export function needsArchiveWarning(preflight: ArchivePreflight): boolean {
  const { facts } = preflight;
  if (facts === null) return true;
  if (facts.state !== "registered") return false;
  // A failed Crew read warns: it is not "no Crews".
  return (
    facts.openExchanges.length > 0 ||
    facts.placementSubtree.state !== "none" ||
    facts.liveCrews === null ||
    facts.liveCrews.length > 0
  );
}

/** Exact measured facts for the one destructive confirmation; no fact becomes an empty success state. */
export function buildArchiveWarning(
  input: {
    readonly threadTitle: string;
    readonly preflight: ArchivePreflight;
  },
  resolve: MFunctionType = mFallback,
): ArchiveWarning {
  const { threadTitle, preflight } = input;
  const { facts, participantLabels } = preflight;
  const title = resolve(msg("Archive {threadTitle}?", { threadTitle }));
  const archiveLabel = resolve(msg("Archive", { $context: "verb, confirms archiving a thread" }));
  if (facts === null) {
    return {
      title,
      confirmLabel: archiveLabel,
      payload: {
        threadTitle,
        factsUnavailable: true,
        placement: { state: "unknown" },
        openAsks: [],
        crews: { state: "unknown" },
        // Unknown Crews may hold worktrees the archive would remove.
        worktrees: null,
      },
    };
  }
  if (facts.state !== "registered") {
    return { title, payload: null, confirmLabel: archiveLabel };
  }
  const { liveCrews } = facts;
  const crews: ArchiveWarningCrews =
    liveCrews === null
      ? { state: "unknown" }
      : {
          state: "known",
          crews: liveCrews.map((crew) => ({
            crewInstanceId: crew.crewInstanceId,
            crewName: crew.crewName,
            seats: crew.seats.map((seat) => ({
              seat: seat.seat,
              participant: displayParticipant(seat.participantId, participantLabels, resolve),
              runningTurn: seat.runningTurn,
              openAsks: seat.openAsks,
              elsewhere: seat.elsewhere === true,
            })),
          })),
        };
  const crewsHaveConsequences =
    crews.state === "known" &&
    crews.crews.some((crew) => crew.seats.some((seat) => seat.runningTurn || seat.openAsks > 0));

  // Seats of a commanded Crew retire with it and are listed there; every other agent placed
  // beneath keeps running, since an archive touches one agent.
  const crewSeatIds = new Set(
    (liveCrews ?? []).flatMap((crew) => crew.seats.map((seat) => seat.participantId)),
  );
  const keptRunning =
    facts.placementSubtree.state === "known"
      ? facts.placementSubtree.participantIds.filter(
          (participantId) => !crewSeatIds.has(participantId),
        )
      : [];
  const placement: ArchiveWarningPlacement =
    facts.placementSubtree.state === "known"
      ? keptRunning.length === 0
        ? { state: "none" }
        : {
            state: "known",
            participants: keptRunning.map((participantId) =>
              displayParticipant(participantId, participantLabels, resolve),
            ),
          }
      : facts.placementSubtree.state === "unknown"
        ? { state: "unknown" }
        : { state: "none" };
  const openAsks: ReadonlyArray<ArchiveWarningRow> = facts.openExchanges.map((exchange) => ({
    direction: exchange.direction,
    participant: displayParticipant(exchange.counterpartyId, participantLabels, resolve),
    urgency: exchange.urgency,
    intent: exchange.intent,
    openedAt: exchange.openedAt,
  }));
  return {
    title,
    payload: {
      threadTitle,
      factsUnavailable: false,
      placement,
      openAsks,
      crews,
      // Only a Captain with live Crews has seats whose worktrees archiving removes; Crews that
      // couldn't be read may have some.
      ...(crews.state === "unknown"
        ? { worktrees: null }
        : preflight.worktrees === undefined
          ? {}
          : { worktrees: preflight.worktrees }),
    },
    confirmLabel:
      openAsks.length > 0 || crewsHaveConsequences
        ? resolve(msg("Archive anyway", { $context: "verb, confirms archiving despite warnings" }))
        : archiveLabel,
  };
}

/**
 * Preflight and the one warning; the caller owns the mutation. A seat is refused with the way out
 * (Crews AC16). A Captain's live Crews are listed (AC17) and the server's lifecycle cascade
 * retires them on commit from any door, so nothing here runs after confirmation.
 */
export async function archiveWithPreflight<Result>(input: {
  readonly threadTitle: string;
  readonly readPreflight: () => Promise<ArchivePreflight>;
  readonly refuseCrewSeat: (crewSeat: PreArchiveCrewSeat) => void;
  readonly confirm: (warning: ArchiveWarning) => Promise<boolean>;
  /** Preserves the existing plain archive preference when no J5 warning is warranted. */
  readonly confirmCleanArchive?: () => Promise<boolean>;
  readonly archive: () => Promise<Result>;
  readonly resolve?: MFunctionType;
}): Promise<Result | undefined> {
  let preflight: ArchivePreflight;
  try {
    preflight = await input.readPreflight();
  } catch {
    preflight = { facts: null, participantLabels: new Map() };
  }
  const crewSeat = preflight.facts?.state === "registered" ? preflight.facts.crewSeat : null;
  if (crewSeat !== null) {
    input.refuseCrewSeat(crewSeat);
    return undefined;
  }
  if (needsArchiveWarning(preflight)) {
    const confirmed = await input.confirm(
      buildArchiveWarning({ threadTitle: input.threadTitle, preflight }, input.resolve),
    );
    if (!confirmed) return undefined;
  } else if (input.confirmCleanArchive && !(await input.confirmCleanArchive())) {
    return undefined;
  }
  return input.archive();
}
