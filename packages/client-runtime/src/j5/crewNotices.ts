/**
 * The platform's Crew notices in a Captain's thread, recognized strictly from their tags: a block
 * the parser does not understand stays raw. It reads every field, including ones the timeline no
 * longer draws, since the strict parse keeps an unreadable block raw and the approval summary reads them.
 */
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

export interface CrewNoticeMessage {
  readonly role: string;
  readonly text: string;
  readonly createdBy?: string | undefined;
}

export type SeatStart = "waiting" | "started" | "failed" | "pending";

export interface CrewRosterSeat {
  readonly seat: string;
  readonly participantId: string;
  readonly agentId: string;
  readonly threadId: string;
  /** Joined at the version this notice announces (an approved addition). */
  readonly isNew: boolean;
  /** How this seat's first turn went, for the seats this launch report watched; null otherwise. */
  readonly start: SeatStart | null;
}

/** A seat that failed, with the run's recorded error as the report carried it. */
export interface SeatStartFailure {
  readonly seat: string;
  readonly runStatus: string;
  readonly detail: string;
}

export interface FinishedSeat {
  readonly seat: string;
  readonly crewName: string | null;
  readonly participantId: string;
  readonly threadId: string;
  readonly runStatus: string;
  /** The run's recorded error when it failed, as the notice carried it. */
  readonly failure: string | null;
}

export type CrewNoticePresentation =
  | {
      /** One or more seats' finishes, folded into one message when the Captain was mid-turn. */
      readonly kind: "seats";
      readonly seats: ReadonlyArray<FinishedSeat>;
    }
  | {
      /** The gate's decision, posted to the Captain by the platform. */
      readonly kind: "gate";
      readonly proposalId: string;
      readonly requestKind: "roster" | "addition";
      readonly decision: "approved" | "declined";
      /** Who decided, as the server names them in a shared conversation; null anywhere else. */
      readonly decidedBy: string | null;
      readonly crewName: string | null;
      readonly crewInstanceId: string | null;
      readonly crewVersion: number | null;
      readonly roster: ReadonlyArray<CrewRosterSeat>;
      readonly requestedSeats: ReadonlyArray<{ readonly seat: string; readonly agentId: string }>;
      /** What the person changed against the proposal, as the report words it; null when nothing. */
      readonly changes: string | null;
      readonly failures: ReadonlyArray<SeatStartFailure>;
      /** Seats whose first turn had not started when the report's window closed. */
      readonly pendingSeats: ReadonlyArray<string>;
      /** Approved seats whose thread was never created; they are not on the roster. */
      readonly notCreated: ReadonlyArray<{ readonly seat: string; readonly detail: string }>;
    };

const GATE_BLOCK = /^<j5_crew_gate>\n([\s\S]*?)\n<\/j5_crew_gate>/;
const ROSTER_LINE =
  /^- ([^:]+): participant_id=(\S+) persona=(\S*) thread_id=(\S+)(?: start=(started|failed|pending|waiting))?( \(new\))?$/;

// Decode after parsing: provider diagnostics cannot create fields or terminate tagged blocks.
const decodeFailureField = (value: string) =>
  value.replace(/&#(10|13|38|60|62|8232|8233);/g, (_, code: string) =>
    String.fromCharCode(Number(code)),
  );

const field = (block: string, name: string) =>
  new RegExp(`^${name}: (.*)$`, "m").exec(block)?.[1]?.trim() ?? null;
/** Every line of a repeated field, in order: the report has one `seat_failed` line per seat. */
const fields = (block: string, name: string) =>
  [...block.matchAll(new RegExp(`^${name}: (.*)$`, "gm"))].map((match) => match[1]!.trim());
const seatStart = (value: string | undefined): SeatStart | null =>
  value === "waiting" || value === "started" || value === "failed" || value === "pending"
    ? value
    : null;

const parseGate = (text: string): CrewNoticePresentation | null => {
  const match = GATE_BLOCK.exec(text);
  if (match === null) return null;
  const block = match[1]!;
  const proposalId = field(block, "proposal_id");
  const requestKind = field(block, "kind");
  const decision = field(block, "decision");
  if (
    proposalId === null ||
    (requestKind !== "roster" && requestKind !== "addition") ||
    (decision !== "approved" && decision !== "declined")
  )
    return null;
  const rosterStart = block.indexOf("\nroster:\n");
  const rosterLines =
    rosterStart === -1
      ? []
      : block
          .slice(rosterStart + "\nroster:\n".length)
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.length > 0);
  const roster: Array<CrewRosterSeat> = [];
  for (const line of rosterLines) {
    const seat = ROSTER_LINE.exec(line);
    // A roster line this parser does not understand means the block is not one it understands:
    // the message stays raw rather than rendering as an approved card with seats missing.
    if (seat === null) return null;
    roster.push({
      seat: seat[1]!,
      participantId: seat[2]!,
      agentId: seat[3]!,
      threadId: seat[4]!,
      isNew: seat[6] !== undefined,
      start: seatStart(seat[5]),
    });
  }
  // `seat_failed: <seat> | <run status> | <error>`; the error may itself contain the separator.
  // The server always writes an error ("no error detail was recorded" when there is none,
  // `formatRunFailure`), so a failed seat is never dropped here for an empty one.
  const failures = fields(block, "seat_failed").flatMap((entry) => {
    const [seat, runStatus, ...rest] = entry.split(" | ");
    return seat === undefined || runStatus === undefined || rest.length === 0
      ? []
      : [{ seat, runStatus, detail: decodeFailureField(rest.join(" | ")) }];
  });
  // `seat_not_created: <seat> | <error>`, the same escaping as a failure's error.
  const notCreated = fields(block, "seat_not_created").flatMap((entry) => {
    const [seat, ...rest] = entry.split(" | ");
    return seat === undefined || rest.length === 0
      ? []
      : [{ seat, detail: decodeFailureField(rest.join(" | ")) }];
  });
  const changes = field(block, "changes");
  const requestedSeats = (field(block, "requested_seats") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .flatMap((entry) => {
      const separator = entry.indexOf("=");
      return separator <= 0
        ? []
        : [{ seat: entry.slice(0, separator), agentId: entry.slice(separator + 1) }];
    });
  const version = field(block, "crew_version");
  return {
    kind: "gate",
    proposalId,
    requestKind,
    decision,
    decidedBy: field(block, "decided_by"),
    crewName: field(block, "crew_name"),
    crewInstanceId: field(block, "crew_instance_id"),
    crewVersion: version === null || !/^\d+$/.test(version) ? null : Number(version),
    roster,
    requestedSeats,
    changes: changes === null || changes === "none" ? null : changes,
    failures,
    pendingSeats: fields(block, "seat_pending"),
    notCreated,
  };
};

const SEAT_OPEN = "<j5_seat_finished>";
const SEAT_BLOCK = /^<j5_seat_finished>\n([\s\S]*?)\n<\/j5_seat_finished>([\s\S]*)$/;

const parseSeatSection = (section: string): FinishedSeat | null => {
  const match = SEAT_BLOCK.exec(section);
  if (match === null) return null;
  const block = match[1]!;
  const seat = field(block, "seat");
  const participantId = field(block, "participant_id");
  const threadId = field(block, "thread_id");
  const runStatus = field(block, "run_status");
  if (seat === null || participantId === null || threadId === null || runStatus === null)
    return null;
  return {
    seat,
    crewName: field(block, "crew"),
    participantId,
    threadId,
    runStatus,
    failure: field(block, "failure") === null ? null : decodeFailureField(field(block, "failure")!),
  };
};

const parseSeats = (text: string): CrewNoticePresentation | null => {
  if (!text.startsWith(SEAT_OPEN)) return null;
  const seats = text
    .split(SEAT_OPEN)
    .slice(1)
    .map((part) => parseSeatSection(`${SEAT_OPEN}${part}`.trim()));
  return seats.length === 0 || seats.some((seat) => seat === null)
    ? null
    : { kind: "seats", seats: seats as ReadonlyArray<FinishedSeat> };
};

/**
 * What the platform told a Crew member with an assignment, kept in the member's own thread: the
 * text the model read, in the tag the server wrote it in. Strictly recognized from that tag.
 */
export interface CrewContextNotice {
  readonly kind: "introduction" | "roster-changed" | "memory-vaults";
  readonly title: string;
  /** The context without its wrapper, as the model read it. */
  readonly text: string;
}

const CONTEXT_OPEN = "<j5_crew_delivery_context>\n";
const CONTEXT_CLOSE = "\n</j5_crew_delivery_context>";
const ROSTER_CHANGED_OPEN = "<j5_crew_roster_changed>";
const VAULT_CONTEXT_OPEN = "<j5_memory_vault_context>\n";
const VAULT_CONTEXT_CLOSE = "\n</j5_memory_vault_context>";

export const presentCrewContext = (
  message: CrewNoticeMessage,
  resolve: MFunctionType = mFallback,
): CrewContextNotice | null => {
  if (message.role !== "user" || message.createdBy !== "system") return null;
  const { text } = message;
  if (text.startsWith(VAULT_CONTEXT_OPEN) && text.endsWith(VAULT_CONTEXT_CLOSE)) {
    const body = text
      .slice(VAULT_CONTEXT_OPEN.length, text.length - VAULT_CONTEXT_CLOSE.length)
      .replaceAll("<\\/j5_memory_vault_context>", "</j5_memory_vault_context>");
    if (body.trim() === "") return null;
    const firstLine = body.split("\n", 1)[0]?.trim() ?? "";
    const title =
      firstLine === "status: revoked"
        ? resolve(msg("Memory vaults removed"))
        : firstLine === "status: updated"
          ? resolve(msg("Memory vaults updated"))
          : firstLine === "status: warning" || firstLine === "status: degraded"
            ? resolve(msg("Memory vaults warning"))
            : resolve(msg("Memory vaults active"));
    return { kind: "memory-vaults", title, text: body };
  }
  if (!text.startsWith(CONTEXT_OPEN) || !text.endsWith(CONTEXT_CLOSE)) return null;
  const body = text
    .slice(CONTEXT_OPEN.length, text.length - CONTEXT_CLOSE.length)
    .replaceAll("<\\/j5_crew_delivery_context>", "</j5_crew_delivery_context>");
  if (body.trim() === "") return null;
  return body.startsWith(ROSTER_CHANGED_OPEN)
    ? { kind: "roster-changed", title: resolve(msg("Roster changed")), text: body }
    : {
        kind: "introduction",
        title: resolve(msg("Introduction", { $context: "a Crew member's introduction notice" })),
        text: body,
      };
};

/** Null for anything that is not a Crew notice; the ordinary renderer then owns the message. */
export const presentCrewNotice = (message: CrewNoticeMessage): CrewNoticePresentation | null => {
  if (message.role !== "user") return null;
  if (message.createdBy === "system") return parseGate(message.text) ?? parseSeats(message.text);
  return null;
};

/** The seats a gate card names, so the timeline can resolve their labels in its one identity read. */
export const participantIdsForCrewNotice = (message: CrewNoticeMessage): ReadonlyArray<string> => {
  const notice = presentCrewNotice(message);
  if (notice?.kind === "gate") return notice.roster.map((seat) => seat.participantId);
  if (notice?.kind === "seats") return notice.seats.map((seat) => seat.participantId);
  return [];
};

/** One seat a Crew notice says needs the person. */
export interface CrewNoticeLine {
  readonly seat: string;
  /** Named only when one notice speaks for several Crews, where a seat name alone is ambiguous. */
  readonly crewName: string | null;
  /** Null when the seat's thread was never created: the line names it and doesn't link. */
  readonly threadId: string | null;
  readonly reason: string;
  /** The line as one sentence: the Crew when named, the seat, and the reason. */
  readonly summary: string;
  /** The error or fact behind the reason, for the line to open to. */
  readonly detail: string | null;
  readonly tone: "bad" | "warn";
}

/**
 * What the person would act on in a notice, one line per seat: a seat that didn't start, or a run
 * that didn't end clean. A seat that started or finished cleanly has no line; its row on the Fleet
 * page and the Captain's expander says so.
 */
export const crewNoticeLines = (
  notice: CrewNoticePresentation,
  resolve: MFunctionType = mFallback,
): ReadonlyArray<CrewNoticeLine> => {
  if (notice.kind === "gate") {
    if (notice.decision !== "approved") return [];
    const threadOf = (seat: string) =>
      notice.roster.find((entry) => entry.seat === seat)?.threadId ?? null;
    return [
      ...notice.failures.map((failure) => ({
        seat: failure.seat,
        crewName: null,
        threadId: threadOf(failure.seat),
        reason: resolve(msg("couldn't start", { $context: "a Crew seat" })),
        summary: resolve(msg("{seat} couldn't start", { seat: failure.seat })),
        detail: failure.detail,
        tone: "bad" as const,
      })),
      ...notice.notCreated.map((seat) => ({
        seat: seat.seat,
        crewName: null,
        threadId: null,
        reason: resolve(msg("was never created", { $context: "a Crew seat" })),
        summary: resolve(msg("{seat} was never created", { seat: seat.seat })),
        detail: seat.detail,
        tone: "bad" as const,
      })),
      ...notice.pendingSeats.map((seat) => ({
        seat,
        crewName: null,
        threadId: threadOf(seat),
        reason: resolve(msg("hasn't confirmed it started", { $context: "a Crew seat" })),
        summary: resolve(msg("{seat} hasn't confirmed it started", { seat })),
        detail: null,
        tone: "warn" as const,
      })),
    ];
  }
  // Finishes from several Crews fold into one notice when the Captain commands more than one.
  const severalCrews = new Set(notice.seats.map((seat) => seat.crewName)).size > 1;
  return notice.seats.flatMap((seat): ReadonlyArray<CrewNoticeLine> => {
    const crewName = severalCrews ? seat.crewName : null;
    if (seat.runStatus === "completed") return [];
    const failed = seat.runStatus === "failed" || seat.runStatus === "errored";
    const ended = failed
      ? resolve(msg("run failed", { $context: "a Crew seat's run" }))
      : resolve(msg("run {status}", { status: seat.runStatus }));
    const summary =
      crewName === null
        ? failed
          ? resolve(msg("{seat} run failed", { seat: seat.seat }))
          : resolve(msg("{seat} run {status}", { seat: seat.seat, status: seat.runStatus }))
        : failed
          ? resolve(msg("{crew} {seat} run failed", { crew: crewName, seat: seat.seat }))
          : resolve(
              msg("{crew} {seat} run {status}", {
                crew: crewName,
                seat: seat.seat,
                status: seat.runStatus,
              }),
            );
    return [
      {
        seat: seat.seat,
        crewName,
        threadId: seat.threadId,
        reason: ended,
        summary,
        detail: seat.failure,
        tone: "bad",
      },
    ];
  });
};

/**
 * The stored launch report records the approved members, including ones never created. The
 * approver is named when the notice carries one, which only a shared conversation's does.
 */
export const crewApprovalSummary = (
  notice: CrewNoticePresentation,
  resolve: MFunctionType = mFallback,
): string | null => {
  if (notice.kind !== "gate" || notice.decision !== "approved" || notice.requestKind !== "roster")
    return null;
  const count = notice.roster.length + notice.notCreated.length;
  return notice.decidedBy
    ? resolve(
        msg(
          "{count, plural, one {Crew approved · {count} member · by {person}} other {Crew approved · {count} members · by {person}}}",
          { count, person: notice.decidedBy },
        ),
      )
    : resolve(
        msg(
          "{count, plural, one {Crew approved · {count} member} other {Crew approved · {count} members}}",
          { count },
        ),
      );
};

/** A declined request's one line. */
export const crewDeclinedSummary = (
  notice: Extract<CrewNoticePresentation, { kind: "gate" }>,
  resolve: MFunctionType = mFallback,
) => {
  const roster = notice.requestKind === "roster";
  const crew = notice.crewName;
  const person = notice.decidedBy;
  if (crew === null) {
    if (person === null)
      return roster ? resolve(msg("Crew · roster declined")) : resolve(msg("Crew · seat declined"));
    return roster
      ? resolve(msg("Crew · roster declined by {person}", { person }))
      : resolve(msg("Crew · seat declined by {person}", { person }));
  }
  if (person === null)
    return roster
      ? resolve(msg("Crew {crew} · roster declined", { crew }))
      : resolve(msg("Crew {crew} · seat declined", { crew }));
  return roster
    ? resolve(msg("Crew {crew} · roster declined by {person}", { crew, person }))
    : resolve(msg("Crew {crew} · seat declined by {person}", { crew, person }));
};

/** A declined request's detail; a custom seat has no agent id, so it is named alone. */
export const crewDeclinedDetail = (
  notice: Extract<CrewNoticePresentation, { kind: "gate" }>,
  resolve: MFunctionType = mFallback,
) => {
  const requested = notice.requestedSeats
    .map(({ seat, agentId }) => (agentId === "" ? seat : `${seat} (${agentId})`))
    .join(", ");
  return requested === ""
    ? resolve(msg("The Captain can revise the request and propose again."))
    : resolve(
        msg("Requested: {seats}\n\nThe Captain can revise the request and propose again.", {
          seats: requested,
        }),
      );
};

/** The notice's own line, beside the lines of the seats in it; null when it has none. */
export const crewNoticeSummary = (
  notice: CrewNoticePresentation,
  resolve: MFunctionType = mFallback,
): string | null =>
  notice.kind === "gate" && notice.decision === "declined"
    ? crewDeclinedSummary(notice, resolve)
    : crewApprovalSummary(notice, resolve);

/** Completed finishes and successful additions take no row in the timeline. */
export const isHiddenCrewNotice = (message: CrewNoticeMessage): boolean => {
  const notice = presentCrewNotice(message);
  if (notice === null || (notice.kind === "gate" && notice.decision === "declined")) return false;
  return crewApprovalSummary(notice) === null && crewNoticeLines(notice).length === 0;
};

const visibleRows = new WeakMap<object, ReadonlyArray<unknown>>();

/**
 * A timeline's rows without the hidden Crew notices. Run it on rows already derived: every user
 * message is a turn boundary, so dropping a notice before that would merge the Captain turn it
 * started into the one before. The result is the input when nothing is hidden and is cached per
 * input, since a list compares its rows by identity.
 */
export const withoutHiddenCrewNotices = <Rows extends ReadonlyArray<unknown>>(
  rows: Rows,
  messageOf: (row: Rows[number]) => CrewNoticeMessage | undefined,
): Rows => {
  const cached = visibleRows.get(rows);
  if (cached !== undefined) return cached as Rows;
  const hidden = (row: Rows[number]) => {
    const message = messageOf(row);
    return message !== undefined && isHiddenCrewNotice(message);
  };
  const visible = rows.some(hidden)
    ? (rows.filter((row) => !hidden(row)) as unknown as Rows)
    : rows;
  visibleRows.set(rows, visible);
  return visible;
};
