import { serverBaseFromHost } from "@t3tools/client-runtime/j5/sign-in";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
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

  // Laid out like upstream's T3 Connect section, in a rounded group like the address card.
  return (
    <View collapsable={false} className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">
        {gt("Or sign in through J5 Connect")}
      </Text>
      <ListSection>
        <ListRow
          label={gt("Sign in to {product}", { product: "J5 Connect" })}
          description={
            busy
              ? gt("Signing in…")
              : gt("If this server has joined one, sign in from your browser.")
          }
          disabled={props.disabled || base === null || busy}
          onPress={() => void signIn()}
        />
      </ListSection>
      {note === null ? null : (
        <Text
          accessibilityLiveRegion="polite"
          className="px-4 text-sm leading-normal text-foreground-muted"
        >
          {note}
        </Text>
      )}
    </View>
  );
}
