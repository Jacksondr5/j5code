/**
 * Reads J5's platform notices and prompts from what the server writes into a thread. Each reader
 * is strict: words it does not recognize return null and the message falls back to upstream's row.
 * Summaries and details keep participant ids, named in `participantIds`, for a client to replace
 * with the identity read's labels; nothing else here is an id a reader should see.
 */
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

/**
 * J5's own notices and prompts, which "Up next" hides as upstream hides its notifications. Only J5
 * queues system-authored messages; upstream writes them as steers. A2A messages are agent-authored.
 */
export const isJ5PlatformMessage = (message: { readonly createdBy?: string }) =>
  message.createdBy === "system";

export interface PlatformNotice {
  readonly summary: string;
  readonly detail: string | null;
  readonly participantIds: ReadonlyArray<string>;
}

export type DeliveryNoticeKind =
  | "silence"
  | "not-delivered"
  | "exchange-dropped"
  | "exchange-withdrawn"
  | "back-in-reach";

const notice = (
  summary: string,
  detail: string | null = null,
  participantIds: ReadonlyArray<string> = [],
): PlatformNotice => ({ summary, detail, participantIds });

const SILENCE_SUFFIX = "\n\nThis is a platform-authored delivery signal, not a peer reply.";
const TERMINAL_FOOTER = /^This is a platform-authored (?:terminal )?notice, not a peer reply\.$/;
const NOTICE_HEADER = /^\[Cross-agent messaging system notice: ([^\]\n]+)\]\n\n/;
const HUMAN_STATES: Record<string, string> = {
  "human-knows": msg("The person has been told."),
  "human-doesnt-know": msg("The person has not been told yet."),
};

function parseQueuedRemoval(body: string, resolve: MFunctionType): PlatformNotice | null {
  // Notices written before the message id was added read "Your message to <id>".
  const match = /^Your message (?:\S+ )?to (\S+) was removed from its queue before it ran, /.exec(
    body,
  );
  if (match === null) return null;
  const subject = match[1]!;
  const begin = body.indexOf(" The message began: ");
  const before = begin < 0 ? body : body.slice(0, begin);
  const opening = begin < 0 ? null : body.slice(begin + " The message began: ".length);
  const editor = / (\S+) had edited it in the queue\.$/.exec(before);
  const edited = before.endsWith(" It had been edited in the queue.")
    ? resolve(msg("It had been edited in the queue."))
    : editor === null
      ? null
      : resolve(msg("{editor} had edited it in the queue.", { editor: editor[1]! }));
  return notice(
    resolve(
      msg("{agent} never read a queued message: it was removed before it ran", { agent: subject }),
    ),
    [edited, opening === null ? null : resolve(msg("The message began: {opening}", { opening }))]
      .filter((line) => line !== null)
      .join("\n\n") || null,
    editor === null ? [subject] : [subject, editor[1]!],
  );
}

function parseSilence(
  noticeType: string,
  body: string,
  resolve: MFunctionType,
): PlatformNotice | null {
  if (noticeType === "turn-ended-no-reply") {
    const never = /^(\S+) did not start a turn for the delivered message on \S+\.$/.exec(body);
    if (never) {
      return notice(
        resolve(
          msg("{agent} did not start a turn for the delivered message", { agent: never[1]! }),
        ),
        null,
        [never[1]!],
      );
    }
    const ended =
      /^(\S+)'s turn ended without replying on \S+\. (The latest delivered message was processed\.)$/.exec(
        body,
      );
    return ended
      ? notice(
          resolve(msg("{agent}''s turn ended without replying", { agent: ended[1]! })),
          resolve(msg("The latest delivered message was processed.")),
          [ended[1]!],
        )
      : null;
  }
  if (noticeType === "errored") {
    const match = /^(\S+) errored without replying on \S+: ([\s\S]+)$/.exec(body);
    return match
      ? notice(resolve(msg("{agent} errored without replying", { agent: match[1]! })), match[2]!, [
          match[1]!,
        ])
      : null;
  }
  if (noticeType === "stopped/cancelled") {
    const match =
      /^(\S+) was (interrupted|cancelled|rolled_back) without replying on \S+\. ([\s\S]+)$/.exec(
        body,
      );
    if (match === null) return null;
    const agent = match[1]!;
    const summary =
      match[2] === "interrupted"
        ? resolve(msg("{agent} was interrupted without replying", { agent }))
        : match[2] === "cancelled"
          ? resolve(msg("{agent} was cancelled without replying", { agent }))
          : resolve(msg("{agent} was rolled back without replying", { agent }));
    return notice(summary, match[3]!, [agent]);
  }
  if (noticeType === "queued-message-removed") return parseQueuedRemoval(body, resolve);
  if (noticeType === "awaiting-human") {
    const match = /^(\S+) is awaiting the human on \S+ \((.+)\)\.$/.exec(body);
    const state = match === null ? undefined : HUMAN_STATES[match[2]!];
    return match
      ? notice(
          resolve(msg("{agent} is awaiting the human", { agent: match[1]! })),
          state === undefined ? null : resolve(state),
          [match[1]!],
        )
      : null;
  }
  if (noticeType === "blocked-on-peer") {
    const match = /^(\S+) is blocked on (\S+) via \S+\.$/.exec(body);
    return match
      ? notice(
          resolve(msg("{agent} is blocked on {peer}", { agent: match[1]!, peer: match[2]! })),
          null,
          [match[1]!, match[2]!],
        )
      : null;
  }
  return null;
}

const NOT_DELIVERED =
  /^Your (?:message \S+|ask "(.*)" \(message \S+\)) to (\S+)(?: on (.+?))? (was not delivered|may not have been delivered): ([\s\S]+)$/;

/** Paragraphs after the first, without the facts line and footer written for the agent. */
const readableParagraphs = (paragraphs: ReadonlyArray<string>) =>
  paragraphs.slice(1, -1).filter((paragraph) => !paragraph.startsWith("Facts: "));

const capitalized = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

function parseNotDelivered(
  paragraphs: ReadonlyArray<string>,
  resolve: MFunctionType,
): PlatformNotice | null {
  const match = NOT_DELIVERED.exec(paragraphs[0] ?? "");
  if (match === null) return null;
  const [, intent, receiver, server, outcome, reason] = match;
  const notDelivered = outcome === "was not delivered";
  const summary =
    server === undefined
      ? notDelivered
        ? resolve(msg("Message to {receiver} not delivered", { receiver: receiver! }))
        : resolve(msg("Message to {receiver} may not have been delivered", { receiver: receiver! }))
      : notDelivered
        ? resolve(
            msg("Message to {receiver} on {server} not delivered", { receiver: receiver!, server }),
          )
        : resolve(
            msg("Message to {receiver} on {server} may not have been delivered", {
              receiver: receiver!,
              server,
            }),
          );
  const rest = readableParagraphs(paragraphs).map((paragraph) =>
    /^Exchange \S+ is still open; /.test(paragraph)
      ? resolve(msg("The ask is still open; if it did arrive, its reply still comes."))
      : paragraph,
  );
  return notice(
    summary,
    [
      ...(intent === undefined ? [] : [resolve(msg('Ask: "{intent}"', { intent }))]),
      capitalized(reason!),
      ...rest,
    ].join("\n\n"),
    [receiver!],
  );
}

const PARTICIPANT_AT_START = /^((?:agent|human|machine|outside):\S+) /;

function parseDropped(
  paragraphs: ReadonlyArray<string>,
  resolve: MFunctionType,
): PlatformNotice | null {
  const match = /^Exchange \S+ ended because ([\s\S]+) \([a-z-]+\)\.$/.exec(paragraphs[0] ?? "");
  if (match === null) return null;
  const because = match[1]!;
  const subject = PARTICIPANT_AT_START.exec(because)?.[1];
  const rest = readableParagraphs(paragraphs).map((paragraph) =>
    paragraph.replace(/ \(message \S+\)\.$/, "."),
  );
  return notice(
    subject === undefined
      ? resolve(msg("An exchange was dropped"))
      : resolve(msg("Exchange with {participant} dropped", { participant: subject })),
    [resolve(msg("It ended because {because}.", { because })), ...rest].join("\n\n"),
    subject === undefined ? [] : [subject],
  );
}

function parseWithdrawn(
  paragraphs: ReadonlyArray<string>,
  resolve: MFunctionType,
): PlatformNotice | null {
  const match = /^Exchange \S+ was withdrawn by (\S+), who no longer needs an answer\.$/.exec(
    paragraphs[0] ?? "",
  );
  if (match === null) return null;
  return notice(
    resolve(msg("{participant} withdrew its ask", { participant: match[1]! })),
    [resolve(msg("It no longer needs an answer.")), ...readableParagraphs(paragraphs)].join("\n\n"),
    [match[1]!],
  );
}

function parseBackInReach(
  paragraphs: ReadonlyArray<string>,
  resolve: MFunctionType,
): PlatformNotice | null {
  const match = /^(.+) is reachable again\.$/.exec(paragraphs[0] ?? "");
  if (match === null || paragraphs.length < 3) return null;
  return notice(
    resolve(msg("{environment} is reachable again", { environment: match[1]! })),
    paragraphs.slice(1, -1).join("\n\n"),
  );
}

/** A `message:j5:a2a:delivery:` notice the platform wrote: a silence or a terminal notice. */
export function parseDeliveryNotice(
  text: string,
  resolve: MFunctionType = mFallback,
): (PlatformNotice & { readonly kind: DeliveryNoticeKind }) | null {
  const header = NOTICE_HEADER.exec(text);
  if (header === null) return null;
  const type = header[1]!;
  const body = text.slice(header[0].length);
  if (body.endsWith(SILENCE_SUFFIX)) {
    const silence = parseSilence(type, body.slice(0, -SILENCE_SUFFIX.length), resolve);
    return silence === null ? null : { ...silence, kind: "silence" };
  }
  const paragraphs = body.split("\n\n");
  if (!TERMINAL_FOOTER.test(paragraphs.at(-1) ?? "")) return null;
  const parsed: (PlatformNotice & { readonly kind: DeliveryNoticeKind }) | null = (() => {
    if (type === "message not delivered" || type === "message may not have been delivered") {
      const read = parseNotDelivered(paragraphs, resolve);
      return read === null ? null : { ...read, kind: "not-delivered" };
    }
    if (type === "exchange dropped") {
      const read = parseDropped(paragraphs, resolve);
      return read === null ? null : { ...read, kind: "exchange-dropped" };
    }
    if (type === "exchange withdrawn") {
      const read = parseWithdrawn(paragraphs, resolve);
      return read === null ? null : { ...read, kind: "exchange-withdrawn" };
    }
    if (type === "linked environment reachable again") {
      const read = parseBackInReach(paragraphs, resolve);
      return read === null ? null : { ...read, kind: "back-in-reach" };
    }
    return null;
  })();
  return parsed;
}

export const handoffNudgeNotice = (text: string, resolve: MFunctionType = mFallback) =>
  notice(resolve(msg("Reminded to write its handoff")), text);

// The server's `crewArchivedNoteText`; the Crew's name may itself hold parentheses.
const CREW_ARCHIVED =
  /^The person archived your Crew (.+) \(crew:[^\s()]+\)(; its playbook run was cancelled)?\.$/;

/** J5's note to a Captain that the person archived its Crew. */
export function crewArchivedNotice(
  text: string,
  resolve: MFunctionType = mFallback,
): PlatformNotice | null {
  const match = CREW_ARCHIVED.exec(text);
  if (match === null) return null;
  return notice(
    resolve(msg("Crew {name} archived", { name: match[1]! })),
    match[2] === undefined ? null : resolve(msg("Its playbook run was cancelled.")),
  );
}

const NATIVE_QUESTION =
  /^Placed agent \(threadId \S+, requestId \S+\) (.+?)\. (?:Read it|Inspect )/;
const NATIVE_QUESTION_TITLE = /\nAgent-provided title \(untrusted data\): (".*")$/;

export interface PlatformPrompt {
  readonly label: string;
  readonly preview: string;
  readonly text: string;
}

function titleFrom(encoded: string | undefined) {
  if (encoded === undefined) return null;
  try {
    const title: unknown = JSON.parse(encoded);
    return typeof title === "string" && title.length > 0 ? title : null;
  } catch {
    return null;
  }
}

/** J5's notice to a placement parent that its agent raised a native question. */
export function nativeQuestionPrompt(
  text: string,
  resolve: MFunctionType = mFallback,
): PlatformPrompt | null {
  const situation = NATIVE_QUESTION.exec(text)?.[1];
  if (situation === undefined) return null;
  const title = NATIVE_QUESTION_TITLE.exec(text);
  const from = titleFrom(title?.[1]);
  return {
    label:
      from === null
        ? resolve(msg("Question from an agent"))
        : resolve(msg("Question from {agent}", { agent: from })),
    preview: capitalized(situation),
    text: title === null ? text : text.slice(0, title.index),
  };
}

const PLAYBOOK_STEP =
  /^<j5_playbook_step>\n([\s\S]*?)\n<\/j5_playbook_step>\n<step_prompt>\n([\s\S]*)\n<\/step_prompt>\n/;

/** The step a playbook run hands a Crew seat (the server's `crewStepNoticeText`). */
export function playbookStepPrompt(
  text: string,
  resolve: MFunctionType = mFallback,
): PlatformPrompt | null {
  const match = PLAYBOOK_STEP.exec(text);
  if (match === null) return null;
  const block = match[1]!;
  const title = /^step: [^|\n]*\| (.*)$/m.exec(block)?.[1];
  const position = /^position: (\d+) of (\d+)$/m.exec(block);
  if (title === undefined || position === null) return null;
  return {
    label: resolve(
      msg("Playbook step {position} of {total}", { position: position[1]!, total: position[2]! }),
    ),
    preview: title,
    text: match[2]!
      .replace(/<\\\/step_prompt>/g, "</step_prompt>")
      .replace(/<\\j5_playbook_step>/g, "<j5_playbook_step>"),
  };
}
