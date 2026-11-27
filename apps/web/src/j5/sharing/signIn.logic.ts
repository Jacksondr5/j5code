import type { SignInOutcome } from "@t3tools/contracts/j5";

/**
 * The desktop app's own link scheme, read from the address its window is served from
 * (`j5code://app/`, `j5code-dev://app/`); `null` outside the desktop app.
 */
export function desktopAppScheme(protocol: string): string | null {
  return /^j5code(?:-[a-z]+)?:$/.test(protocol) ? protocol.slice(0, -1) : null;
}

export const SIGN_IN_OUTCOME_WORDS: Record<
  SignInOutcome,
  { readonly title: string; readonly description: string }
> = {
  waiting: {
    title: "Waiting for an Owner",
    description:
      "You're signed in, but this server doesn't know you yet. Its Owners have been asked to let you in. Sign in again once one of them has.",
  },
  "not-let-in": {
    title: "Not let in",
    description:
      "This account isn't let in to this server. Ask one of its Owners, or open a link they send you.",
  },
  failed: {
    title: "Sign-in didn't finish",
    description: "Something went wrong between this server and J5 Connect. Try again.",
  },
};
