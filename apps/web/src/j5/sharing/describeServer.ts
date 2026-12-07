import { signInDescription } from "@t3tools/client-runtime/j5/sign-in";
import { J5_IDENTITY_DESCRIBE_PATH } from "@t3tools/contracts/j5";
import { useEffect, useState } from "react";

import { DESCRIBE_TIMEOUT_MS } from "./joinPage.logic";

/** What the server at `base` says about its J5 Connect; `null` when it doesn't answer. */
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

/**
 * Whether the server registered `address`, the only kind a sign-in works at (J5 Connect AC10).
 * `null` until it answers, and when it doesn't, so the server's own refusal decides.
 */
export function useRegisteredAt(address: string | null): boolean | null {
  const [answer, setAnswer] = useState<{
    readonly address: string;
    readonly registered: boolean | null;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server once per address whether it registered it.
  useEffect(() => {
    if (address === null) return;
    let cancelled = false;
    void describeServer(address).then((described) => {
      if (!cancelled) setAnswer({ address, registered: described?.registered ?? null });
    });
    return () => {
      cancelled = true;
    };
  }, [address]);
  return answer?.address === address ? answer.registered : null;
}
