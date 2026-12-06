import {
  ARCHIVE_WARNING_WORKSPACE_NOTE,
  archiveWarningAskHeader,
  archiveWarningSeatConsequences,
  archiveWorktreeNotes,
  groupWorktreeEstimates,
  sentenceEnd,
  worktreeReasonLabel,
  worktreeShortPath,
  type ArchiveWarning,
  type ArchiveWarningCrew,
  type ArchiveWarningPayload,
  type ArchiveWarningRow,
  type ArchiveWarningWorktrees,
} from "@t3tools/client-runtime/j5/archive-flow";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Modal, Platform, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { relativeTime } from "../../lib/time";
import { asksByUrgency } from "./archiveWarningOrder";

interface Presented {
  readonly warning: ArchiveWarning;
  readonly resolve: (confirmed: boolean) => void;
}

// Archive doors run outside React, so the request lives in the module and the host renders it.
let presented: Presented | null = null;
const listeners = new Set<() => void>();

function setPresented(next: Presented | null) {
  presented = next;
  for (const listener of listeners) listener();
}

/** Shows every measured fact and resolves true only when the person confirms. */
export function presentArchiveWarning(warning: ArchiveWarning): Promise<boolean> {
  presented?.resolve(false);
  return new Promise((resolve) => setPresented({ warning, resolve }));
}

function answer(confirmed: boolean) {
  const current = presented;
  if (current === null) return;
  setPresented(null);
  current.resolve(confirmed);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const getPresented = () => presented;

const URGENCY_LABELS = {
  blocking: msg("BLOCKING", { $context: "urgency badge on an open ask" }),
  soon: msg("SOON", { $context: "urgency badge on an open ask" }),
  fyi: msg("FYI", { $context: "urgency badge on an open ask" }),
  none: msg("NO URGENCY", { $context: "urgency badge on an open ask" }),
};
const URGENCY_CLASSES = {
  blocking: "text-danger-foreground",
  soon: "text-warning-foreground",
  fyi: "text-foreground-muted",
  none: "text-foreground-muted",
};

function AskRow({ row }: { readonly row: ArchiveWarningRow }) {
  const m = useMessages();
  const urgency = row.urgency ?? "none";
  return (
    <View className="gap-1 rounded-xl bg-grouped-card px-4 py-3">
      <View className="flex-row flex-wrap items-center">
        <AppText textRole="caption" className={`mr-2 font-t3-bold ${URGENCY_CLASSES[urgency]}`}>
          {m(URGENCY_LABELS[urgency])}
        </AppText>
        <AppText textRole="label" className="mr-2 min-w-0 shrink text-foreground-muted">
          {row.direction === "inbound" ? (
            <T>
              From{" "}
              <AppText textRole="label" className="font-t3-medium text-foreground">
                <Var>{row.participant.displayName}</Var>
              </AppText>
            </T>
          ) : (
            <T>
              To{" "}
              <AppText textRole="label" className="font-t3-medium text-foreground">
                <Var>{row.participant.displayName}</Var>
              </AppText>
            </T>
          )}
        </AppText>
        <AppText textRole="label" className="ml-auto tabular-nums text-foreground-tertiary">
          <T>
            open <Var>{relativeTime(row.openedAt, undefined, m)}</Var>
          </T>
        </AppText>
      </View>
      <AppText textRole="footnote" className="text-foreground" selectable>
        {row.intent}
      </AppText>
    </View>
  );
}

/** A name on its own full-width line, with what's known about it underneath (rubric §3.8). */
function FactRow(props: {
  readonly title: string;
  readonly middleEllipsis?: boolean;
  readonly details: ReadonlyArray<string | null>;
}) {
  const details = props.details.filter((detail) => detail !== null).join(" · ");
  return (
    <View>
      <AppText
        textRole="footnote"
        className="text-foreground"
        numberOfLines={props.middleEllipsis ? 1 : undefined}
        ellipsizeMode={props.middleEllipsis ? "middle" : undefined}
      >
        {props.title}
      </AppText>
      {details === "" ? null : (
        <AppText textRole="label" className="text-foreground-muted">
          {details}
        </AppText>
      )}
    </View>
  );
}

function WorktreeList({
  heading,
  worktrees,
}: {
  readonly heading: string;
  readonly worktrees: NonNullable<ArchiveWarningWorktrees>;
}) {
  const m = useMessages();
  if (worktrees.length === 0) return null;
  return (
    <View className="gap-2">
      <AppText textRole="body" className="font-t3-medium text-foreground">
        {heading}
      </AppText>
      {worktrees.map((worktree) => {
        const path = worktreeShortPath(worktree.path);
        return (
          <FactRow
            key={`${worktree.crewInstanceId}:${worktree.seat}`}
            title={path}
            middleEllipsis
            details={[
              path.includes(worktree.seat) ? null : worktree.seat,
              worktree.reason === null ? null : m(worktreeReasonLabel[worktree.reason]),
            ]}
          />
        );
      })}
    </View>
  );
}

/** Which worktrees J5 made for the Crews' seats archiving would remove, and which stay. */
function WorktreeSection({
  worktrees,
  crews,
}: {
  readonly worktrees: ArchiveWarningWorktrees;
  readonly crews: ReadonlyArray<ArchiveWarningCrew>;
}) {
  const gt = useGT();
  const m = useMessages();
  if (worktrees === null)
    return (
      <AppText textRole="footnote" className="text-foreground-muted">
        <T>Worktrees: couldn't check. Branches and pull requests remain.</T>
      </AppText>
    );
  const { removed, kept } = groupWorktreeEstimates(worktrees);
  return (
    <View className="gap-2">
      <WorktreeList
        heading={gt("Worktrees removed, if still clean and merged at archive time:")}
        worktrees={removed}
      />
      <WorktreeList heading={gt("Worktrees kept:")} worktrees={kept} />
      {archiveWorktreeNotes(
        worktrees.length,
        crews.flatMap((crew) => crew.seats),
      ).map((note) => (
        <AppText key={note} textRole="footnote" className="text-foreground-muted">
          {m(note)}
        </AppText>
      ))}
    </View>
  );
}

function ArchiveWarningFacts({ payload }: { readonly payload: ArchiveWarningPayload }) {
  const gt = useGT();
  const m = useMessages();
  const crews = payload.crews?.state === "known" ? payload.crews.crews : [];
  const asks = asksByUrgency(payload.openAsks);
  const placed =
    payload.placement.state === "known"
      ? payload.placement.participants.map((participant) => participant.displayName)
      : [];
  return (
    <View className="gap-4">
      {payload.factsUnavailable ? (
        <AppText textRole="body" className="text-foreground">
          <T>Couldn't check open asks or the placement subtree.</T>
        </AppText>
      ) : null}
      {payload.placement.state === "unknown" && !payload.factsUnavailable ? (
        <AppText textRole="body" className="text-foreground">
          <T>Placement subtree: couldn't check.</T>
        </AppText>
      ) : null}
      {payload.crews?.state === "unknown" && !payload.factsUnavailable ? (
        <AppText textRole="body" className="text-foreground">
          <T>Crews it commands: couldn't check.</T>
        </AppText>
      ) : null}
      {crews.length > 0 ? (
        <View className="gap-2">
          <AppText textRole="body" className="font-t3-medium text-foreground">
            {gt(
              "{count, plural, =1 {A Captain is never archived alone. This Crew retires with it, every seat together:} other {A Captain is never archived alone. These Crews retire with it, every seat together:}}",
              { count: crews.length },
            )}
          </AppText>
          {crews.map((crew) => (
            <View key={crew.crewInstanceId} className="gap-2 rounded-xl bg-grouped-card px-4 py-3">
              <AppText textRole="footnote" className="font-t3-medium text-foreground">
                {gt(
                  "{count, plural, one {Crew · {crewName} ({count} seat)} other {Crew · {crewName} ({count} seats)}}",
                  { count: crew.seats.length, crewName: crew.crewName },
                )}
              </AppText>
              {crew.seats.map((seat) => (
                <FactRow
                  key={seat.seat}
                  title={seat.participant.displayName}
                  details={[
                    seat.participant.displayName === seat.seat ? null : seat.seat,
                    archiveWarningSeatConsequences(seat, m) || null,
                  ]}
                />
              ))}
            </View>
          ))}
        </View>
      ) : null}
      {placed.length > 0 ? (
        <AppText textRole="body" className="text-foreground">
          {gt(
            "{count, plural, one {{count} agent placed under {threadTitle} keeps running: {names}{end}} other {{count} agents placed under {threadTitle} keep running: {names}{end}}}",
            {
              count: placed.length,
              threadTitle: payload.threadTitle,
              names: placed.join(", "),
              end: sentenceEnd(placed.at(-1) ?? ""),
            },
          )}
        </AppText>
      ) : null}
      {asks.length > 0 ? (
        <View className="gap-2">
          <AppText textRole="body" className="font-t3-medium text-foreground">
            {archiveWarningAskHeader(asks.length, m)}
          </AppText>
          {asks.map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a fixed list read once for the sheet; entries have no id and may repeat.
            <AskRow key={`${row.direction}-${row.openedAt}-${index}`} row={row} />
          ))}
        </View>
      ) : null}
      {payload.worktrees === undefined ? (
        <AppText textRole="footnote" className="text-foreground-muted">
          {m(ARCHIVE_WARNING_WORKSPACE_NOTE)}
        </AppText>
      ) : (
        <WorktreeSection worktrees={payload.worktrees} crews={crews} />
      )}
    </View>
  );
}

/** J5's archive warning (register D13): every fact, scrollable, with one destructive confirm. */
export function ArchiveWarningHost() {
  const gt = useGT();
  const current = useSyncExternalStore(subscribe, getPresented, getPresented);
  if (current === null) return null;
  const { warning } = current;
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      onRequestClose={() => answer(false)}
    >
      {/* A Modal is its own native hierarchy, so it measures its own safe area. The theme's
          surface goes on a View, as upstream's sheets do: SafeAreaView doesn't take className. */}
      <SafeAreaProvider style={{ flex: 1 }}>
        <View className="flex-1 bg-sheet">
          <SafeAreaView style={{ flex: 1 }}>
            <AppText textRole="title" className="px-5 pb-2 pt-5 font-t3-bold text-foreground">
              {warning.title}
            </AppText>
            <ScrollView className="flex-1" contentContainerClassName="px-5 pb-6 pt-2">
              {warning.payload === null ? null : <ArchiveWarningFacts payload={warning.payload} />}
            </ScrollView>
            <View className="flex-row gap-3 border-t border-separator px-5 pb-2 pt-3">
              <View className="flex-1">
                <Button label={gt("Cancel")} fullWidth onPress={() => answer(false)} />
              </View>
              <View className="flex-1">
                <Button
                  label={warning.confirmLabel}
                  tone="danger"
                  fullWidth
                  onPress={() => answer(true)}
                />
              </View>
            </View>
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}
