import {
  type PlaybookStagesView,
  playbookRunSelection,
  playbookRunStatus,
  playbookStagesView,
  presentPlaybook,
  rememberPlaybookStagesView,
  selectedPlaybookRun,
  stepsExpandedFor,
} from "@t3tools/client-runtime/j5/playbooks";
import { j5LedgerSupported } from "@t3tools/client-runtime/j5/readSources";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { Chip } from "../../components/ui/Chip";
import { AppText as Text } from "../../components/ui/AppText";
import { m, type MessageResolver } from "../../i18n/messages";
import { useEnvironmentServerConfig, useThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";
import { J5_CARD_CHROME, J5CardEyebrow } from "../components/J5Card";
import { j5Environment } from "../state";
import { usePlaybookRefresh } from "./usePlaybookRefresh";

/**
 * The thread's running Playbook, for its carousel: null once no run is active, so the card leaves
 * when its run completes (D9). The expanded steps and the run the person picked last across the
 * moments the composer unmounts the carousel, but steps stay expanded only for the run they were
 * opened on.
 */
export function usePlaybookCard(environmentId: EnvironmentId, threadId: ThreadId) {
  const focused = useIsFocused();
  const runtime = useRemoteEnvironmentRuntime(environmentId);
  const thread = useThreadShell(scopeThreadRef(environmentId, threadId));
  // A thread's Playbook runs are part of the thread, so anyone who reads it reads them.
  const supported = j5LedgerSupported(useEnvironmentServerConfig(environmentId)) !== false;
  const query = useEnvironmentQuery(
    supported ? j5Environment.playbooks({ environmentId, input: { threadId } }) : null,
  );
  const viewKey = `${environmentId}:${threadId}`;
  const [view, setViewState] = useState(() => playbookStagesView(viewKey));
  const setView = (next: PlaybookStagesView) => {
    rememberPlaybookStagesView(viewKey, next);
    setViewState(next);
  };
  usePlaybookRefresh({
    focused,
    connected: runtime?.connectionState === "connected",
    supported,
    isPending: query.isPending,
    refreshKey: `${thread?.latestRun?.runId}:${thread?.latestRun?.status}`,
    refresh: query.refresh,
  });
  const runs = query.data?.runs ?? [];
  const active = runs.find((run) => run.status === "active");
  if (active === undefined) return null;
  return {
    active,
    runs,
    shown: selectedPlaybookRun(runs, view.selectedRunId) ?? active,
    outOfDate: query.error !== null && query.error !== undefined,
    view,
    setView,
    expanded: stepsExpandedFor(view, active.runId),
    setExpanded: (expanded: boolean) =>
      setView({ ...view, expanded, expandedRunId: expanded ? active.runId : null }),
  };
}

export type PlaybookCardState = NonNullable<ReturnType<typeof usePlaybookCard>>;

function StepSegments(props: { readonly run: PlaybookCardState["active"] }) {
  const { steps } = presentPlaybook(props.run);
  if (steps.length < 2 || steps.length > 10) return null;
  return (
    <View
      className="ml-1 w-10 flex-row gap-0.5"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {steps.map((step) => (
        <View
          key={step.id}
          className={`h-[3px] min-w-0 flex-1 rounded-full ${
            step.state === "earlier"
              ? "bg-foreground-muted/40"
              : step.current
                ? "bg-primary"
                : "bg-foreground-muted/25"
          }`}
        />
      ))}
    </View>
  );
}

const cardStatus = (card: PlaybookCardState, resolve: MessageResolver) =>
  card.outOfDate ? resolve(msg("Out of date")) : null;

function PlaybookFaceRows(props: {
  readonly card: PlaybookCardState;
  readonly run: PlaybookCardState["active"];
}) {
  const { run } = props;
  const gt = useGT();
  const messages = useMessages();
  const display = presentPlaybook(run, messages);
  return (
    <>
      <View className="h-4 flex-row items-center gap-1.5">
        <J5CardEyebrow
          label={gt("Playbook", {
            $context: "eyebrow on the card for the thread's running Playbook",
          })}
        />
        <Text numberOfLines={1} className="shrink text-xs text-foreground-muted">
          {[cardStatus(props.card, messages), ...display.flags].filter(Boolean).join(" · ")}
        </Text>
        <StepSegments run={run} />
      </View>
      <Text numberOfLines={1} className="text-sm font-t3-medium text-foreground">
        {display.headline}
      </Text>
    </>
  );
}

export function PlaybookCardFace(props: { readonly card: PlaybookCardState }) {
  return <PlaybookFaceRows card={props.card} run={props.card.active} />;
}

export const playbookCardLabel = (card: PlaybookCardState, resolve: MessageResolver = m) => {
  const display = presentPlaybook(card.active, resolve);
  return [resolve(msg("Playbook")), display.headline, ...display.flags, cardStatus(card, resolve)]
    .filter(Boolean)
    .join(". ");
};

/** The expanded Playbook card: alone in the row, its steps under the folded face. */
export function PlaybookSteps(props: {
  readonly card: PlaybookCardState;
  readonly onFold: () => void;
}) {
  const { card } = props;
  const gt = useGT();
  const messages = useMessages();
  const { runs, shown: run, view } = card;
  const display = presentPlaybook(run, messages);
  return (
    <View className="px-4 pb-3" accessibilityLabel={gt("Playbook progress")}>
      <View className={`${J5_CARD_CHROME} px-4 pb-2.5 pt-[5.25px]`}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: true }}
          accessibilityLabel={gt("Fold playbook {title}", { title: run.title })}
          onPress={props.onFold}
          className="min-h-[35px] justify-center active:opacity-70"
        >
          <PlaybookFaceRows card={card} run={run} />
        </Pressable>
        <ScrollView
          className="mt-2 max-h-48 border-t border-border-subtle pt-1.5"
          nestedScrollEnabled
          accessibilityLabel={gt("Playbook stages")}
        >
          <Text className="my-2 text-xs text-foreground">{run.title}</Text>
          {display.holder && (
            <Text className="my-2 text-xs text-foreground-muted">{display.holder}</Text>
          )}
          {runs.length > 1 && (
            <ScrollView
              horizontal
              className="my-2"
              contentContainerClassName="gap-2"
              accessibilityLabel={gt("Playbook runs")}
            >
              {runs.map((entry, index) => (
                <Chip
                  key={entry.runId}
                  size="small"
                  label={
                    index === 0
                      ? gt("Latest", { $context: "chip for a Playbook's most recent run" })
                      : runChipTime(entry.createdAt)
                  }
                  accessibilityLabel={gt("{title}, {status}, {time}", {
                    title: entry.title,
                    status: playbookRunStatus(entry.status, messages),
                    time: new Date(entry.createdAt).toLocaleString(),
                  })}
                  selected={entry.runId === run.runId}
                  onPress={() =>
                    card.setView({
                      ...view,
                      selectedRunId: playbookRunSelection(runs, entry.runId),
                    })
                  }
                />
              ))}
            </ScrollView>
          )}
          {card.outOfDate && (
            <Text accessibilityRole="alert" className="my-2 text-xs text-foreground-muted">
              <T>Progress could not refresh. Showing the last received state.</T>
            </Text>
          )}
          {run.checkpointSummary && (
            <Text className="my-2 text-xs text-foreground-muted">
              {gt("Submitted for approval: {summary}", { summary: run.checkpointSummary })}
            </Text>
          )}
          {display.revisionHistory && (
            <Text className="my-2 text-xs text-foreground-muted">{display.revisionHistory}</Text>
          )}
          {display.cancelReason && (
            <Text accessibilityRole="alert" className="my-2 text-xs text-foreground-muted">
              {display.cancelReason}
            </Text>
          )}
          {display.steps.map((step, index) => (
            <View
              key={step.id}
              accessible
              accessibilityLabel={`${index + 1}. ${step.title}, ${step.label}`}
              className="flex-row items-center gap-2 py-1"
            >
              <View className="h-4 w-6 items-center justify-center">
                {step.current ? (
                  <View className="size-3 items-center justify-center rounded-full border border-primary">
                    <View className="size-1 rounded-full bg-primary" />
                  </View>
                ) : (
                  <View className={step.state === "earlier" ? undefined : "opacity-40"}>
                    <SymbolView
                      name="circle"
                      size={12}
                      tintColorClassName="accent-foreground-muted"
                    />
                  </View>
                )}
              </View>
              <Text
                className={`min-w-0 flex-1 text-xs ${step.current ? "font-t3-medium text-foreground" : "text-foreground-muted"}`}
              >
                {index + 1}. {step.title}
              </Text>
            </View>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

/** A run's chip: its time today, or its date and time on another day. The status shows on the card face. */
function runChipTime(createdAt: string): string {
  const created = new Date(createdAt);
  return created.toDateString() === new Date().toDateString()
    ? created.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : created.toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}
