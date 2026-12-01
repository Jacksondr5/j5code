import { useAtomValue } from "@effect/atom-react";
import { AVAILABLE_CONNECTION_STATE } from "@t3tools/client-runtime/connection";
import { readSavedSuspension } from "@t3tools/client-runtime/j5/session-renewal";
import { confirmedDateLabel, suspendedNotice } from "@t3tools/client-runtime/j5/suspension";
import type { EnvironmentId } from "@t3tools/contracts";
import type { SuspensionAnswer } from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { Modal, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { pairEnvironment } from "../../state/use-remote-environment-registry";
import { appScheme, signInThroughBrowser } from "../connection/signInThroughBrowser";

type Suspended = NonNullable<SuspensionAnswer["suspended"]> & { readonly httpBaseUrl: string };

/**
 * Whether a saved server refuses this device because its person is suspended (J5 Connect AC31),
 * asked once for each failed attempt, keyed `<environmentId>#<generation>:<attempt>`. A server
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
        // TEMP(1277 live diagnosis): remove before the PR.
        Effect.tap((answer) =>
          Effect.sync(() =>
            // @effect-diagnostics-next-line globalConsoleInEffect:off - TEMP live diagnosis
            console.warn("[TEMP 1277] suspension answer", key, answer),
          ),
        ),
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            // @effect-diagnostics-next-line globalConsoleInEffect:off - TEMP live diagnosis
            console.warn("[TEMP 1277] suspension attempt failed", key, String(cause)),
          ),
        ),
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
        Effect.orElseSucceed((): Suspended | null => null),
      );
    }),
  ),
);

const NOT_ASKED = Atom.make(AsyncResult.success<Suspended | null>(null)).pipe(
  Atom.withLabel("mobile-j5:suspension-not-asked"),
);

/** The servers put off with "Not now", until the app next starts. */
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
  const putOff = useAtomValue(putOffAtom);
  return [...catalog.entries.entries()]
    .filter(([environmentId, entry]) => entry.enabled && !putOff.has(environmentId))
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
  const failing = state.phase !== "connected" && state.lastFailure !== null;
  const key = failing ? `${environmentId}#${state.generation}:${state.attempt}` : null;
  // TEMP(1277 live diagnosis): remove before the PR.
  console.warn(
    "[TEMP 1277] suspension watch",
    environmentId,
    state.phase,
    state.lastFailure?.reason ?? null,
    key,
  );
  const suspended = AsyncResult.getOrElse(
    useAtomValue(key === null ? NOT_ASKED : suspensionCheck(key)),
    () => null,
  );
  if (suspended === null) return null;
  return <SuspendedNoticeSheet environmentId={environmentId} suspended={suspended} />;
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
              <Text className="text-base text-foreground-secondary">{notice.next}</Text>
              {note === null ? null : (
                <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
                  {note}
                </Text>
              )}
              {scheme === null ? null : (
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
                  "Shows this again the next time the app opens. Until then, {server} stays unreachable.",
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
