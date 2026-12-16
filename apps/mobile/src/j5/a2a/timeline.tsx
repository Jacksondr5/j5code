import { j5MessageAuthorName } from "@t3tools/client-runtime/j5/participantIdentity";
import {
  crewApprovalSummary,
  crewDeclinedDetail,
  crewDeclinedSummary,
  crewNoticeLines,
  type CrewContextNotice,
  type CrewNoticePresentation,
} from "@t3tools/client-runtime/j5/crewNotices";
import type {
  J5NoticeKind,
  J5PromptKind,
  J5UserMessageInput,
  J5UserMessagePresentation,
} from "@t3tools/client-runtime/j5/userMessagePresentation";
import { isSharedNote } from "@t3tools/client-runtime/j5/sharedConversation";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { useOpenLinkedThread } from "../../features/threads/useOpenLinkedThread";
import { cn } from "../../lib/cn";
import { useQuietThreadShell } from "../../state/entities";
import { PersonAvatar } from "../sharing/PersonAvatar";
import { SharedConversationNote } from "../sharing/SharedConversationNote";
import {
  j5TimelineSenderRef,
  presentJ5TimelineNotice,
  type J5FeedMessagePresentation,
  type J5Timeline,
} from "./timelinePresentation";

export {
  j5FoldHeader,
  resolveJ5FeedMessage,
  type J5FeedMessagePresentation,
  type J5Timeline,
} from "./timelinePresentation";

/**
 * J5's platform notices in place of upstream's row, each one grey line on the left that opens
 * to its detail (web's `J5NoticeLine`): a shared conversation's note, what a Crew member was told,
 * a Crew notice's lines, and every notice the classifier has a summary for.
 */
export function renderJ5TimelineNotice(input: {
  readonly message: J5UserMessageInput;
  readonly timestampLabel: string;
  readonly timeline: J5Timeline;
}) {
  if (isSharedNote(input.message)) {
    return <SharedConversationNote message={input.message} timestampLabel={input.timestampLabel} />;
  }
  const notice = presentJ5TimelineNotice(
    input.message,
    input.timeline.labels,
    input.timeline.resolve,
  );
  if (notice === null) return null;
  if (notice.kind === "crew") {
    return (
      <CrewNotice
        notice={notice.notice}
        timestampLabel={input.timestampLabel}
        environmentId={String(input.timeline.environmentId)}
      />
    );
  }
  return (
    <View className="mb-5 items-start px-1">
      {notice.kind === "context" ? (
        // What the model read, long and not written for the person, so it opens on request.
        <J5ContextNotice
          contextKind={notice.contextKind}
          text={notice.text}
          timestampLabel={input.timestampLabel}
        />
      ) : (
        <J5NoticeLine
          icon={NOTICE_ICONS[notice.noticeKind] ?? "bell.badge"}
          summary={notice.summary}
          timestampLabel={input.timestampLabel}
        >
          {notice.detail === null ? null : <J5NoticeDetailText text={notice.detail} />}
        </J5NoticeLine>
      )}
    </View>
  );
}

function J5ContextNotice(props: {
  readonly contextKind: CrewContextNotice["kind"];
  readonly text: string;
  readonly timestampLabel: string;
}) {
  const gt = useGT();
  return (
    <J5NoticeLine
      icon="person.2"
      summary={
        props.contextKind === "roster-changed"
          ? gt("Roster changed from J5", { $context: "J5 told a Crew member its roster changed" })
          : gt("Introduction from J5", { $context: "J5's introduction to a new Crew member" })
      }
      timestampLabel={props.timestampLabel}
    >
      <Text selectable className="font-mono text-xs leading-relaxed text-foreground-muted">
        {props.text}
      </Text>
    </J5NoticeLine>
  );
}

const NOTICE_ICONS: Partial<Record<J5NoticeKind, AppSymbolName>> = {
  silence: "bubble.left",
  "not-delivered": "exclamationmark.circle",
  "exchange-dropped": "slash.circle",
  "exchange-withdrawn": "arrow.uturn.backward",
  "back-in-reach": "wifi",
  "crew-archived": "archivebox.fill",
};

/** The icon for each of J5's prompts in upstream's Automation row. */
export const J5_PROMPT_ICONS: Record<Exclude<J5PromptKind, "automation">, AppSymbolName> = {
  "playbook-step": "list.number",
  "native-question": "questionmark.bubble",
};

const TONE_TINT = {
  bad: "accent-danger-foreground",
  warn: "accent-warning-foreground",
  none: "accent-foreground-muted",
} as const;

/** One grey line with an icon, a summary and the time; with a detail, it opens beneath a rule. */
function J5NoticeLine(props: {
  readonly icon: AppSymbolName;
  readonly tone?: keyof typeof TONE_TINT;
  readonly summary: string;
  readonly timestampLabel: string;
  readonly children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const hasDetail = props.children !== undefined && props.children !== null;
  const line = (
    <>
      <SymbolView
        name={props.icon}
        size={13}
        tintColorClassName={TONE_TINT[props.tone ?? "none"]}
        type="monochrome"
      />
      <Text
        numberOfLines={open ? undefined : 1}
        className="min-w-0 shrink text-xs text-foreground-muted"
      >
        {props.summary}
      </Text>
      {props.timestampLabel ? (
        <Text className="shrink-0 text-xs tabular-nums text-foreground-muted opacity-70">
          {props.timestampLabel}
        </Text>
      ) : null}
    </>
  );
  const lineClass = "max-w-full flex-row items-center gap-1.5 py-0.5";
  return (
    <View className="max-w-[85%] items-start gap-1">
      {hasDetail ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          hitSlop={6}
          className={lineClass}
          onPress={() => setOpen((value) => !value)}
        >
          {line}
          <SymbolView
            name={open ? "chevron.up" : "chevron.down"}
            size={11}
            tintColorClassName="accent-chevron"
            type="monochrome"
          />
        </Pressable>
      ) : (
        <View className={lineClass}>{line}</View>
      )}
      {hasDetail && open ? (
        <View className="ml-1.5 max-w-full border-l border-border pl-3">{props.children}</View>
      ) : null}
    </View>
  );
}

function J5NoticeDetailText(props: { readonly text: string }) {
  return (
    <Text selectable className="text-xs leading-relaxed text-foreground-muted">
      {props.text}
    </Text>
  );
}

function OpenSeatThread(props: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly label: string;
}) {
  const openLinkedThread = useOpenLinkedThread();
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={6}
      onPress={() =>
        openLinkedThread({ environmentId: props.environmentId, threadId: props.threadId })
      }
    >
      <Text className="font-t3-medium text-xs text-foreground-secondary">{props.label}</Text>
    </Pressable>
  );
}

/**
 * A Crew notice in the Captain's thread (web's `renderCrewNotice`): the approval or decline line,
 * then one line per seat that needs the person. A seat whose thread was never created has no link.
 */
function CrewNotice(props: {
  readonly notice: CrewNoticePresentation;
  readonly timestampLabel: string;
  readonly environmentId: string;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { notice, timestampLabel, environmentId } = props;
  if (notice.kind === "gate" && notice.decision === "declined") {
    return (
      <View className="mb-5 items-start px-1">
        <J5NoticeLine
          icon="person.2"
          summary={crewDeclinedSummary(notice, resolve)}
          timestampLabel={timestampLabel}
        >
          <J5NoticeDetailText text={crewDeclinedDetail(notice, resolve)} />
        </J5NoticeLine>
      </View>
    );
  }
  const summary = crewApprovalSummary(notice, resolve);
  return (
    <View className="mb-5 items-start gap-1 px-1">
      {summary === null || notice.kind !== "gate" ? null : (
        <J5NoticeLine icon="person.2" summary={summary} timestampLabel={timestampLabel}>
          {notice.changes === null ? null : (
            <J5NoticeDetailText
              text={gt("Changed by the person: {changes}.", {
                changes: notice.changes,
                $context: "the person's edits to an approved Crew roster",
              })}
            />
          )}
          <View className="mt-1 flex-row flex-wrap items-center gap-3">
            {notice.roster.map((seat) => (
              <OpenSeatThread
                key={seat.threadId}
                environmentId={environmentId}
                threadId={seat.threadId}
                label={seat.seat}
              />
            ))}
          </View>
        </J5NoticeLine>
      )}
      {crewNoticeLines(notice, resolve).map((line, index) => (
        <J5NoticeLine
          // oxlint-disable-next-line react/no-array-index-key -- a folded notice can repeat a seat with the same reason, so no field is unique.
          key={`${line.threadId ?? line.seat}:${index}`}
          icon={line.tone === "bad" ? "exclamationmark.circle" : "exclamationmark.triangle"}
          tone={line.tone}
          summary={line.summary}
          timestampLabel={timestampLabel}
        >
          {line.detail === null && line.threadId === null ? null : (
            <>
              {line.detail === null ? null : <J5NoticeDetailText text={line.detail} />}
              {line.threadId === null ? null : (
                <View className="mt-1 flex-row">
                  <OpenSeatThread
                    environmentId={environmentId}
                    threadId={line.threadId}
                    label={gt("Open seat thread", {
                      $context: "verb, link that opens a Crew seat's thread",
                    })}
                  />
                </View>
              )}
            </>
          )}
        </J5NoticeLine>
      ))}
    </View>
  );
}

export function Tag(props: { readonly label: string; readonly tone?: "warning" | "success" }) {
  return (
    <View
      className={cn(
        "shrink-0 rounded-full border px-1.5",
        props.tone === "warning"
          ? "border-warning-border bg-warning"
          : props.tone === "success"
            ? "border-transparent bg-adaptive-emerald-500-a12-a16"
            : "border-border",
      )}
    >
      <Text
        className={cn(
          "font-t3-medium text-2xs",
          props.tone === "warning"
            ? "text-warning-foreground"
            : props.tone === "success"
              ? "text-adaptive-emerald-700-300"
              : "text-foreground-muted",
        )}
      >
        {props.label}
      </Text>
    </View>
  );
}

function useSenderThread(
  message: J5UserMessageInput & { readonly senderThreadId?: string | undefined },
  presentation: J5FeedMessagePresentation,
  timeline: J5Timeline,
) {
  const ref = j5TimelineSenderRef(message, presentation.j5, timeline);
  // A peer's thread opens only from a client connected to that peer, and only if the person can
  // see it there; the client's own thread list answers both.
  const shell = useQuietThreadShell(ref);
  return { ref: shell === null ? null : ref, title: shell?.title };
}

/**
 * The line above a message from anyone but the reader, or above the reader's Inbox reply: who is
 * speaking, with at most one tag or badge. Nothing for a message J5 did not read.
 */
export function J5MessageAuthorLine(props: {
  readonly message: J5UserMessageInput & { readonly senderThreadId?: string | undefined };
  readonly presentation: J5FeedMessagePresentation;
  readonly timeline: J5Timeline;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const j5 = props.presentation.j5;
  if (j5 === null) return null;
  if (j5.group === "person") {
    if (j5.viaInbox) {
      return (
        <Text className="mb-1 pr-1 text-2xs text-foreground-muted">
          <T context="sender of a message the reader sent from the Inbox">You · via Inbox</T>
        </Text>
      );
    }
    const author = props.presentation.sharedAuthor;
    if (author === undefined) return null;
    // The reader's own message names only who edited it while it was queued.
    if (author.you) {
      return author.editedBy === null ? null : (
        <Text className="mb-1 pr-1 text-2xs text-foreground-muted">
          <T>
            Edited by <Var>{author.editedBy}</Var>
          </T>
        </Text>
      );
    }
    return (
      <PersonLine
        personId={author.personId ?? null}
        name={author.name}
        label={author.name ?? gt("Someone without a name")}
        email={author.email}
      >
        {author.editedBy === null ? (
          <Text className="font-t3-medium text-xs text-foreground">
            {author.name ?? gt("Someone without a name")}
          </Text>
        ) : author.name === null ? (
          <T>
            <Text className="font-t3-medium text-xs text-foreground">Someone without a name</Text> ·
            edited by <Var>{author.editedBy}</Var>
          </T>
        ) : (
          <T>
            <Text className="font-t3-medium text-xs text-foreground">
              <Var>{author.name}</Var>
            </Text>{" "}
            · edited by <Var>{author.editedBy}</Var>
          </T>
        )}
      </PersonLine>
    );
  }
  if (j5.group === "other-person") {
    const name = j5MessageAuthorName({
      presentation: j5,
      participantLabels: props.timeline.labels,
      senderThreadTitle: undefined,
      resolve,
    });
    return (
      <PersonLine
        personId={j5.senderId}
        name={j5.senderName ?? props.timeline.labels.get(j5.senderId) ?? null}
        label={name ?? gt("Someone without a name")}
        email={props.timeline.personEmails?.get(j5.senderId)}
      >
        <T context="sender of a message another person sent from the Inbox">
          <Text className="font-t3-medium text-xs text-foreground">
            <Var>{name}</Var>
          </Text>{" "}
          · via Inbox
        </T>
      </PersonLine>
    );
  }
  if (j5.group !== "participant") return null;
  return <ParticipantAuthorLine {...props} j5={j5} />;
}

/**
 * Another person's line above their message: their avatar, then their name and what follows.
 * Tapped, it opens their card: the full name and their account's verified email, so two people
 * with one name are told apart (People and access AC76).
 */
function PersonLine(props: {
  readonly personId: string | null;
  readonly name: string | null;
  /** The name as the line shows it, or its stand-in for someone without one. */
  readonly label: string;
  readonly email: string | null | undefined;
  readonly children: ReactNode;
}) {
  return (
    <View className="mb-1 max-w-[85%] flex-row pl-1">
      <Menu
        actions={[
          {
            id: "person",
            title: props.label,
            ...(props.email == null ? {} : { subtitle: props.email }),
          },
        ]}
      >
        <Pressable accessibilityRole="button" className="flex-row items-center gap-1.5">
          <PersonAvatar personId={props.personId} name={props.name} />
          <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
            {props.children}
          </Text>
        </Pressable>
      </Menu>
    </View>
  );
}

/** The identity line above a participant's letter: the sender's name and one tag or badge. */
function ParticipantAuthorLine(props: {
  readonly message: J5UserMessageInput & { readonly senderThreadId?: string | undefined };
  readonly presentation: J5FeedMessagePresentation;
  readonly timeline: J5Timeline;
  readonly j5: Extract<J5UserMessagePresentation, { group: "participant" }>;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { j5 } = props;
  const openLinkedThread = useOpenLinkedThread();
  const sender = useSenderThread(props.message, props.presentation, props.timeline);
  // A sender whose name is on its way keeps the line's height without a stand-in word.
  const named =
    j5.senderId === null || !props.timeline.pending.has(j5.senderId) || !!sender.title?.trim();
  const name = named
    ? j5MessageAuthorName({
        presentation: j5,
        participantLabels: props.timeline.labels,
        senderThreadTitle: sender.title,
        resolve,
      })
    : " ";
  const { ref } = sender;
  return (
    <View className="mb-1 max-w-[85%] flex-row items-center gap-1.5 pl-1">
      {/* The sender's name opens its thread where the reader can see it, as web's link does. */}
      {ref === null ? (
        <Text className="shrink font-t3-medium text-xs text-foreground" numberOfLines={1}>
          {name}
        </Text>
      ) : (
        <Pressable
          accessibilityRole="link"
          accessibilityHint={gt("Opens the sender's thread")}
          hitSlop={6}
          className="shrink"
          onPress={() =>
            openLinkedThread({
              environmentId: String(ref.environmentId),
              threadId: String(ref.threadId),
            })
          }
        >
          <Text className="font-t3-medium text-xs text-foreground" numberOfLines={1}>
            {name}
          </Text>
        </Pressable>
      )}
      {j5.tag === "brief" ? (
        <Text className="shrink-0 text-xs text-foreground-muted">
          <T context="noun, tag on a Crew seat's brief from its Captain">· brief</T>
        </Text>
      ) : null}
      {j5.tag === "automation" ? (
        <Tag label={gt("Automation", { $context: "tag on a message sent by an automation" })} />
      ) : null}
      {j5.tag === "outside-agent" ? (
        <Tag
          label={gt("Outside agent", {
            $context: "tag on a message sent by an agent connected from outside, over MCP",
          })}
        />
      ) : null}
      {j5.badge === "expects-reply" ? (
        <Tag
          label={gt("Expects reply", { $context: "badge, the sender is waiting for a reply" })}
          tone="warning"
        />
      ) : null}
      {j5.badge === "replied" ? (
        <Tag
          label={gt("Replied", { $context: "badge, the message has been replied to" })}
          tone="success"
        />
      ) : null}
    </View>
  );
}

/**
 * The opened row's "Open thread" for a message J5 read: the sender's resolved thread, which
 * upstream's footer cannot reach for a spawn brief or a peer's message (no `senderThreadId`).
 */
export function J5OpenSenderThread(props: {
  readonly message: J5UserMessageInput & { readonly senderThreadId?: string | undefined };
  readonly presentation: J5FeedMessagePresentation;
  readonly timeline: J5Timeline;
}) {
  const openLinkedThread = useOpenLinkedThread();
  const { ref } = useSenderThread(props.message, props.presentation, props.timeline);
  if (ref === null) return null;
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={6}
      onPress={() =>
        openLinkedThread({
          environmentId: String(ref.environmentId),
          threadId: String(ref.threadId),
        })
      }
    >
      <Text className="font-t3-medium text-xs text-foreground-secondary">
        <T context="verb, link that opens the sender's thread">Open thread</T>
      </Text>
    </Pressable>
  );
}
