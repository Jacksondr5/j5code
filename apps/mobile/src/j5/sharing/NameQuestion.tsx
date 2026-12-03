import { useAtomValue } from "@effect/atom-react";
import { NAME_NOT_USABLE, nameIsInUse } from "@t3tools/client-runtime/j5/sharing";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { isPersonName } from "@t3tools/contracts/j5";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { useState } from "react";
import { Modal, ScrollView, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { environmentCatalog } from "../../connection/catalog";
import { Button } from "../../components/ui/Button";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { j5Sharing } from "./guestAccess";
import { identityCommands, nameToAskAtom, putOffNameQuestionsAtom } from "./identity";

/**
 * Asks the name question of the first saved server that needs it. Mounted once, at the root, so
 * it covers every screen until it is answered.
 */
export function NameQuestionHost() {
  const asking = useAtomValue(nameToAskAtom);
  if (asking === null) return null;
  return <NameQuestion key={asking.id} environmentId={asking.id} kind={asking.kind} />;
}

/**
 * Web's `NameDialog` (People and access AC6) and `UnplacedDeviceDialog` (AC5) on one screen. An
 * unplaced device may put it off with "Not now" until the app next starts, and anyone may forget
 * the server with "Remove this server"; both touch only this server.
 */
function NameQuestion({
  environmentId,
  kind,
}: {
  readonly environmentId: EnvironmentId;
  readonly kind: "unplaced" | "first-owner";
}) {
  const gt = useGT();
  const messages = useMessages();
  const presentation = useAtomValue(environmentPresentations.presentationsAtom).get(environmentId);
  const serverName = presentation?.entry.target.label ?? null;
  const setFirstOwnerName = useAtomCommand(identityCommands.setFirstOwnerName, {
    reportFailure: false,
  });
  const removeServer = useAtomCommand(environmentCatalog.remove, "environment remove");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const typed = name.trim();
    if (!isPersonName(typed)) {
      setError(messages(NAME_NOT_USABLE));
      return;
    }
    setBusy(true);
    setError(null);
    const result = await setFirstOwnerName({ environmentId, input: { name: typed } });
    if (result._tag === "Failure") {
      setBusy(false);
      const cause = squashAtomCommandFailure(result);
      setError(
        nameIsInUse(cause)
          ? serverName === null
            ? gt("Someone on this server already has that name.")
            : gt("Someone on {serverName} already has that name.", { serverName })
          : cause instanceof Error && cause.message.trim() !== ""
            ? cause.message
            : gt("The server did not say why."),
      );
      return;
    }
    // The first owner's access is read again, which closes this.
    j5Sharing.refreshConnectionAccess(appAtomRegistry, environmentId);
  };

  const putOff = () =>
    appAtomRegistry.update(putOffNameQuestionsAtom, (ids) => new Set([...ids, environmentId]));

  const confirmRemove = () =>
    Dialog.alert(
      gt("Remove from this device?"),
      serverName === null
        ? gt(
            "Forget this server and its cached threads on this device. Your other servers stay as they are.",
          )
        : gt(
            "Forget {serverName} and its cached threads on this device. Your other servers stay as they are.",
            { serverName },
          ),
      [
        { text: gt("Cancel"), style: "cancel" },
        {
          text: gt("Remove", { $context: "verb, button that removes the server from this device" }),
          style: "destructive",
          onPress: () => void removeServer(environmentId),
        },
      ],
    );

  return (
    // Full screen, so it can't be swiped away; "Not now" and "Remove this server" are the ways out.
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={() => {}}>
      {/* A Modal is its own native hierarchy, so it measures its own safe area. SafeAreaView takes
          no className, so the theme surface and flex go on a View. */}
      <SafeAreaProvider style={{ flex: 1 }}>
        <View className="flex-1 bg-screen">
          <SafeAreaView style={{ flex: 1 }}>
            {/* Clips the keyboard's scroll below the status bar. */}
            <View className="flex-1 overflow-hidden">
              <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  contentContainerClassName="gap-5 p-5"
                >
                  {kind === "first-owner" ? (
                    <>
                      <View className="gap-0.5">
                        <Text
                          accessibilityRole="header"
                          textRole="title"
                          className="font-t3-bold text-foreground"
                        >
                          <T>What should we call you?</T>
                        </Text>
                        <Text textRole="body" className="text-foreground-muted">
                          {serverName === null ? (
                            <T>on this server</T>
                          ) : (
                            <T>
                              on <Var>{serverName}</Var>
                            </T>
                          )}
                        </Text>
                      </View>
                      <TextInput
                        accessibilityLabel={gt("Your name")}
                        placeholder={gt("Your name")}
                        autoFocus
                        autoCapitalize="words"
                        autoCorrect={false}
                        maxLength={80}
                        value={name}
                        editable={!busy}
                        returnKeyType="done"
                        onSubmitEditing={() => void save()}
                        onChangeText={(value) => {
                          setName(value);
                          setError(null);
                        }}
                      />
                      {error === null ? null : (
                        <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
                          {error}
                        </Text>
                      )}
                      <Button
                        label={busy ? gt("Saving…") : gt("Continue")}
                        tone="primary"
                        fullWidth
                        loading={busy}
                        disabled={name.trim() === ""}
                        onPress={() => void save()}
                      />
                    </>
                  ) : (
                    <>
                      <View className="gap-3">
                        <Text
                          accessibilityRole="header"
                          textRole="title"
                          className="font-t3-bold text-foreground"
                        >
                          <T>Pair this device again</T>
                        </Text>
                        <Text textRole="body" className="text-foreground-muted">
                          {serverName === null ? (
                            <T>
                              This server doesn't know whose device this is, so it shows nothing
                              here. Open a new pairing link on it, made on the server's own machine
                              or in an Owner's Connections settings.
                            </T>
                          ) : (
                            <T>
                              <Var>{serverName}</Var> doesn't know whose device this is, so it shows
                              nothing here. Open a new pairing link on it, made on the server's own
                              machine or in an Owner's Connections settings.
                            </T>
                          )}
                        </Text>
                      </View>
                      {/* A device the server cannot place reaches nothing there, so it may put this
                          off; the first owner already holds the server, so only naming or removing
                          it ends their question (AC6). */}
                      <Button
                        label={gt("Not now")}
                        tone="secondary"
                        fullWidth
                        accessibilityHint={
                          serverName === null
                            ? gt(
                                "Shows this again the next time the app starts. Until then, this server shows nothing.",
                              )
                            : gt(
                                "Shows this again the next time the app starts. Until then, {serverName} shows nothing.",
                                { serverName },
                              )
                        }
                        onPress={putOff}
                      />
                    </>
                  )}
                  <Button
                    label={gt("Remove this server")}
                    tone="text"
                    fullWidth
                    disabled={busy}
                    onPress={confirmRemove}
                  />
                </ScrollView>
              </KeyboardAvoidingView>
            </View>
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}
