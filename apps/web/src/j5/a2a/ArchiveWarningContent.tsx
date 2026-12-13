import { Tooltip, TooltipTrigger, TooltipPopup } from "../../components/ui/tooltip";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { InboxIcon, SendIcon } from "lucide-react";

import { RelativeAge } from "../RelativeAge";
import { Badge } from "../../components/ui/badge";
import type { CrewArchiveWorktreeEstimate } from "@t3tools/contracts/j5";
import {
  ARCHIVE_WARNING_WORKSPACE_NOTE,
  archiveWarningAskHeader,
  archiveWarningSeatConsequences,
  archiveWorktreeNotes,
  groupWorktreeEstimates,
  sentenceEnd,
  worktreeReasonLabel,
  worktreeShortPath,
  type ArchiveWarningCrew,
  type ArchiveWarningParticipant,
  type ArchiveWarningPayload,
  type ArchiveWarningRow,
  type ArchiveWarningWorktrees,
} from "@t3tools/client-runtime/j5/archiveFlow";

function ArchiveWarningWorktreeList({
  worktrees,
  heading,
}: {
  readonly worktrees: ReadonlyArray<CrewArchiveWorktreeEstimate>;
  readonly heading: string;
}) {
  const messages = useMessages();
  if (worktrees.length === 0) return null;
  return (
    <div>
      <p className="text-sm font-medium text-foreground">{heading}</p>
      <ul className="mt-1 space-y-1">
        {worktrees.map((worktree) => (
          <li key={`${worktree.crewInstanceId}:${worktree.seat}`} className="flex gap-2 text-sm">
            <span className="shrink-0 text-xs uppercase tracking-wide text-muted-foreground">
              {worktree.seat}
            </span>
            <Tooltip>
              <TooltipTrigger render={<span className="min-w-0 truncate font-mono text-xs" />}>
                {worktreeShortPath(worktree.path)}
              </TooltipTrigger>
              <TooltipPopup className="max-w-96 break-words">{worktree.path}</TooltipPopup>
            </Tooltip>
            {worktree.reason === null ? null : (
              <span className="ml-auto max-w-[60%] shrink-0 text-xs text-muted-foreground">
                {messages(worktreeReasonLabel[worktree.reason])}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Which worktrees J5 created for the Crews' seats archiving would remove, and which stay. It is
 * an estimate: the archive checks each one again, and a worktree that is still clean and merged
 * then is the only kind it removes. Shared by the Captain's dialog and the Fleet page's.
 */
export function ArchiveWarningWorktreeSection({
  worktrees,
  crews,
}: {
  readonly worktrees: ArchiveWarningWorktrees;
  readonly crews: ReadonlyArray<ArchiveWarningCrew>;
}) {
  const gt = useGT();
  const messages = useMessages();
  if (worktrees === null)
    return (
      <p className="border-t border-border/60 pt-3 text-muted-foreground">
        <T>Worktrees: couldn't check. Branches and pull requests remain.</T>
      </p>
    );
  const { removed, kept } = groupWorktreeEstimates(worktrees);
  return (
    <section aria-label={gt("Worktrees")} className="space-y-2 border-t border-border/60 pt-3">
      <ArchiveWarningWorktreeList
        worktrees={removed}
        heading={gt("Worktrees removed, if still clean and merged at archive time:")}
      />
      <ArchiveWarningWorktreeList worktrees={kept} heading={gt("Worktrees kept:")} />
      {archiveWorktreeNotes(
        worktrees.length,
        crews.flatMap((crew) => crew.seats),
      ).map((note) => (
        <p key={note} className="text-muted-foreground">
          {messages(note)}
        </p>
      ))}
    </section>
  );
}

/** The seats of one Crew with what ends for each; shared by the Captain's dialog and the Fleet page. */
export function ArchiveWarningCrewSeats({ crew }: { readonly crew: ArchiveWarningCrew }) {
  const messages = useMessages();
  return (
    <ul className="mt-1 space-y-1">
      {crew.seats.map((seat) => {
        const consequences = archiveWarningSeatConsequences(seat, messages);
        return (
          <li key={seat.seat} className="flex items-baseline gap-2 text-sm">
            <span className="shrink-0 text-xs uppercase tracking-wide text-muted-foreground">
              {seat.seat}
            </span>
            <ArchiveWarningParticipantName participant={seat.participant} />
            {consequences === "" ? null : (
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">{consequences}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const urgencyPresentation = {
  blocking: {
    label: msg("Blocking", { $context: "urgency badge on an ask: the agent cannot go on" }),
    variant: "destructive" as const,
  },
  soon: {
    label: msg("Soon", { $context: "urgency badge on an ask: an answer is wanted soon" }),
    variant: "warning" as const,
  },
  fyi: {
    label: msg("FYI", {
      $context: "urgency badge on an ask that needs no answer, short for 'for your information'",
    }),
    variant: "secondary" as const,
  },
  none: { label: msg("No urgency"), variant: "secondary" as const },
};

function ArchiveWarningParticipantName({
  participant,
}: {
  readonly participant: ArchiveWarningParticipant;
}) {
  return participant.tooltipParticipantId === null ? (
    <span className="font-medium text-foreground">{participant.displayName}</span>
  ) : (
    <Tooltip>
      <TooltipTrigger render={<span className="italic" />}>
        {participant.displayName}
      </TooltipTrigger>
      <TooltipPopup>{participant.tooltipParticipantId}</TooltipPopup>
    </Tooltip>
  );
}

function ArchiveWarningRowView({ row }: { readonly row: ArchiveWarningRow }) {
  const gt = useGT();
  const messages = useMessages();
  const urgency = urgencyPresentation[row.urgency ?? "none"];
  const isInbound = row.direction === "inbound";
  const DirectionIcon = isInbound ? InboxIcon : SendIcon;
  return (
    <li className="rounded-md border border-border/70 bg-muted/30 px-3 py-2">
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <Badge size="sm" variant={urgency.variant}>
          <span className="uppercase tracking-wide">{messages(urgency.label)}</span>
        </Badge>
        <span className="inline-flex shrink-0 items-center gap-1">
          <DirectionIcon aria-hidden className="size-3" />
          {isInbound
            ? gt("From", { $context: "an ask sent by the participant named next to it" })
            : gt("To", { $context: "an ask sent to the participant named next to it" })}
        </span>
        <ArchiveWarningParticipantName participant={row.participant} />
        <time className="ml-auto shrink-0 tabular-nums" dateTime={row.openedAt}>
          <T context="how long the ask has been open; the value is a relative age like '5m'">
            open{" "}
            <Var>
              <RelativeAge timestamp={row.openedAt} fallback={gt("couldn't check age")} />
            </Var>
          </T>
        </time>
      </div>
      <Tooltip>
        <TooltipTrigger
          render={
            <p className="mt-1 line-clamp-3 break-words text-sm leading-snug text-foreground" />
          }
        >
          {row.intent}
        </TooltipTrigger>
        <TooltipPopup className="max-w-96 break-words">{row.intent}</TooltipPopup>
      </Tooltip>
    </li>
  );
}

export function ArchiveWarningContent({ payload }: { readonly payload: ArchiveWarningPayload }) {
  const askCount = payload.openAsks.length;
  const crews = payload.crews?.state === "known" ? payload.crews.crews : [];
  const gt = useGT();
  const messages = useMessages();
  const askHeader = archiveWarningAskHeader(askCount, messages);
  return (
    <div className="space-y-3 text-left">
      {payload.factsUnavailable ? (
        <p>
          <T>Couldn't check open asks or the placement subtree.</T>
        </p>
      ) : null}
      {payload.placement.state === "unknown" && !payload.factsUnavailable ? (
        <p>
          <T>Placement subtree: couldn't check.</T>
        </p>
      ) : null}
      {payload.crews?.state === "unknown" && !payload.factsUnavailable ? (
        <p>
          <T>Crews it commands: couldn't check.</T>
        </p>
      ) : null}
      {crews.length > 0 ? (
        <section aria-label={gt("Crews retired first")}>
          <p className="mb-2 font-medium text-foreground">
            {gt(
              "{count, plural, =1 {A Captain is never archived alone. This Crew retires with it, every seat together:} other {A Captain is never archived alone. These Crews retire with it, every seat together:}}",
              { count: crews.length },
            )}
          </p>
          <ol className="space-y-2">
            {crews.map((crew) => (
              <li
                key={crew.crewInstanceId}
                className="rounded-md border border-border/70 bg-muted/30 px-3 py-2"
              >
                <p className="text-sm font-medium text-foreground">
                  <T>
                    Crew · <Var>{crew.crewName}</Var>
                  </T>{" "}
                  <span className="font-normal text-muted-foreground">
                    {gt("{count, plural, one {({count} seat)} other {({count} seats)}}", {
                      count: crew.seats.length,
                    })}
                  </span>
                </p>
                <ArchiveWarningCrewSeats crew={crew} />
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      {payload.placement.state === "known" ? (
        <p>
          {gt(
            "{count, plural, one {{count} agent placed under {threadTitle} keeps running:} other {{count} agents placed under {threadTitle} keep running:}}",
            { count: payload.placement.participants.length, threadTitle: payload.threadTitle },
          )}{" "}
          {payload.placement.participants.map((participant, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a fixed list read once for the dialog; entries have no id and may repeat.
            <span key={`${participant.displayName}-${index}`}>
              {index > 0 ? ", " : null}
              <ArchiveWarningParticipantName participant={participant} />
            </span>
          ))}
          {sentenceEnd(payload.placement.participants.at(-1)?.displayName ?? "")}
        </p>
      ) : null}
      {askCount > 0 ? (
        <section aria-label={gt("Open asks will be terminated and counterparties notified")}>
          <p className="mb-2 font-medium text-foreground">{askHeader}</p>
          <ol className="space-y-2">
            {payload.openAsks.map((row, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- a fixed list read once for the dialog; entries have no id and may repeat.
              <ArchiveWarningRowView key={`${row.direction}-${row.openedAt}-${index}`} row={row} />
            ))}
          </ol>
        </section>
      ) : null}
      {payload.worktrees === undefined ? (
        <p className="border-t border-border/60 pt-3 text-muted-foreground">
          {messages(ARCHIVE_WARNING_WORKSPACE_NOTE)}
        </p>
      ) : (
        <ArchiveWarningWorktreeSection worktrees={payload.worktrees} crews={crews} />
      )}
    </div>
  );
}
