import { invitationResultOf } from "@t3tools/client-runtime/j5/sign-in";
import {
  J5_IDENTITY_INVITATION_SIGN_IN_PATH,
  INVITATION_ADDRESS_REFUSAL,
} from "@t3tools/contracts/j5";
import { msg, useGT } from "gt-react";
import { LogInIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { PairingPendingSurface } from "../../components/auth/PairingRouteSurface";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../../components/ui/standalone-page";
import {
  resolvePrimaryEnvironmentHttpUrl,
  submitServerAuthCredential,
} from "../../environments/primary";
import { m } from "../../i18n/messages";
import { invitationRefusal } from "./joinPage.logic";
import { CouldNotReach, Page, useDescription } from "./signInPage";

const post = (path: string, body: unknown) =>
  fetch(resolvePrimaryEnvironmentHttpUrl(path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
  });

const errorOf = (body: unknown) =>
  typeof body === "object" && body !== null && "error" in body
    ? (body as { readonly error: unknown }).error
    : null;

/**
 * The page an invitation opens, on a server joined to a J5 Connect (J5 Connect AC23): what it
 * opens and at what level, then a sign-in at the J5 Connect it names, which uses it.
 */
export function InvitationSurface({
  token,
  server,
  host,
  line,
}: {
  readonly token: string;
  readonly server: string;
  readonly host: string;
  /** What it opens, at what level, in the page's own words. */
  readonly line: ReactNode;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState<"invitation-used" | "invitation-ended" | null>(null);

  const startFailed = m(
    msg(
      "The sign-in with {host} couldn't start. Try again in a moment. If it keeps happening, let an owner of {server} know.",
      { host, server },
    ),
  );
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await post(J5_IDENTITY_INVITATION_SIGN_IN_PATH, { token });
      const body = (await response.json().catch(() => null)) as unknown;
      const location =
        typeof body === "object" && body !== null && "authorizationUrl" in body
          ? (body as { readonly authorizationUrl: unknown }).authorizationUrl
          : null;
      if (response.ok && typeof location === "string") {
        window.location.assign(location);
        return;
      }
      const refusal = invitationRefusal(response.status, body);
      if (refusal !== null) setEnded(refusal);
      else if (errorOf(body) === INVITATION_ADDRESS_REFUSAL) {
        setError(
          m(
            msg(
              "{server} can be reached at more than one address, and it can't sign people in at this one. There's nothing for you to fix: ask an owner of {server} to send you the invitation from another of its addresses.",
              { server },
            ),
          ),
        );
      } else setError(startFailed);
    } catch {
      setError(startFailed);
    }
    setBusy(false);
  };

  if (ended !== null) return <InvitationEnded kind={ended} email={null} />;
  return (
    <StandalonePage>
      <StandalonePageHeader
        context={server}
        title={gt("Join {server}", { server })}
        description={
          <span className="flex flex-col gap-2">
            <span>{line}</span>
            <span>{gt("Sign in with your account at {host} to join.", { host })}</span>
          </span>
        }
      />
      {error === null ? null : (
        <div className="mt-4">
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        </div>
      )}
      <div className="mt-6">
        <Button size="sm" disabled={busy} onClick={() => void start()}>
          <LogInIcon />
          {gt("Sign in with {host}", { host })}
        </Button>
      </div>
    </StandalonePage>
  );
}

/**
 * An invitation that no longer works, before or after signing in (J5 Connect AC103, AC108,
 * AC109): used, or ended. Neither offers a sign-in.
 */
export function InvitationEnded({
  kind,
  email,
  signedIn = false,
}: {
  readonly kind: "invitation-used" | "invitation-ended";
  readonly email: string | null;
  /** After a sign-in by an account that isn't on the server and isn't the one that used it. */
  readonly signedIn?: boolean;
}) {
  const gt = useGT();
  const description = useDescription();
  if (description === undefined) return <PairingPendingSurface />;
  if (description === null) return <CouldNotReach />;
  const { serverLabel: server, host } = description;
  if (kind === "invitation-ended") {
    return (
      <Page server={server} title={gt("This invitation has ended")}>
        {gt(
          "It may have expired, or an owner may have ended it. Ask an owner of {server} to invite you again.",
          { server },
        )}
      </Page>
    );
  }
  return (
    <Page server={server} title={gt("This invitation has already been used")}>
      {signedIn
        ? email === null
          ? gt(
              "The account you signed in with isn't the one that used this invitation, so you weren't added. If the other account is yours too, open {server} at its own address and sign in with it. If not, ask an owner of {server} for a new invitation.",
              { server },
            )
          : gt(
              "You signed in as {email}, but a different account had already used this invitation, so you weren't added. If that account is yours too, open {server} at its own address and sign in with it. If not, ask an owner of {server} for a new invitation.",
              { email, server },
            )
        : host === null
          ? gt(
              "It was for one person, and it has been used. If that was you, you don't need it again: open {server} at its own address and sign in there. If not, ask an owner of {server} for a new one.",
              { server },
            )
          : gt(
              "It was for one person, and it has been used. If that was you, you don't need it again: open {server} at its own address and sign in with {host}. If not, ask an owner of {server} for a new one.",
              { host, server },
            )}
    </Page>
  );
}

/**
 * Where a sign-in through an invitation comes back when it didn't make a new person (J5 Connect
 * AC103, AC172): used by another account, ended, someone already here, or a failure that left the
 * invitation as it was.
 */
export function InvitationResult() {
  const [result] = useState(() => invitationResultOf(window.location.href));
  const description = useDescription();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the credential and email leave the address bar and history once read.
  useEffect(() => {
    if (window.location.hash !== "") {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);
  if (result === null) return null;
  if (result.outcome === "used" || result.outcome === "ended") {
    return (
      <InvitationEnded
        kind={result.outcome === "used" ? "invitation-used" : "invitation-ended"}
        email={result.email}
        signedIn
      />
    );
  }
  if (result.outcome === "here" && result.credential !== null) {
    return <PairedAsThemselves credential={result.credential} name={result.personName} />;
  }
  if (description === undefined) return <PairingPendingSurface />;
  if (description === null) return <CouldNotReach />;
  if (result.outcome === "unnamed") {
    return <SignInGaveNoName server={description.serverLabel} host={description.host} />;
  }
  return <SignInDidNotFinish server={description.serverLabel} host={description.host} />;
}

/** A sign-in through an invitation by an account that gave no name, email or username (AC81). */
function SignInGaveNoName({
  server,
  host,
}: {
  readonly server: string;
  readonly host: string | null;
}) {
  const gt = useGT();
  return (
    <Page server={server} title={gt("Your account needs a name")}>
      {host === null
        ? gt(
            "Your account didn't give {server} a name for you. Add a name or email to your account, then open your invitation again. It still works.",
            { server },
          )
        : gt(
            "{host} didn't give {server} a name for you. Add a name or email to your account there, then open your invitation again. It still works.",
            { server, host },
          )}
    </Page>
  );
}

/** Exchanges already started: each credential is exchanged once, and a remount waits on it. */
const exchanges = new Map<string, Promise<void>>();

const exchangeOnce = (credential: string) => {
  const started = exchanges.get(credential);
  if (started !== undefined) return started;
  const exchange = submitServerAuthCredential(credential).then(() => {
    // Paired: a reload opens the server rather than this sign-in's result again.
    window.history.replaceState(null, "", "/");
  });
  exchanges.set(credential, exchange);
  return exchange;
};

/**
 * Someone already on the server signed in with an invitation: the device pairs as them, then
 * shows who they are (J5 Connect AC171, AC172).
 */
function PairedAsThemselves({
  credential,
  name,
}: {
  readonly credential: string;
  readonly name: string | null;
}) {
  const [state, setState] = useState<"pairing" | "paired" | "failed">("pairing");
  const description = useDescription();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exchanges the sign-in's credential with the server once, then shows who this device is.
  useEffect(() => {
    let current = true;
    void exchangeOnce(credential).then(
      () => current && setState("paired"),
      () => current && setState("failed"),
    );
    return () => {
      current = false;
    };
  }, [credential]);
  if (state === "pairing" || description === undefined) return <PairingPendingSurface />;
  if (state === "paired") return <AlreadyOnServer name={name} server={null} />;
  if (description === null) return <CouldNotReach />;
  return <SignInDidNotFinish server={description.serverLabel} host={description.host} />;
}

/** A sign-in through an invitation that failed, which left the invitation as it was. */
function SignInDidNotFinish({
  server,
  host,
}: {
  readonly server: string;
  readonly host: string | null;
}) {
  const gt = useGT();
  return (
    <Page server={server} title={gt("Sign-in didn't finish")}>
      {host === null
        ? gt("Your invitation still works. To try again, open your invitation once more.")
        : gt(
            "Something went wrong between {server} and {host}. Your invitation still works. To try again, open your invitation once more.",
            { server, host },
          )}
    </Page>
  );
}

/**
 * An invitation on a device already paired here, a suspended person's included: no sign-in, only
 * who they are, a way in, and that an owner changes their access (J5 Connect AC58, AC172).
 */
export function AlreadyOnServer({
  name,
  server: known,
}: {
  readonly name: string | null;
  /** The server's name, when the invitation's description gave it. */
  readonly server: string | null;
}) {
  const gt = useGT();
  const description = useDescription();
  if (known === null && description === undefined) return <PairingPendingSurface />;
  if (known === null && description === null) return <CouldNotReach />;
  const server = known ?? description?.serverLabel ?? "";
  return (
    <Page
      server={server}
      title={
        name === null
          ? gt("You're already on {server}", { server })
          : gt("You're already on {server} as {name}", { server, name })
      }
      actions={
        <Button size="sm" render={<a href="/" />}>
          {gt("Open {server}", {
            server,
            $context: "button, opens this server in the browser",
          })}
        </Button>
      }
    >
      {gt(
        "This invitation doesn't change what you can reach. If you need more, ask an owner of {server} to change your access.",
        { server },
      )}
    </Page>
  );
}
