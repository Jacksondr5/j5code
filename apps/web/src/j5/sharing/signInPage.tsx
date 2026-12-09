import { J5_IDENTITY_DESCRIBE_PATH, type J5AppLinkScheme } from "@t3tools/contracts/j5";
import { signInDescription, signInUrl } from "@t3tools/client-runtime/j5/sign-in";
import { useGT } from "gt-react";
import { LogInIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../../components/ui/standalone-page";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary";
import { DESCRIBE_TIMEOUT_MS } from "./joinPage.logic";

// The pairing page's parts that sign-in and an invitation's pages share.

export interface Description {
  readonly host: string | null;
  readonly registered: boolean;
  readonly serverLabel: string;
}

async function describeSignIn(): Promise<Description | null> {
  try {
    const response = await fetch(resolvePrimaryEnvironmentHttpUrl(J5_IDENTITY_DESCRIBE_PATH), {
      signal: AbortSignal.timeout(DESCRIBE_TIMEOUT_MS),
      credentials: "include",
    });
    return response.ok ? signInDescription(await response.json()) : null;
  } catch {
    return null;
  }
}

/** The server's label and J5 Connect host; `undefined` until the server answers. */
export function useDescription() {
  const [description, setDescription] = useState<Description | null | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server once whether it offers sign-in.
  useEffect(() => {
    let cancelled = false;
    void describeSignIn().then((answer) => {
      if (!cancelled) setDescription(answer);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return description;
}

export function SignInButton({
  host,
  app,
  desktop = false,
  label,
}: {
  readonly host: string;
  readonly app: J5AppLinkScheme | null;
  /** The desktop app started the sign-in this tries again. */
  readonly desktop?: boolean;
  readonly label: "first" | "again" | "ask-again";
}) {
  const gt = useGT();
  return (
    <Button
      size="sm"
      render={<a href={signInUrl(resolvePrimaryEnvironmentHttpUrl("/"), app, desktop)} />}
    >
      <LogInIcon />
      {label === "first"
        ? gt("Sign in with {host}", { host })
        : label === "again"
          ? gt("Sign in again", { $context: "button, starts a sign-in again" })
          : gt("Ask again", { $context: "button, asks the server's owners again" })}
    </Button>
  );
}

export function Page({
  server,
  title,
  children,
  actions,
  note,
}: {
  readonly server: string;
  readonly title: string;
  readonly children: ReactNode;
  readonly actions?: ReactNode;
  /** A quieter aside, below the actions. */
  readonly note?: ReactNode;
}) {
  return (
    <StandalonePage>
      <StandalonePageHeader context={server} title={title} description={children} />
      {actions === undefined ? null : (
        <div className="mt-6 flex flex-wrap items-center gap-2">{actions}</div>
      )}
      {note === undefined ? null : <p className="mt-6 text-xs text-muted-foreground">{note}</p>}
    </StandalonePage>
  );
}

/** The server didn't answer: asking again keeps this address, its ticket and app return included. */
export function CouldNotReach() {
  const gt = useGT();
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={gt("Couldn't reach the server")}
        description={gt("Try again in a moment.")}
      />
      <div className="mt-6">
        <Button size="sm" onClick={() => window.location.reload()}>
          {gt("Try again", { $context: "button, reloads the page" })}
        </Button>
      </div>
    </StandalonePage>
  );
}
