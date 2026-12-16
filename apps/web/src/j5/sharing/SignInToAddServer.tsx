import { useGT } from "gt-react";
import { LogInIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { ensureLocalApi } from "../../localApi";

import { describeServer } from "./describeServer";
import { machinePolicyRefusal } from "./machinePolicy";
import { desktopAppScheme, serverBaseFromHost, signInUrl } from "@t3tools/client-runtime/j5/signIn";

/**
 * In the desktop app's Add environment dialog: sign in at the server typed in, through the system
 * browser. A sign-in that pairs comes back as the app's own pairing link, which the desktop app
 * already opens (`DesktopWebLinkCoordinator`), so no new channel into the app is needed.
 */
export function SignInToAddServer({
  host,
  disabled,
}: {
  readonly host: string;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const scheme = desktopAppScheme(window.location.protocol);
  if (scheme === null) return null;
  const base = serverBaseFromHost(host);
  const open = async () => {
    if (base === null) return;
    await openServerSignIn(base, await describeServer(base), gt);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="xs"
        variant="outline"
        disabled={disabled || base === null}
        onClick={() => void open()}
      >
        <LogInIcon className="size-3" />
        {gt("Sign in instead", { $context: "button, adds a server by signing in" })}
      </Button>
      <span className="text-2xs text-muted-foreground">
        {gt("If the server has joined a J5 Connect, you can sign in from your browser instead.")}
      </span>
    </div>
  );
}

export async function openServerSignIn(
  base: string,
  described: Awaited<ReturnType<typeof describeServer>>,
  gt: ReturnType<typeof useGT>,
) {
  const scheme = desktopAppScheme(window.location.protocol);
  if (scheme !== null) {
    // A managed machine signs in only through the J5 Connect its policy names (AC46, AC47), so
    // nothing opens until the server has named it and the machine has allowed it.
    const typed = new URL(base).host;
    if (described === null) {
      toastManager.add({
        type: "error",
        title: gt("Couldn't reach {host}. Check the address and try again.", { host: typed }),
      });
      return;
    }
    if (described.issuer === null) {
      toastManager.add({
        type: "error",
        title: gt("{host} hasn't joined a J5 Connect. Add it with a pairing code instead.", {
          host: typed,
        }),
      });
      return;
    }
    if (!described.registered) {
      toastManager.add({
        type: "error",
        title: gt(
          "{server} doesn't offer sign-in at {host}. Add it at its own address, or with a pairing code.",
          { host: typed, server: described.serverLabel },
        ),
      });
      return;
    }
    const refusal = await machinePolicyRefusal(
      { issuer: described.issuer, host: described.host ?? described.issuer },
      gt,
    );
    if (refusal !== null) {
      toastManager.add({ type: "error", title: refusal });
      return;
    }
  }
  try {
    await ensureLocalApi().shell.openExternal(signInUrl(base, scheme));
  } catch {
    toastManager.add({ type: "error", title: gt("Could not open the browser to sign in") });
  }
}
