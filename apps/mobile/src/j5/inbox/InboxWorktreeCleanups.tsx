import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  answeredAgeLabel,
  answerFailure,
  cleanupButtons,
  cleanupNeedsAttention,
  cleanupTitle,
  commitsAheadLabel,
  groupCleanupOutcomes,
  mergeWorktreeCleanupSources,
  orderCleanupRows,
  outcomeReason,
  outcomeSummary,
  pickedCleanupPaths,
  placeWorktreeCleanups,
  pullRequestLabel,
  type ScopedWorktreeCleanup,
  sliceCleanupRows,
  toggleCleanupPath,
  uncommittedFilesLabel,
  worktreeCleanupKey,
} from "@t3tools/client-runtime/j5/crew-worktree-cleanup";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Linking, Platform, Pressable, View } from "react-native";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { m, type MessageResolver } from "../../i18n/messages";
import { relativeTime } from "../../lib/time";
import { useProjects } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { J5Card, J5CardEyebrow } from "../components/J5Card";
import { J5CompactButton } from "../components/J5CompactButton";
import { j5Environment } from "../state";
import {
  decidedWorktreeCleanupSourcesAtom,
  readWorktreeCleanupSources,
  worktreeCleanupSourcesAtom,
} from "./inboxSources";
import { serverLabel } from "../serverLabel";

const UNAVAILABLE = msg(
  "This environment is unavailable, or only an Owner of this server can answer.",
);

/**
 * An Owner's worktree cleanups, as web answers them. One answered on this device stays in place
 * with its result, as does one whose second answer was refused, until the Inbox is left; the
 * other decided ones go to the Answered shelf.
 */
export function useWorktreeCleanupInbox() {
  const open = mergeWorktreeCleanupSources(useAtomValue(worktreeCleanupSourcesAtom));
  const decided = mergeWorktreeCleanupSources(useAtomValue(decidedWorktreeCleanupSourcesAtom));
  // The answer's own item stands in until the decided read arrives; null is a refused answer.
  const [answeredHere, setAnsweredHere] = useState<
    ReadonlyMap<string, ScopedWorktreeCleanup | null>
  >(new Map());
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const answerCleanup = useAtomCommand(j5Environment.answerCrewWorktreeCleanup, {
    reportFailure: false,
  });
  const answer = async (item: ScopedWorktreeCleanup, removePaths: ReadonlyArray<string>) => {
    const key = worktreeCleanupKey(item);
    setPendingKey(key);
    setErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([errorKey]) => errorKey !== key)),
    );
    const result = await answerCleanup({
      environmentId: item.environmentId,
      input: { itemId: item.id, removePaths },
    });
    if (result._tag === "Success") {
      setAnsweredHere((current) => new Map(current).set(key, { ...item, ...result.value.item }));
    } else {
      const failure = answerFailure(
        squashAtomCommandFailure(result),
        serverLabel(item.environmentId),
        m,
      );
      setErrors((current) => ({ ...current, [key]: failure.message }));
      if (failure.alreadyAnswered) setAnsweredHere((current) => new Map(current).set(key, null));
    }
    await readWorktreeCleanupSources(item.environmentId);
    setPendingKey(null);
  };
  return {
    ...placeWorktreeCleanups({ open, decided, answeredHere }),
    pendingKey,
    errors,
    answer,
  };
}

export function WorktreeCleanupsSection(props: {
  readonly items: ReadonlyArray<ScopedWorktreeCleanup>;
  readonly pendingKey: string | null;
  readonly errors: Readonly<Record<string, string>>;
  readonly onAnswer: (item: ScopedWorktreeCleanup, removePaths: ReadonlyArray<string>) => void;
  readonly showEnvironment: boolean;
}) {
  const projects = useProjects();
  if (props.items.length === 0) return null;
  return (
    <View className="gap-3">
      {props.items.map((item) => {
        const key = worktreeCleanupKey(item);
        return (
          <WorktreeCleanup
            key={key}
            item={item}
            projectTitle={
              projects.find(
                (project) =>
                  project.environmentId === item.environmentId && project.id === item.projectId,
              )?.title ?? null
            }
            showEnvironment={props.showEnvironment}
            pending={props.pendingKey === key}
            error={props.errors[key]}
            onAnswer={props.onAnswer}
          />
        );
      })}
    </View>
  );
}

function cleanupMeta(
  item: ScopedWorktreeCleanup,
  projectTitle: string | null,
  showEnvironment: boolean,
  resolve: MessageResolver = m,
) {
  const since = item.status === "open" ? item.filedAt : item.decidedAt;
  const age = since === null ? null : relativeTime(since, undefined, resolve);
  return [
    "J5",
    projectTitle,
    !showEnvironment
      ? item.connected
        ? null
        : resolve(msg("offline", { $context: "adjective, the question's server is offline" }))
      : item.connected
        ? item.environmentLabel
        : resolve(msg("{environment} (offline)", { environment: item.environmentLabel })),
    age === null
      ? null
      : item.status === "open"
        ? resolve(
            msg("open {age}", {
              age,
              $context: "how long ago the ask was opened, such as '5m'",
            }),
          )
        : answeredAgeLabel({ elapsed: age, justNow: false }, resolve),
  ].filter((part): part is string => part !== null && part !== "");
}

function WorktreeCleanup(props: {
  readonly item: ScopedWorktreeCleanup;
  readonly projectTitle: string | null;
  readonly showEnvironment: boolean;
  readonly pending: boolean;
  readonly error: string | undefined;
  readonly onAnswer: (item: ScopedWorktreeCleanup, removePaths: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { item } = props;
  const [expanded, setExpanded] = useState(false);
  const title = shownTitle(item, resolve);
  const attention = cleanupNeedsAttention(item.entries);
  return (
    <J5Card>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={
          item.status === "open"
            ? gt("FYI. {title}", { title, $context: "FYI is the cleanup's urgency" })
            : title
        }
        onPress={() => setExpanded(!expanded)}
        className="gap-1"
      >
        <View className="flex-row items-center gap-2">
          {item.status === "open" ? (
            <J5CardEyebrow
              label={gt("FYI", {
                $context: "urgency of a question, for your information only",
              })}
              className="text-foreground-muted"
            />
          ) : (
            <SymbolView
              name={attention ? "exclamationmark.triangle" : "checkmark.circle.fill"}
              size={14}
              tintColorClassName={attention ? "accent-warning-foreground" : "accent-icon"}
            />
          )}
          <View className="flex-1" />
          <SymbolView
            name={expanded ? "chevron.down" : "chevron.right"}
            size={12}
            tintColorClassName="accent-icon-muted"
          />
        </View>
        <Text className="text-base font-t3-bold">{title}</Text>
        <Text className="text-xs text-foreground-muted" numberOfLines={2}>
          {cleanupMeta(item, props.projectTitle, props.showEnvironment, resolve).join(" · ")}
        </Text>
      </Pressable>
      {expanded ? (
        <View className="mt-3 gap-3 border-t border-border-subtle pt-3">
          {item.status === "open" ? (
            <OpenBody
              item={item}
              pending={props.pending}
              error={props.error}
              onAnswer={props.onAnswer}
            />
          ) : (
            <ResultBody item={item} error={props.error} />
          )}
        </View>
      ) : null}
    </J5Card>
  );
}

/** What was asked while it is open; once decided, what came of it. */
const shownTitle = (item: ScopedWorktreeCleanup, resolve: MessageResolver = m) =>
  item.status === "open"
    ? cleanupTitle(item, resolve)
    : resolve(
        msg('Worktrees from "{crew}": {outcome}', {
          crew: item.crewName,
          outcome: outcomeSummary(item.entries, resolve),
          $context: "crew is the Crew's name; outcome summarises what was removed and kept",
        }),
      );

function OpenBody(props: {
  readonly item: ScopedWorktreeCleanup;
  readonly pending: boolean;
  readonly error: string | undefined;
  readonly onAnswer: (item: ScopedWorktreeCleanup, removePaths: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { item } = props;
  const mayAnswer = useAtomValue(
    j5Environment.answerCrewWorktreeCleanup.permissionAtom(item.environmentId),
  );
  const canAnswer = item.sourceReady && mayAnswer;
  const hold = !canAnswer || props.pending;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  // Which answer is sending, so that one shows the spinner.
  const [sent, setSent] = useState<"keep" | "remove" | null>(null);
  const { shown, hidden } = sliceCleanupRows(orderCleanupRows(item.entries), showAll);
  const buttons = cleanupButtons(selected, item.entries, resolve);
  const removeSelected = () => {
    const paths = pickedCleanupPaths(selected, item.entries);
    const count = paths.length;
    Dialog.confirm({
      title: gt(
        "{count, plural, one {Remove {count} worktree?} other {Remove {count} worktrees?}}",
        {
          count,
        },
      ),
      message: gt(
        "{count, plural, =1 {Removing this worktree discards their uncommitted changes. Their branches are kept.} other {Removing these {count} worktrees discards their uncommitted changes. Their branches are kept.}}",
        { count },
      ),
      confirmText: gt("Remove", { $context: "verb, confirms removing the selected worktrees" }),
      destructive: true,
      onConfirm: () => {
        setSent("remove");
        props.onAnswer(item, paths);
      },
    });
  };
  return (
    <>
      <Text className="text-sm text-foreground-secondary">
        <T>Removing a worktree keeps its branch and discards its uncommitted changes.</T>
      </Text>
      <View className="gap-1">
        {shown.map((entry) => {
          const picked = selected.has(entry.path);
          return (
            <Pressable
              key={entry.path}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: picked, disabled: hold }}
              accessibilityLabel={entry.threadTitle}
              disabled={hold}
              onPress={() => setSelected((current) => toggleCleanupPath(current, entry.path))}
              className="flex-row gap-3 py-1.5 active:opacity-70"
            >
              <SymbolView
                name={picked ? "checkmark.circle.fill" : "circle"}
                size={20}
                tintColorClassName={picked ? PICKED_TINT : "accent-icon-muted"}
              />
              <EntryLines entry={entry} />
            </Pressable>
          );
        })}
      </View>
      {hidden > 0 ? (
        <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setShowAll(true)}>
          <Text className="font-t3-medium text-sm text-foreground-secondary">
            {gt("{count, plural, one {Show {count} more} other {Show {count} more}}", {
              count: hidden,
              $context: "reveals the hidden worktrees in the list",
            })}
          </Text>
        </Pressable>
      ) : null}
      {props.error === undefined ? null : (
        <Text accessibilityLiveRegion="polite" className="text-sm text-danger-foreground">
          {props.error}
        </Text>
      )}
      {canAnswer ? null : (
        <Text className="text-xs text-foreground-muted">{resolve(UNAVAILABLE)}</Text>
      )}
      {/* Web's row: Keep all on the left, Select all and Remove on the right. Too narrow for all
          three, the pair drops to a second line together rather than running past the card. */}
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <J5CompactButton
          label={gt("Keep all", { $context: "verb, keeps every worktree in the cleanup" })}
          disabled={!canAnswer}
          loading={props.pending && sent === "keep"}
          inactive={props.pending}
          onPress={() => {
            setSent("keep");
            props.onAnswer(item, []);
          }}
        />
        <View className="flex-row items-center gap-2">
          <J5CompactButton
            label={gt("Select all", { $context: "verb, selects every worktree in the cleanup" })}
            disabled={!canAnswer || buttons.selectAllDisabled}
            inactive={props.pending}
            onPress={() => setSelected(new Set(item.entries.map((entry) => entry.path)))}
          />
          <J5CompactButton
            label={buttons.removeLabel}
            tone="danger"
            disabled={!canAnswer || buttons.removeDisabled}
            loading={props.pending && sent === "remove"}
            inactive={props.pending}
            onPress={removeSelected}
          />
        </View>
      </View>
    </>
  );
}

// Upstream's checkbox mark: the link colour on iOS, the focus colour on Android.
const PICKED_TINT = Platform.OS === "ios" ? "accent-primary-text" : "accent-focus";

function EntryLines(props: { readonly entry: ScopedWorktreeCleanup["entries"][number] }) {
  const resolve = useMessages();
  const { entry } = props;
  return (
    <View className="min-w-0 flex-1 gap-0.5">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="flex-1 text-sm font-t3-medium">{entry.threadTitle}</Text>
        {entry.pullRequestUrl === null ? null : (
          <Pressable
            accessibilityRole="link"
            hitSlop={6}
            onPress={() =>
              entry.pullRequestUrl !== null &&
              void Linking.openURL(entry.pullRequestUrl).catch(() => undefined)
            }
          >
            <Text className="text-xs text-foreground-secondary underline">
              {pullRequestLabel(entry.pullRequestUrl, resolve)}
            </Text>
          </Pressable>
        )}
      </View>
      <Text selectable className="font-mono text-xs text-foreground-muted">
        {entry.branch ?? entry.path}
      </Text>
      <Text className="text-xs text-foreground-muted">
        {uncommittedFilesLabel(entry.uncommittedFiles, resolve)} ·{" "}
        {commitsAheadLabel(entry.commitsAhead, resolve)}
      </Text>
    </View>
  );
}

const GROUP_ICON: Record<
  ReturnType<typeof groupCleanupOutcomes>[number]["outcome"],
  { readonly name: AppSymbolName; readonly tint: string }
> = {
  removed: { name: "checkmark.circle.fill", tint: "accent-icon" },
  kept: { name: "minus", tint: "accent-icon-muted" },
  skipped: { name: "exclamationmark.triangle", tint: "accent-warning-foreground" },
  failed: { name: "xmark.circle.fill", tint: "accent-danger-foreground" },
};

function ResultBody(props: {
  readonly item: ScopedWorktreeCleanup;
  readonly error: string | undefined;
}) {
  const resolve = useMessages();
  return (
    <>
      {props.error === undefined ? null : (
        <Text accessibilityLiveRegion="polite" className="text-sm text-danger-foreground">
          {props.error}
        </Text>
      )}
      <Text className="text-xs text-foreground-muted">
        {outcomeSummary(props.item.entries, resolve)}
      </Text>
      {groupCleanupOutcomes(props.item.entries, resolve).map((group) => (
        <View key={group.outcome} className="gap-1">
          <View className="flex-row items-center gap-1.5">
            <SymbolView
              name={GROUP_ICON[group.outcome].name}
              size={14}
              tintColorClassName={GROUP_ICON[group.outcome].tint}
            />
            <Text className="text-xs font-t3-bold">{group.label}</Text>
          </View>
          {group.rows.map((entry) => {
            const reason = outcomeReason(entry, resolve);
            return (
              <View key={entry.path} className="gap-0.5 border-t border-border-subtle py-1.5 pl-5">
                <Text className="text-sm">{entry.threadTitle}</Text>
                <Text selectable className="font-mono text-xs text-foreground-muted">
                  {entry.branch ?? entry.path}
                </Text>
                {reason === null ? null : (
                  <Text
                    selectable={entry.outcome === "failed"}
                    className={
                      entry.outcome === "failed"
                        ? "font-mono text-xs text-danger-foreground"
                        : "text-xs text-foreground-muted"
                    }
                  >
                    {reason}
                  </Text>
                )}
              </View>
            );
          })}
        </View>
      ))}
    </>
  );
}

/** A decided cleanup on the Answered shelf: its title, where it came from, and its counts. */
export function DecidedCleanupRow(props: {
  readonly item: ScopedWorktreeCleanup;
  readonly showEnvironment: boolean;
}) {
  const resolve = useMessages();
  const projects = useProjects();
  const projectTitle =
    projects.find(
      (project) =>
        project.environmentId === props.item.environmentId && project.id === props.item.projectId,
    )?.title ?? null;
  return (
    <J5Card className="gap-1">
      <Text className="text-sm font-t3-medium">{shownTitle(props.item, resolve)}</Text>
      <Text className="text-xs text-foreground-muted" numberOfLines={2}>
        {cleanupMeta(props.item, projectTitle, props.showEnvironment, resolve).join(" · ")}
      </Text>
    </J5Card>
  );
}
