import { useAtomValue } from "@effect/atom-react";
import { AVAILABLE_CONNECTION_STATE } from "@t3tools/client-runtime/connection";
import { readSavedSuspension } from "@t3tools/client-runtime/j5/session-renewal";
import {
  confirmedDateLabel,
  leftNotice,
  suspendedNotice,
} from "@t3tools/client-runtime/j5/suspension";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { Modal, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { pairEnvironment } from "../../state/use-remote-environment-registry";
import {
  appScheme,
  describeServer,
  signInThroughBrowser,
} from "../connection/signInThroughBrowser";

type Refusal = NonNullable<Effect.Success<ReturnType<typeof readSavedSuspension>>>;
type Suspended = Extract<Refusal, { readonly kind: "suspended" }> & {
  readonly registered: boolean;
};
type Left = Extract<Refusal, { readonly kind: "left" }>;
type Noticed = Suspended | Left;

/**
 * Whether a saved server refuses this device because its person is suspended (J5 Connect AC31),
 * asked once for each failed attempt, keyed `<environmentId>#<failure id>`. A server
 * that doesn't answer is asked again each minute: a refused ticket leaves the connection waiting
 * with no new attempt.
 */
const suspensionCheck = Atom.family((key: string) =>
  connectionAtomRuntime.atom(
    Effect.suspend(() => {
      const environmentId = key.slice(0, key.indexOf("#")) as EnvironmentId;
      const entry = appAtomRegistry
        .get(environmentCatalog.catalogValueAtom)
        .entries.get(environmentId);
      if (entry === undefined || !entry.enabled) return Effect.succeed(null);
      return readSavedSuspension(entry).pipe(
        Effect.retry({
          schedule: Schedule.spaced("1 minute"),
          while: (error) => error._tag === "SuspensionUnanswered",
        }),
        Effect.tapCause((cause) =>
          Effect.logWarning("J5 could not ask whether this person is suspended", {
            environmentId,
            cause,
          }),
        ),
        Effect.orElseSucceed((): Refusal | null => null),
        // Whether sign-in works at the saved address (AC78), asked before the notice offers it.
        Effect.filterOrElse(
          (refusal): refusal is Left | null => refusal?.kind !== "suspended",
          (suspended): Effect.Effect<Noticed> =>
            Effect.promise(() => describeServer(suspended.httpBaseUrl)).pipe(
              Effect.map((described) => ({
                ...suspended,
                registered: described?.registered ?? true,
              })),
            ),
        ),
      );
    }),
  ),
);

/**
 * One id per failed attempt. The supervisor carries one failure object through the next attempt's
 * progress, whose generation and attempt numbers move, so the object itself names the attempt.
 */
const failureIds = new WeakMap<object, number>();
let nextFailureId = 0;
const failureId = (failure: object) => {
  let id = failureIds.get(failure);
  if (id === undefined) {
    id = nextFailureId++;
    failureIds.set(failure, id);
  }
  return id;
};

const NOT_ASKED = Atom.make(AsyncResult.success<Noticed | null>(null)).pipe(
  Atom.withLabel("mobile-j5:suspension-not-asked"),
);

/** The servers put off with "Not now" or OK, until they next connect or the app next starts. */
const putOffAtom = Atom.make(new Set<EnvironmentId>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-j5:suspension-put-off"),
);

/**
 * Mounted once, at the root, beside the name question: one watch for each enabled saved server
 * not put off, which follows its connection as the Environments row does.
 */
export function SuspendedNoticeHost() {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  return [...catalog.entries.entries()]
    .filter(([, entry]) => entry.enabled)
    .map(([environmentId]) => (
      <SuspensionWatch key={environmentId} environmentId={environmentId} />
    ));
}

/**
 * While a server's connection is failing, of any kind (a refused socket reads as transport, a
 * refused ticket as authentication), asks once per failed attempt whether the person is
 * suspended, and shows the notice if so.
 */
function SuspensionWatch(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const state = AsyncResult.getOrElse(
    useAtomValue(environmentCatalog.stateAtom(environmentId)),
    () => AVAILABLE_CONNECTION_STATE,
  );
  const connected = state.phase === "connected";
  const putOff = useAtomValue(putOffAtom).has(environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a server put off asks again once it has connected, so the next refusal, such as a later leave, is shown.
  useEffect(() => {
    if (!connected || !putOff) return;
    appAtomRegistry.update(putOffAtom, (ids) => {
      const next = new Set(ids);
      next.delete(environmentId);
      return next;
    });
  }, [connected, putOff, environmentId]);
  const failure = connected || putOff ? null : state.lastFailure;
  const key = failure === null ? null : `${environmentId}#${failureId(failure)}`;
  const result = useAtomValue(key === null ? NOT_ASKED : suspensionCheck(key));
  // A new failure's check keeps the notice up until it answers: on iOS, "Sign in again" makes the
  // app inactive, a new attempt fails, and remounting the sheet over the sign-in sheet blanks it.
  const [shown, setShown] = useState<Noticed | null>(null);
  const next = key === null ? null : AsyncResult.isSuccess(result) ? result.value : shown;
  if (next !== shown) setShown(next);
  if (next === null) return null;
  return next.kind === "left" ? (
    <LeftNoticeSheet environmentId={environmentId} left={next} />
  ) : (
    <SuspendedNoticeSheet environmentId={environmentId} suspended={next} />
  );
}

/** What a suspended person's device shows in place of the server, the notice web shows. */
function SuspendedNoticeSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly suspended: Suspended;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const { environmentId, suspended } = props;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const notice = suspendedNotice(
    {
      server: suspended.server,
      host: suspended.host,
      account: suspended.email,
      since:
        suspended.lastConfirmedAt === null
          ? null
          : confirmedDateLabel(suspended.lastConfirmedAt, locale),
    },
    resolve,
  );
  const scheme = appScheme();
  // The saved address that answered as this server; sign-in starts and must return there.
  const base = suspended.httpBaseUrl;

  const notNow = () =>
    appAtomRegistry.update(putOffAtom, (ids) => new Set([...ids, environmentId]));
  const signInAgain = async () => {
    if (scheme === null) return;
    setBusy(true);
    setNote(null);
    const outcome = await signInThroughBrowser(base, scheme, resolve);
    if ("note" in outcome) {
      setNote(outcome.note);
      setBusy(false);
      return;
    }
    const paired = await pairEnvironment(outcome.pairingUrl, environmentId);
    setBusy(false);
    // Paired again, the connection reconnects and the notice goes with its failure.
    if (!paired.ok) setNote(paired.error);
  };

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={notNow}>
      <SafeAreaProvider style={{ flex: 1 }}>
        <View className="flex-1 bg-screen">
          <SafeAreaView style={{ flex: 1 }}>
            <ScrollView contentContainerClassName="gap-4 px-6 py-8">
              <Text className="text-2xl font-t3-bold text-foreground">{notice.title}</Text>
              <Text className="text-base text-foreground-secondary">{notice.why}</Text>
              <Text className="text-base text-foreground-secondary">
                {suspended.registered
                  ? notice.next
                  : gt("To sign in again, open {server} at its own address.", {
                      server: suspended.server,
                    })}
              </Text>
              {note === null ? null : (
                <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
                  {note}
                </Text>
              )}
              {scheme === null || !suspended.registered ? null : (
                <Button
                  label={notice.signInAgain}
                  tone="primary"
                  fullWidth
                  loading={busy}
                  onPress={() => void signInAgain()}
                />
              )}
              <Button
                label={gt("Not now")}
                tone="secondary"
                fullWidth
                disabled={busy}
                accessibilityHint={gt(
                  "Hides this until the app next opens. {server} reconnects by itself if the account is confirmed again.",
                  { server: suspended.server },
                )}
                onPress={notNow}
              />
            </ScrollView>
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}

/** What a device that leaving a J5 Connect signed out shows, the notice web shows (AC72). */
function LeftNoticeSheet(props: { readonly environmentId: EnvironmentId; readonly left: Left }) {
  const gt = useGT();
  const notice = leftNotice(props.left, useMessages());
  const dismiss = () =>
    appAtomRegistry.update(putOffAtom, (ids) => new Set([...ids, props.environmentId]));
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={dismiss}>
      <SafeAreaProvider style={{ flex: 1 }}>
        <View className="flex-1 bg-screen">
          <SafeAreaView style={{ flex: 1 }}>
            <ScrollView contentContainerClassName="gap-4 px-6 py-8">
              <Text className="text-2xl font-t3-bold text-foreground">{notice.title}</Text>
              <Text className="text-base text-foreground-secondary">{notice.why}</Text>
              <Text className="text-base text-foreground-secondary">{notice.next}</Text>
              <Button
                label={gt("OK", { $context: "dismisses the notice that a server left J5 Connect" })}
                tone="secondary"
                fullWidth
                onPress={dismiss}
              />
            </ScrollView>
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}
