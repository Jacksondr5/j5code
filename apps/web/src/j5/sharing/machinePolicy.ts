import type { useGT } from "gt-react";

/**
 * In the desktop app, why this machine's managed policy refuses a sign-in through the J5 Connect
 * at `issuer` (J5 Connect AC161, AC163, S35), or `null` when it allows it. Join, Add sign-in and
 * Add environment all say it in these words. A check that fails allows nothing.
 */
export async function machinePolicyRefusal(
  connect: { readonly issuer: string; readonly host: string },
  gt: ReturnType<typeof useGT>,
): Promise<string | null> {
  const verdict =
    (await window.desktopBridge
      ?.j5ConnectAllowed(connect.issuer)
      .catch(() => "disabled" as const)) ?? "disabled";
  if (verdict === "allowed") return null;
  return verdict === "locked"
    ? gt("Your organization doesn't allow signing in through {host}.", { host: connect.host })
    : gt("Your organization turned off signing in through a J5 Connect.");
}
