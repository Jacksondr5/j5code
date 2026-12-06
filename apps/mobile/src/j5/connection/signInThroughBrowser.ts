import { signInDescription, signInUrl } from "@t3tools/client-runtime/j5/sign-in";
import {
  isJ5AppLinkScheme,
  J5_IDENTITY_DESCRIBE_PATH,
  type J5AppLinkScheme,
} from "@t3tools/contracts/j5";
import { readPairingAppLink, resolveRemotePairingTarget } from "@t3tools/shared/remote";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import { msg } from "gt-react-native";
import type { MessageResolver } from "../../i18n/messages";

const DESCRIBE_TIMEOUT_MS = 5_000;

/** This build's own link scheme (`j5code`, `j5code-dev`, `j5code-preview`); `null` for any other. */
export function appScheme(): J5AppLinkScheme | null {
  const scheme = Constants.expoConfig?.scheme;
  const first = Array.isArray(scheme) ? scheme[0] : scheme;
  return isJ5AppLinkScheme(first) ? first : null;
}

/** What a server says about its J5 Connect; `null` when it doesn't answer. */
export async function describeServer(base: string) {
  try {
    const response = await fetch(new URL(J5_IDENTITY_DESCRIBE_PATH, base), {
      signal: AbortSignal.timeout(DESCRIBE_TIMEOUT_MS),
    });
    return response.ok ? signInDescription(await response.json()) : null;
  } catch {
    return null;
  }
}

export type SignInResult = { readonly pairingUrl: string } | { readonly note: string };

/**
 * Whether a link is a sign-in's return, `<scheme>://pair?pairingUrl=…`, which belongs to the
 * browser session. On Android it also reaches the navigator, which has no `pair` screen and would
 * open Not Found, keeping the one-time credential in its state.
 */
export const isSignInReturn = (url: string) => readPairingAppLink(url) !== null;

const returnsTo = (url: string, returnUrl: string) =>
  url.split(/[?#]/)[0]?.replace(/\/+$/, "") === returnUrl;

/** Whether a returned pairing link pairs the server the sign-in started at, and no other. */
const pairsAt = (pairingUrl: string, base: string) => {
  try {
    return (
      new URL(resolveRemotePairingTarget({ pairingUrl }).httpBaseUrl).origin ===
      new URL(base).origin
    );
  } catch {
    return false;
  }
};

/**
 * Signs in at the server at `base` in the system browser (J5 Connect AC10). Not in a component,
 * because the React Compiler doesn't take `try` in one. Only a return to this build's own
 * `<scheme>://pair` ends the session; the pairing URL it carries is what comes back.
 */
export async function signInThroughBrowser(
  base: string,
  scheme: J5AppLinkScheme,
  resolve: MessageResolver,
): Promise<SignInResult> {
  const typed = new URL(base).host;
  const described = await describeServer(base);
  if (described === null) {
    return {
      note: resolve(
        msg("Couldn't reach {host}. Check the address and try again.", { host: typed }),
      ),
    };
  }
  if (described.issuer === null) {
    return {
      note: resolve(
        msg("{host} hasn't joined a J5 Connect. Add it with a pairing code instead.", {
          host: typed,
        }),
      ),
    };
  }
  if (!described.registered) {
    return {
      note: resolve(
        msg(
          "{server} doesn't offer sign-in at {host}. Add it at its own address, or with a pairing code.",
          { host: typed, server: described.serverLabel },
        ),
      ),
    };
  }
  const returnUrl = `${scheme}://pair`;
  try {
    const result = await WebBrowser.openAuthSessionAsync(signInUrl(base, scheme), returnUrl);
    if (result.type !== "success") {
      // Waiting, declined and ran out are the server's own pages in the browser; closing one
      // while waiting ends the wait here (admin design, section 8).
      return {
        note: resolve(
          msg(
            "You're not signed in yet. If you're waiting for an owner of {server} to let you in, sign in again here once they have.",
            { server: described.serverLabel },
          ),
        ),
      };
    }
    const pairingUrl = returnsTo(result.url, returnUrl) ? readPairingAppLink(result.url) : null;
    return pairingUrl === null || !pairsAt(pairingUrl, base)
      ? {
          note: resolve(
            msg("The sign-in came back without a way to add {server}. Try again.", {
              server: described.serverLabel,
            }),
          ),
        }
      : { pairingUrl };
  } catch {
    return { note: resolve(msg("Could not open the browser to sign in")) };
  }
}
