import { useAtomValue } from "@effect/atom-react";
import { executeJ5Request } from "@t3tools/client-runtime/j5/http";
import { confirmedDateLabel, suspendedNotice } from "@t3tools/client-runtime/j5/suspension";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  J5_IDENTITY_SUSPENSION_PATH,
  type SuspensionAnswer,
  SuspensionAnswerJson,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { HttpClientRequest, HttpClientResponse } from "effect/http";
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
import { environmentSession } from "../../state/session";
import { pairEnvironment } from "../../state/use-remote-environment-registry";
import { appScheme, signInThroughBrowser } from "../connection/signInThroughBrowser";

type Suspended = NonNullable<SuspensionAnswer["suspended"]>;

const REQUEST_TIMEOUT_MS = 10_000;
const readAnswer = HttpClientResponse.schemaBodyJson(SuspensionAnswerJson);

/**
 * Whether the server refuses this device because its person is suspended (J5 Connect AC31), asked
 * with the device's own credential. Any failure to ask is no answer.
 */
const suspensionOf = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime.atom(
    Effect.gen(function* () {
      const prepared = Option.getOrNull(
        appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      if (prepared === null) return null;
      const response = yield* executeJ5Request(
        prepared,
        HttpClientRequest.get(J5_IDENTITY_SUSPENSION_PATH),
        REQUEST_TIMEOUT_MS,
      );
      const answer: SuspensionAnswer = yield* readAnswer(response);
      return answer.suspended;
    }).pipe(Effect.orElseSucceed((): Suspended | null => null)),
  ),
);

/** The servers put off with "Not now", until the app next starts. */
const putOffAtom = Atom.make(new Set<EnvironmentId>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-j5:suspension-put-off"),
);

/**
 * The first saved server that refuses this device's credential and says it is because the
 * person is suspended. Only a refused connection is asked, so a working one costs nothing.
 */
const suspendedServerAtom = Atom.make((get) => {
  const putOff = get(putOffAtom);
  for (const environmentId of get(environmentCatalog.catalogValueAtom).entries.keys()) {
    if (putOff.has(environmentId)) continue;
    const state = AsyncResult.getOrElse(
      get(environmentCatalog.stateAtom(environmentId)),
      () => null,
    );
    if (state?.lastFailure?.reason !== "authentication") continue;
    const suspended = AsyncResult.getOrElse(get(suspensionOf(environmentId)), () => null);
    if (suspended !== null) return { environmentId, suspended };
  }
  return null;
}).pipe(Atom.withLabel("mobile-j5:suspended-server"));

/** Mounted once, at the root, beside the name question. */
export function SuspendedNoticeHost() {
  const shown = useAtomValue(suspendedServerAtom);
  if (shown === null) return null;
  return (
    <SuspendedNoticeSheet
      key={shown.environmentId}
      environmentId={shown.environmentId}
      suspended={shown.suspended}
    />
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
  const base = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  )?.httpBaseUrl;

  const notNow = () =>
    appAtomRegistry.update(putOffAtom, (ids) => new Set([...ids, environmentId]));
  const signInAgain = async () => {
    if (scheme === null || base === undefined) return;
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
    if (paired.ok) {
      appAtomRegistry.refresh(suspensionOf(environmentId));
    } else {
      setNote(paired.error);
    }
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
              {scheme === null || base === undefined ? null : (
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
