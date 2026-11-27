import { serverBaseFromHost, signInUrl } from "@t3tools/client-runtime/j5/sign-in";
import { readPairingAppLink } from "@t3tools/shared/remote";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";

/** This build's own link scheme (`j5code`, `j5code-dev`, `j5code-preview`). */
function appScheme(): string | null {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? null;
}

/** Signs in at `base` in the system browser; the pairing URL it came back with, or why not. */
async function signInThroughBrowser(
  base: string,
  scheme: string,
): Promise<{ readonly pairingUrl: string } | { readonly note: string }> {
  try {
    const result = await WebBrowser.openAuthSessionAsync(
      signInUrl(base, scheme),
      `${scheme}://pair`,
    );
    if (result.type !== "success") {
      return {
        note: "If you were asked to wait for an Owner, sign in again once one of them has let you in.",
      };
    }
    const pairingUrl = readPairingAppLink(result.url);
    return pairingUrl === null
      ? { note: "The sign-in came back without a way to add this server. Try again." }
      : { pairingUrl };
  } catch {
    return { note: "Could not open the browser to sign in." };
  }
}

/**
 * On the Add environment screen: sign in at the server typed into Address, in the system browser.
 * A sign-in that pairs comes back to this app as its own `<scheme>://pair?pairingUrl=…` link,
 * which this screen hands to the same connect step a scanned pairing link takes. A sign-in still
 * waiting for an Owner ends in the browser, which says so.
 */
export function SignInToAddServer({
  host,
  disabled,
  onPairingUrl,
}: {
  readonly host: string;
  readonly disabled: boolean;
  readonly onPairingUrl: (pairingUrl: string) => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scheme = appScheme();
  const base = serverBaseFromHost(host);
  if (scheme === null) return null;

  const signIn = async () => {
    if (base === null) return;
    setNote(null);
    setBusy(true);
    const outcome = await signInThroughBrowser(base, scheme);
    setBusy(false);
    if ("pairingUrl" in outcome) onPairingUrl(outcome.pairingUrl);
    else setNote(outcome.note);
  };

  return (
    <View collapsable={false} className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">Or sign in</Text>
      <Button
        label="Sign in with J5 Connect"
        icon="person.crop.circle"
        tone="secondary"
        fullWidth
        loading={busy}
        disabled={disabled || base === null}
        accessibilityHint="Opens the server's sign-in in your browser."
        onPress={() => void signIn()}
      />
      <Text className="px-4 text-sm leading-normal text-foreground-muted">
        {note ??
          "If the server at Address trusts a J5 Connect, sign in there instead of entering a code."}
      </Text>
    </View>
  );
}
