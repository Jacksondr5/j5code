import { serverBaseFromHost } from "@t3tools/client-runtime/j5/sign-in";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { appScheme, signInThroughBrowser } from "./signInThroughBrowser";

/**
 * On the Add environment screen: sign in at the server typed into Address, through its J5
 * Connect (J5 Connect AC10). A sign-in that pairs comes back as this build's own pairing link,
 * which the screen connects with as it would a scanned one.
 */
export function SignInToAddServer(props: {
  readonly host: string;
  readonly disabled: boolean;
  readonly onPairingUrl: (pairingUrl: string) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scheme = appScheme();
  if (scheme === null) return null;
  const base = serverBaseFromHost(props.host);

  const signIn = async () => {
    if (base === null) return;
    setNote(null);
    setBusy(true);
    const outcome = await signInThroughBrowser(base, scheme, resolve);
    setBusy(false);
    if ("pairingUrl" in outcome) props.onPairingUrl(outcome.pairingUrl);
    else setNote(outcome.note);
  };

  return (
    <View collapsable={false} className="gap-2">
      <Button
        label={gt("Sign in instead", { $context: "button, adds a server by signing in" })}
        icon="person.crop.circle"
        tone="secondary"
        fullWidth
        loading={busy}
        disabled={props.disabled || base === null}
        accessibilityHint={gt("Opens the server's sign-in in your browser.")}
        onPress={() => void signIn()}
      />
      <Text
        accessibilityLiveRegion="polite"
        className="px-4 text-sm leading-normal text-foreground-muted"
      >
        {note ??
          gt("If the server has joined a J5 Connect, you can sign in from your browser instead.")}
      </Text>
    </View>
  );
}
