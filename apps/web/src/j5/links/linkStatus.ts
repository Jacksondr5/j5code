import {
  isPeerCredentialRejected,
  peerPollState,
  peerPollStoppedReason,
} from "@t3tools/contracts/j5";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import {
  otherSideOf,
  toolsLevelOf,
  type LinkPair,
  type LinkPairSide,
  type ToolsExpiry,
} from "./linkPairs";

type RecordedSide = LinkPairSide & { readonly record: NonNullable<LinkPairSide["record"]> };

const isRecorded = (side: LinkPairSide): side is RecordedSide => side.record !== null;

export interface MessagesStatus {
  /** How messages travel between the two servers. */
  readonly travel: string;
  /** Whether a server that polls is there now, and what is waiting for it. */
  readonly state: string | null;
  /** What a server that stores for a poller can reach, when its agents have tools there. */
  readonly reach: string | null;
  /** What is wrong on either side, each as its own line. */
  readonly problems: ReadonlyArray<string>;
}

const sideState = (
  side: RecordedSide,
  other: string,
  nowMs: number,
  resolve: MessageResolver,
): string | null => {
  const state = peerPollState(side.record, nowMs);
  const polling =
    state === null
      ? null
      : state.kind === "never"
        ? side.record.linkMode === "store"
          ? resolve(msg("{other} has not polled yet", { other }))
          : resolve(msg("not polled yet"))
        : state.kind === "online"
          ? resolve(
              msg("online · last polled {time}", {
                time: formatRelativeTimeLabel(state.lastPolledAt, nowMs, resolve),
              }),
            )
          : resolve(
              msg("offline since {time}", {
                time: formatRelativeTimeLabel(state.since, nowMs, resolve),
              }),
            );
  const waiting =
    side.record.waitingCount > 0 && side.record.oldestWaitingAt !== null
      ? resolve(
          msg(
            "{count, plural, one {{count} waiting · oldest {time}} other {{count} waiting · oldest {time}}}",
          ),
          {
            count: side.record.waitingCount,
            time: formatRelativeTimeLabel(side.record.oldestWaitingAt, nowMs, resolve),
          },
        )
      : null;
  const parts = [polling, waiting].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(" · ");
};

const sideProblem = (
  side: RecordedSide,
  other: string,
  resolve: MessageResolver,
): string | null => {
  const peer = side.record;
  if (isPeerCredentialRejected(peer)) {
    return resolve(
      msg("{other} ended messaging with {server}. Remove the link, then link them again.", {
        other,
        server: side.label,
      }),
    );
  }
  const stopped = peerPollStoppedReason(peer);
  if (stopped !== null) {
    return resolve(
      msg("{server}: polling stopped. {reason}", { server: side.label, reason: stopped }),
    );
  }
  if (peer.lastError !== null) {
    return resolve(msg("{server}: {error}", { server: side.label, error: peer.lastError }));
  }
  return peer.linkMode === "push" && peer.inboundSession === "missing"
    ? resolve(
        msg("{server}: no live session for {other}, so its messages are refused", {
          server: side.label,
          other,
        }),
      )
    : null;
};

/** The messages part of a pair, or null when neither server this client read records the other. */
export function messagesStatusOf(
  pair: LinkPair,
  nowMs: number,
  resolve: MessageResolver = m,
): MessagesStatus | null {
  const recorded = pair.sides.filter(isRecorded);
  const holder = recorded[0];
  if (holder === undefined) return null;
  const storer =
    holder.record.linkMode === "store"
      ? holder
      : holder.record.linkMode === "poll"
        ? otherSideOf(pair, holder)
        : null;
  const poller = storer === null ? null : otherSideOf(pair, storer);
  // A storer's record carries its poller's heartbeat and what waits for it, so it speaks first.
  const speaker = recorded.find((side) => side === storer) ?? holder;
  const halfRecorded = pair.sides.some((side) => side.read && !isRecorded(side));
  return {
    travel: halfRecorded
      ? resolve(
          msg("Not travelling: only {holder} records {other}", {
            holder: holder.label,
            other: otherSideOf(pair, holder).label,
          }),
        )
      : storer === null || poller === null
        ? resolve(msg("Sent directly both ways"))
        : resolve(
            msg("{poller} polls {storer} for messages", {
              poller: poller.label,
              storer: storer.label,
            }),
          ),
    state: sideState(speaker, otherSideOf(pair, speaker).label, nowMs, resolve),
    reach:
      storer !== null && poller !== null && toolsLevelOf(storer) !== "off"
        ? resolve(
            msg("{storer}''s agents reach {poller} only while {poller} is running", {
              storer: storer.label,
              poller: poller.label,
            }),
          )
        : null,
    problems: pair.sides.flatMap((side) => {
      const other = otherSideOf(pair, side).label;
      if (isRecorded(side)) return sideProblem(side, other, resolve) ?? [];
      if (!side.read) return [];
      // A server that ended messaging already says what to do; this one adds only the fact.
      return [
        recorded.some((each) => isPeerCredentialRejected(each.record))
          ? resolve(msg("{server} holds no record of {other}", { server: side.label, other }))
          : resolve(
              msg(
                "{server} holds no record of {other}. Link them again to repair it, or remove the link.",
                { server: side.label, other },
              ),
            ),
      ];
    }),
  };
}

const DAY_MS = 86_400_000;

/** When a pair's tools run out, in the row's words; null when no direction has any. */
export function toolsExpiryLine(
  expiry: ToolsExpiry,
  nowMs: number,
  messaging: boolean,
  resolve: MessageResolver = m,
): string | null {
  if (expiry.kind === "none") return null;
  const distance = Math.abs(expiry.at.epochMilliseconds - nowMs);
  if (expiry.kind === "running") {
    return resolve(
      msg(
        "{count, plural, one {Tool access runs out in {count} day unless it's used} other {Tool access runs out in {count} days unless it's used}}",
      ),
      { count: Math.max(1, Math.ceil(distance / DAY_MS)) },
    );
  }
  const ago = Math.floor(distance / DAY_MS);
  const ranOut =
    ago === 0
      ? resolve(msg("Tool access ran out today."))
      : resolve(
          msg(
            "{count, plural, one {Tool access ran out {count} day ago.} other {Tool access ran out {count} days ago.}}",
          ),
          { count: ago },
        );
  return `${ranOut}${messaging ? ` ${resolve(msg("Messages still work."))}` : ""}`;
}
