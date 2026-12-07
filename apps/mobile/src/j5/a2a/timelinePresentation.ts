import {
  presentCrewContext,
  presentCrewNotice,
  type CrewContextNotice,
  type CrewNoticePresentation,
} from "@t3tools/client-runtime/j5/crew-notices";
import {
  j5SenderThreadRef,
  nameJ5NoticeParticipants,
  type ParticipantIdentities,
} from "@t3tools/client-runtime/j5/participant-identity";
import {
  firstLine,
  presentJ5UserMessage,
  resolveJ5UserMessagePresentation,
  type J5NoticeKind,
  type J5PromptKind,
  type J5UserMessageInput,
  type J5UserMessagePresentation,
} from "@t3tools/client-runtime/j5/user-message";
import type { EnvironmentId } from "@t3tools/contracts";
import type { MessageAuthor } from "@t3tools/contracts/j5";

import { m, type MessageResolver } from "../../i18n/messages";

/**
 * What every J5 row in one thread's timeline reads: the reader, the identity read's names, and
 * who sent each message of a shared conversation.
 */
export interface J5Timeline extends ParticipantIdentities {
  /** Senders whose name is still on its way. */
  readonly pending: ReadonlySet<string>;
  /** False after a re-pair until the server says who the new person is: no sender threads yet. */
  readonly accessConfirmed: boolean;
  /** The person reaches less than the whole server. */
  readonly narrow: boolean;
  /** The server's thread list was read over this connection, not kept from an earlier one. */
  readonly threadListLive: boolean;
  readonly environmentId: EnvironmentId;
  readonly viewerParticipantId: string | null;
  readonly sharedAuthors: ReadonlyMap<string, MessageAuthor>;
  /** Each verified email of who reaches the thread, by person id, for a person's card (AC76). */
  readonly personEmails?: ReadonlyMap<string, string | null>;
  /** The render's `useMessages()`, so the rows' platform words follow the UI language. */
  readonly resolve?: MessageResolver;
}

/**
 * Upstream's user-message presentation with J5's reading on top (the shared classifier): the
 * letter without its envelope, `"agent"` for every participant so it folds, which side it sits
 * on, and the folded row's preview where J5 read the message. A playbook step or a native
 * question is `"automation"`, so upstream's Automation row draws it with J5's `prompt` heading.
 */
export function resolveJ5FeedMessage(message: J5UserMessageInput, timeline: J5Timeline) {
  const resolve = timeline.resolve ?? m;
  const presentation = resolveJ5UserMessagePresentation(message, {
    viewerParticipantId: timeline.viewerParticipantId,
    resolve,
  });
  const j5 = presentation.j5;
  const sharedAuthor =
    j5?.group === "person" && !j5.viaInbox && message.id !== undefined
      ? timeline.sharedAuthors.get(String(message.id))
      : undefined;
  const prompt = j5 === null ? j5Prompt(message, resolve) : null;
  return {
    ...presentation,
    ...(prompt === null
      ? null
      : { attribution: "automation" as const, text: prompt.text, scheduledTaskId: undefined }),
    prompt,
    // Another person's message in a shared conversation sits on the left, named (AC16).
    sharedAuthor,
    // The platform's words are never the reader's, even in a notice nothing here can read.
    side:
      sharedAuthor !== undefined && !sharedAuthor.you
        ? "left"
        : (j5?.side ?? (message.createdBy === "system" ? "left" : "right")),
    preview: j5?.group === "participant" && j5.unwrapped ? j5.preview : null,
  };
}

/** J5's platform prompts other than an automation run, which upstream's row reads itself. */
function j5Prompt(message: J5UserMessageInput, resolve: MessageResolver) {
  const j5 = presentJ5UserMessage(message, { resolve });
  if (j5?.group !== "prompt" || j5.kind === "automation") return null;
  const kind: Exclude<J5PromptKind, "automation"> = j5.kind;
  return { kind, label: j5.label, preview: j5.preview, text: j5.text };
}

export type J5FeedMessagePresentation = ReturnType<typeof resolveJ5FeedMessage>;

/**
 * A queued message J5 took out of an envelope: who sent it and the letter's first line, for the
 * queue sheet's row. Null for anything upstream's row already reads as written.
 */
export function presentJ5QueuedMessage(message: J5UserMessageInput, timeline: J5Timeline) {
  const { j5, text } = resolveJ5FeedMessage(message, timeline);
  return j5?.unwrapped ? { j5, preview: firstLine(text) } : null;
}

/**
 * The fold header for a message J5 read. Folded, it has no label, since the identity line above
 * names the sender. Open, it names the sender (or leaves upstream's sender-thread title) and drops
 * the summary when the body already opens with it; a Crew seat's brief keeps it, because its body
 * opens with the Crew's facts.
 */
export function j5FoldHeader(
  presentation: J5FeedMessagePresentation,
  timeline: J5Timeline,
  expanded: boolean,
  summary: string,
): { readonly label?: string; readonly summary: string } {
  const j5 = presentation.j5;
  if (j5 === null) return { summary };
  if (!expanded) return { label: "", summary };
  const name =
    j5.group === "participant" && j5.senderId !== null ? timeline.labels.get(j5.senderId) : null;
  const openSummary = summary === firstLine(presentation.text) ? "" : summary;
  return name ? { label: name, summary: openSummary } : { summary: openSummary };
}

/**
 * J5's platform notices, drawn in place of upstream's row: what a Crew member was told, a Crew
 * notice, and any notice the classifier has a summary for, with participants named. Null for
 * every other message, a notice nothing here can read included, which upstream's row shows.
 */
export function presentJ5TimelineNotice(
  message: J5UserMessageInput,
  labels: ReadonlyMap<string, string>,
  resolve: MessageResolver = m,
):
  | {
      readonly kind: "context";
      readonly contextKind: CrewContextNotice["kind"];
      readonly text: string;
    }
  | { readonly kind: "crew"; readonly notice: CrewNoticePresentation }
  | {
      readonly kind: "line";
      readonly noticeKind: J5NoticeKind;
      readonly summary: string;
      readonly detail: string | null;
    }
  | null {
  if (message.role !== "user" || message.createdBy !== "system") return null;
  const context = presentCrewContext(message, resolve);
  if (context !== null) return { kind: "context", contextKind: context.kind, text: context.text };
  const crew = presentCrewNotice(message);
  if (crew !== null) return { kind: "crew", notice: crew };
  const notice = presentJ5UserMessage(message, { resolve });
  if (notice?.group !== "notice" || notice.summary === null) return null;
  const named = (text: string) =>
    nameJ5NoticeParticipants(text, notice.participantIds, labels, resolve);
  return {
    kind: "line",
    noticeKind: notice.kind,
    summary: named(notice.summary),
    detail: notice.detail === null ? null : named(notice.detail),
  };
}

/**
 * The thread a letter's sender works in, as far as this person may know it. A narrower person
 * gets only what the server's identity read names for them, and only once the thread list is
 * live: until then it can still hold the last person's threads after a re-pair.
 */
export function j5TimelineSenderRef(
  message: J5UserMessageInput & { readonly senderThreadId?: string | undefined },
  presentation: J5UserMessagePresentation | null,
  timeline: J5Timeline,
) {
  if (presentation?.group !== "participant" || !timeline.accessConfirmed) return null;
  if (timeline.narrow)
    return presentation.senderId === null || !timeline.threadListLive
      ? null
      : (timeline.threads.get(presentation.senderId) ?? null);
  return j5SenderThreadRef({
    environmentId: timeline.environmentId,
    presentation,
    messageSenderThreadId: message.senderThreadId,
    participantThreads: timeline.threads,
  });
}
