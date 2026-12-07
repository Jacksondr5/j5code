import { useAtomValue } from "@effect/atom-react";
import {
  accessRequestSignedInThrough,
  accessRequestTitle,
  allOfServerLabel,
  connectHost,
  declinedToast,
  isPersonNameHere,
  letInToast,
  requestName,
} from "@t3tools/client-runtime/j5/access-requests";
import {
  levelLabel,
  levelsAt,
  NAME_NOT_USABLE,
  refusalWords,
  raisesToWriting,
  removePersonWarning,
  writingWarning,
} from "@t3tools/client-runtime/j5/sharing";
import {
  confirmedDateLabel,
  mergeSuspensionSources,
  notConfirmedSinceLabel,
  removeSuspendedLabel,
  removeSuspendedWarning,
  type ScopedSuspension,
  suspensionBody,
  suspensionTitle,
} from "@t3tools/client-runtime/j5/suspension";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { AccessRequest, PersonLevel, PersonScope } from "@t3tools/contracts/j5";
import * as DateTime from "effect/DateTime";
import { msg, useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { m, type MessageResolver } from "../../i18n/messages";
import { relativeTime } from "../../lib/time";
import { useProjects } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { FormSelectRow, FormTextRow } from "../agents/PersonaFormRows";
import { J5Card, J5CardEyebrow } from "../components/J5Card";
import { J5CompactButton } from "../components/J5CompactButton";
import {
  connectAccess,
  ownedAccessRequestsAtom,
  refreshOwnedIdentities,
  type ScopedAccessRequests,
} from "../sharing/connectAccess";
import { j5Sharing } from "../sharing/guestAccess";
import { appAtomRegistry } from "../../state/atom-registry";
import { readSuspensionSources, suspendedPeopleSourcesAtom } from "./inboxSources";

/** A result an Inbox decision tells the person about, as web's toast does. */
export interface ConnectAccessNotice {
  readonly type: "success" | "error";
  readonly title: string;
}

/** Why the server refused, in words: the app's own for a refusal it knows, or else the server's. */
const refusal = (
  result: Parameters<typeof squashAtomCommandFailure>[0],
  server: string,
  resolve: MessageResolver = m,
) => {
  const error = squashAtomCommandFailure(result);
  const known = refusalWords(error, server, resolve);
  if (known !== null) return known;
  return error instanceof Error && error.message.trim() !== ""
    ? error.message
    : resolve(msg("The server did not say why."));
};

/**
 * The phone's J5 Connect items for an Owner (admin design, "Surfaces → Mobile"): accounts waiting
 * to be let in, and one item for each server with anyone suspended.
 */
export function useConnectAccessInbox() {
  const { waiting, incomplete: waitingIncomplete } = useAtomValue(ownedAccessRequestsAtom);
  const sources = useAtomValue(suspendedPeopleSourcesAtom);
  const suspensions = mergeSuspensionSources(sources);
  return {
    waiting,
    waitingCount: waiting.reduce((sum, entry) => sum + entry.requests.length, 0),
    suspensions,
    // As on web: unknown only while a server is still being read.
    incomplete:
      waitingIncomplete ||
      !sources.isReady ||
      sources.sources.some((source) => source.status === "loading"),
  };
}

/** Inbox AC27, AC29: a waiting account counts once, and a server with anyone suspended once. */
export function useConnectAccessCount() {
  const { waitingCount, suspensions, incomplete } = useConnectAccessInbox();
  return { count: waitingCount + suspensions.length, incomplete };
}

const metaLine = (
  input: { readonly server: string; readonly connected: boolean; readonly age: string | null },
  resolve: MessageResolver,
) =>
  [
    "J5",
    input.connected
      ? input.server
      : resolve(msg("{environment} (offline)", { environment: input.server })),
    input.age,
  ]
    .filter((part): part is string => part !== null && part !== "")
    .join(" · ");

/** The open/closed head every J5 Inbox card shares: its eyebrow, title and labels. */
function CardHead(props: {
  readonly eyebrow: string;
  readonly eyebrowClassName: string;
  readonly title: string;
  readonly meta: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.expanded }}
      // The labels name the server, so two servers' cards read apart before they are opened.
      accessibilityLabel={`${gt("{urgency}. {intent}", {
        urgency: props.eyebrow,
        intent: props.title,
        $context: "urgency is Blocking, Soon or FYI; intent is the ask in a few words",
      })}. ${props.meta}`}
      onPress={props.onToggle}
      className="gap-1"
    >
      <View className="flex-row items-center gap-2">
        <J5CardEyebrow label={props.eyebrow} className={props.eyebrowClassName} />
        <View className="flex-1" />
        <SymbolView
          name={props.expanded ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
      </View>
      <Text className="text-base font-t3-bold">{props.title}</Text>
      <Text className="text-xs text-foreground-muted" numberOfLines={2}>
        {props.meta}
      </Text>
    </Pressable>
  );
}

export function AccessRequestsSection(props: {
  readonly waiting: ReadonlyArray<ScopedAccessRequests>;
  readonly onNotice: (notice: ConnectAccessNotice) => void;
}) {
  if (props.waiting.length === 0) return null;
  return (
    <View className="gap-3">
      {props.waiting.flatMap((entry) =>
        entry.requests.map((request) => (
          <AccessRequestCard
            key={`${entry.environmentId}:${request.accountId}`}
            entry={entry}
            request={request}
            onNotice={props.onNotice}
          />
        )),
      )}
    </View>
  );
}

const SERVER = "server";

/**
 * Someone who signed in with no invitation (admin design, section 3): Level and Where, each opening
 * the app's own picker, then Decline and Let in. Let in always makes a new person.
 */
function AccessRequestCard(props: {
  readonly entry: ScopedAccessRequests;
  readonly request: AccessRequest;
  readonly onNotice: (notice: ConnectAccessNotice) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { entry, request } = props;
  const { environmentId, environmentLabel: server } = entry;
  const [expanded, setExpanded] = useState(false);
  const grant = useAtomCommand(connectAccess.grant, { reportFailure: false });
  const decline = useAtomCommand(connectAccess.decline, { reportFailure: false });
  const canDecide = useAtomValue(connectAccess.grant.permissionAtom(environmentId));
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && project.isScratch !== true,
  );
  const known = requestName(request);
  // The account's name, unless the server won't take it as a name: then a field, filled in.
  const [typedName, setTypedName] = useState<string | null>(() =>
    known !== null && isPersonNameHere(known) ? null : (known ?? ""),
  );
  const [where, setWhere] = useState<string>(SERVER);
  const [level, setLevel] = useState<PersonLevel>("viewer");
  const [sending, setSending] = useState<"let-in" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = (typedName ?? known ?? "").trim();
  const scope: PersonScope =
    where === SERVER ? { kind: "server" } : { kind: "project", projectId: where as ProjectId };
  const account = request.email ?? (name === "" ? null : name);
  const host = entry.issuer === null ? null : connectHost(entry.issuer);
  const warning = raisesToWriting(null, level) ? writingWarning(name, "invite", resolve) : null;
  const whereLabel =
    where === SERVER
      ? allOfServerLabel(server, resolve)
      : (projects.find((project) => project.id === where)?.title ??
        gt("A project", { $context: "a project with no title" }));

  const settle = async <R,>(kind: "let-in" | "decline", run: () => Promise<R>) => {
    setSending(kind);
    setError(null);
    const result = await run();
    refreshOwnedIdentities(environmentId);
    j5Sharing.refreshConnectionAccess(appAtomRegistry, environmentId);
    setSending(null);
    return result;
  };
  const letIn = async () => {
    const result = await settle("let-in", () =>
      grant({ environmentId, input: { accountId: request.accountId, name, scope, level } }),
    );
    if (result._tag === "Success") {
      props.onNotice({ type: "success", title: letInToast(name, resolve) });
      return;
    }
    const code = (squashAtomCommandFailure(result) as { readonly code?: unknown } | null)?.code;
    // A name already someone's here, or one the server won't take, is changed here and sent again.
    if (code === "PersonNameTakenError" || code === "PersonNameError") setTypedName(name);
    setError(refusal(result, server, resolve));
  };
  const turnDown = async () => {
    const result = await settle("decline", () =>
      decline({ environmentId, input: { accountId: request.accountId } }),
    );
    if (result._tag === "Success") {
      props.onNotice({ type: "success", title: declinedToast(account, resolve) });
      return;
    }
    setError(refusal(result, server, resolve));
  };

  const hold = !canDecide || sending !== null;
  return (
    <J5Card>
      <CardHead
        eyebrow={gt("Soon", { $context: "urgency of a question, it needs an answer soon" })}
        eyebrowClassName="text-warning-foreground"
        title={accessRequestTitle({ name: known, server }, resolve)}
        meta={metaLine(
          {
            server,
            connected: entry.connected,
            age: relativeTime(DateTime.formatIso(request.requestedAt), undefined, resolve),
          },
          resolve,
        )}
        expanded={expanded}
        onToggle={() => setExpanded(!expanded)}
      />
      {expanded ? (
        <View className="mt-3 gap-3 border-t border-border-subtle pt-3">
          {host === null ? null : (
            <Text className="text-sm text-foreground-secondary">
              {accessRequestSignedInThrough({ host, email: request.email }, resolve)}
            </Text>
          )}
          <View className="overflow-hidden rounded-xl border border-border-subtle">
            {typedName === null ? null : (
              <FormTextRow
                label={gt("Name", { $context: "the name a person is let in as" })}
                placeholder={gt("Their name", { $context: "placeholder for a person's name" })}
                value={typedName}
                onChangeText={setTypedName}
                autoCapitalize="words"
                autoCorrect={false}
                disabled={hold}
              />
            )}
            <FormSelectRow
              label={gt("Level", { $context: "a person's level" })}
              value={levelLabel(level, resolve)}
              actions={levelsAt(scope).map((entry) => ({
                id: entry,
                title: levelLabel(entry, resolve),
                state: entry === level ? "on" : "off",
              }))}
              onSelect={(id) => setLevel(id as PersonLevel)}
              disabled={hold}
              borderTop={typedName !== null}
            />
            <FormSelectRow
              label={gt("Where", { $context: "where a level is held" })}
              value={whereLabel}
              actions={[
                {
                  id: SERVER,
                  title: allOfServerLabel(server, resolve),
                  state: where === SERVER ? "on" : "off",
                },
                ...projects.map((project) => ({
                  id: String(project.id),
                  title: project.title,
                  state: where === project.id ? ("on" as const) : ("off" as const),
                })),
              ]}
              onSelect={(id) => {
                setWhere(id);
                // Owner is offered only for the whole server.
                if (id !== SERVER && level === "owner") setLevel("collaborator");
              }}
              disabled={hold}
              borderTop
            />
          </View>
          {typedName !== null && name !== "" && !isPersonNameHere(name) ? (
            <Text className="text-sm text-danger-foreground">{resolve(NAME_NOT_USABLE)}</Text>
          ) : null}
          {/* The writing warning comes under the controls, before the button that lets them in. */}
          {warning === null ? null : (
            <View className="gap-1 rounded-xl border border-warning/40 bg-warning/10 p-3">
              <Text className="text-sm font-t3-medium text-warning-foreground">{warning.lead}</Text>
              <Text className="text-sm text-warning-foreground">{warning.rest}</Text>
            </View>
          )}
          {error === null ? null : (
            <Text accessibilityLiveRegion="polite" className="text-sm text-danger-foreground">
              {error}
            </Text>
          )}
          <View className="flex-row items-center justify-end gap-2">
            <J5CompactButton
              label={gt("Decline", { $context: "verb, refuses a request to be let in" })}
              tone="secondary"
              disabled={!canDecide}
              loading={sending === "decline"}
              inactive={sending !== null}
              onPress={() => void turnDown()}
            />
            <J5CompactButton
              label={gt("Let in", { $context: "verb, lets a waiting person in" })}
              tone="primary"
              disabled={!canDecide || !isPersonNameHere(name)}
              loading={sending === "let-in"}
              inactive={sending !== null}
              onPress={() => void letIn()}
            />
          </View>
        </View>
      ) : null}
    </J5Card>
  );
}

export function SuspensionsSection(props: {
  readonly items: ReadonlyArray<ScopedSuspension>;
  readonly onNotice: (notice: ConnectAccessNotice) => void;
}) {
  if (props.items.length === 0) return null;
  return (
    <View className="gap-3">
      {props.items.map((item) => (
        <SuspensionCard key={item.environmentId} item={item} onNotice={props.onNotice} />
      ))}
    </View>
  );
}

// Upstream's checkbox mark: the link colour on iOS, the focus colour on Android.
const PICKED_TINT = Platform.OS === "ios" ? "accent-primary-text" : "accent-focus";

/**
 * One server's suspended people (admin design, section 6): why, then Remove, which is the People
 * page's removal. With several, each is ticked and can be left out.
 */
function SuspensionCard(props: {
  readonly item: ScopedSuspension;
  readonly onNotice: (notice: ConnectAccessNotice) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const { item } = props;
  const dateOf = (at: DateTime.Utc) => confirmedDateLabel(at, locale);
  const [expanded, setExpanded] = useState(false);
  const mayRemove = useAtomValue(connectAccess.removePerson.permissionAtom(item.environmentId));
  const removePerson = useAtomCommand(connectAccess.removePerson, { reportFailure: false });
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState(false);
  // The tick list stays while anyone on it is unticked, so a person left over from a longer list
  // keeps the Owner's choice; a lone person never unticked has no list, and Remove means them.
  const several =
    item.people.length > 1 || item.people.some((person) => unticked.has(person.personId));
  const picked = item.people.filter((person) => !unticked.has(person.personId));
  const canRemove = item.sourceReady && item.connected && mayRemove;

  const removePicked = async (environmentId: EnvironmentId) => {
    setPending(true);
    // One notice for every refusal: the screen shows one at a time.
    const refused: Array<string> = [];
    for (const person of picked) {
      const result = await removePerson({
        environmentId,
        input: { personId: person.personId },
      });
      if (result._tag === "Failure") {
        refused.push(
          gt("Could not remove {name}: {reason}", {
            name: person.personName ?? gt("Someone without a name yet"),
            reason: refusal(result, item.environmentLabel, resolve),
          }),
        );
      }
    }
    if (refused.length > 0) props.onNotice({ type: "error", title: refused.join("\n") });
    await readSuspensionSources(environmentId);
    j5Sharing.refreshConnectionAccess(appAtomRegistry, environmentId);
    setPending(false);
  };
  const remove = () => {
    const [only] = picked;
    const one = picked.length === 1 && only !== undefined;
    const action = one ? gt("Remove person") : gt("Remove people");
    Dialog.confirm({
      title: action,
      message: one
        ? removePersonWarning(only.personName, resolve)
        : removeSuspendedWarning(picked.length, resolve),
      confirmText: action,
      destructive: true,
      onConfirm: () => void removePicked(item.environmentId),
    });
  };

  return (
    <J5Card>
      <CardHead
        eyebrow={gt("FYI", { $context: "urgency of a question, for your information only" })}
        eyebrowClassName="text-foreground-muted"
        title={suspensionTitle(item, resolve)}
        meta={metaLine(
          { server: item.environmentLabel, connected: item.connected, age: null },
          resolve,
        )}
        expanded={expanded}
        onToggle={() => setExpanded(!expanded)}
      />
      {expanded ? (
        <View className="mt-3 gap-3 border-t border-border-subtle pt-3">
          {suspensionBody(item, dateOf, resolve).map((line) => (
            <Text key={line} className="text-sm text-foreground-secondary">
              {line}
            </Text>
          ))}
          {several ? (
            <View className="gap-1">
              {item.people.map((person) => {
                const name = person.personName ?? gt("Someone without a name yet");
                const ticked = !unticked.has(person.personId);
                return (
                  <Pressable
                    key={person.personId}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: ticked, disabled: !canRemove || pending }}
                    accessibilityLabel={name}
                    disabled={!canRemove || pending}
                    onPress={() =>
                      setUnticked((current) => {
                        const next = new Set(current);
                        if (!next.delete(person.personId)) next.add(person.personId);
                        return next;
                      })
                    }
                    className="flex-row gap-3 py-1.5 active:opacity-70"
                  >
                    <SymbolView
                      name={ticked ? "checkmark.circle.fill" : "circle"}
                      size={20}
                      tintColorClassName={ticked ? PICKED_TINT : "accent-icon-muted"}
                    />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-sm font-t3-medium">{name}</Text>
                      <Text className="text-xs text-foreground-muted">
                        {[person.email, notConfirmedSinceLabel(person, dateOf, resolve)]
                          .filter((part) => part !== null)
                          .join(" · ")}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {canRemove ? null : (
            <Text className="text-xs text-foreground-muted">
              {gt("{server} can't be reached, or only its owners can remove people.", {
                server: item.environmentLabel,
              })}
            </Text>
          )}
          <View className="flex-row justify-end">
            <J5CompactButton
              label={removeSuspendedLabel(item, picked.length, resolve)}
              tone="danger"
              disabled={!canRemove || picked.length === 0}
              loading={pending}
              onPress={remove}
            />
          </View>
        </View>
      ) : null}
    </J5Card>
  );
}
