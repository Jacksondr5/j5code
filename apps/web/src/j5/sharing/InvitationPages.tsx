import { invitationResultOf } from "@t3tools/client-runtime/j5/sign-in";
import {
  J5_IDENTITY_INVITATION_NAME_PATH,
  J5_IDENTITY_INVITATION_SIGN_IN_PATH,
  INVITATION_ADDRESS_REFUSAL,
  INVITATION_ENDED_REFUSAL,
  INVITATION_SIGN_IN_EXPIRED_REFUSAL,
  INVITATION_USED_REFUSAL,
  isPersonName,
} from "@t3tools/contracts/j5";
import { msg, T, useGT } from "gt-react";
import { ArrowRightIcon, LogInIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { PairingPendingSurface } from "../../components/auth/PairingRouteSurface";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { StandalonePage, StandalonePageHeader } from "../../components/ui/standalone-page";
import {
  resolvePrimaryEnvironmentHttpUrl,
  submitServerAuthCredential,
} from "../../environments/primary";
import { m } from "../../i18n/messages";
import { invitationRefusal } from "./joinPage.logic";
import { NAME_NOT_USABLE } from "./shareLink.logic";
import { CouldNotReach, Page, SignInButton, useDescription } from "./signInPage";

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
 * An invitation that no longer works, before or after signing in (J5 Connect AC21, AC23): used by
 * another account, which may be theirs, or ended.
 */
export function InvitationEnded({
  kind,
  email,
  signedIn = false,
}: {
  readonly kind: "invitation-used" | "invitation-ended";
  readonly email: string | null;
  /** After a sign-in: the account they used is not the one that used it. */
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
  const signIn = host === null ? undefined : <SignInButton host={host} app={null} label="first" />;
  return (
    <Page
      server={server}
      title={gt("This invitation has already been used")}
      {...(signIn === undefined ? {} : { actions: signIn })}
    >
      {signedIn
        ? email === null
          ? gt(
              "You signed in with a different account from the one that used this invitation. If the other account is yours too, sign in with it instead. If not, ask an owner of {server} for a new invitation.",
              { server },
            )
          : gt(
              "You're signed in as {email}, but a different account has already used this invitation. If that account is yours too, sign in with it instead. If not, ask an owner of {server} for a new invitation.",
              { email, server },
            )
        : host === null
          ? gt(
              "It was for one person, and it has been used. If that was you, sign in to {server} without it. If not, ask an owner of {server} for a new one.",
              { server },
            )
          : gt(
              "It was for one person, and it has been used. If that was you, you don't need it again: sign in with {host} to open {server}. If not, ask an owner of {server} for a new one.",
              { host, server },
            )}
    </Page>
  );
}

/**
 * Where a sign-in through an invitation comes back when it didn't pair (J5 Connect AC21, AC22):
 * used by another account, ended, refused because the account is already someone's here, a name
 * to choose, or a failure that left the invitation as it was.
 */
export function InvitationResult({ onAuthenticated }: { readonly onAuthenticated: () => void }) {
  const gt = useGT();
  const [result] = useState(() => invitationResultOf(window.location.href));
  const description = useDescription();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the naming ticket leaves the address bar and history once read; a reload then starts the sign-in again.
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
  if (description === undefined) return <PairingPendingSurface />;
  if (description === null) return <CouldNotReach />;
  const { serverLabel: server, host } = description;
  if (result.outcome === "name" && result.ticket !== null) {
    return (
      <ChooseName
        ticket={result.ticket}
        taken={result.personName}
        server={server}
        host={host}
        onAuthenticated={onAuthenticated}
      />
    );
  }
  if (result.outcome === "taken") {
    const name = result.personName;
    return (
      <Page
        server={server}
        title={gt("You're already on {server}", { server })}
        {...(host === null
          ? {}
          : { actions: <SignInButton host={host} app={null} label="first" /> })}
      >
        <span className="flex flex-col gap-2">
          <span>
            {name === null
              ? gt("This account is already your sign-in on {server}.", { server })
              : gt(
                  "You're on {server} as {name}, and this account is already your sign-in there.",
                  { server, name },
                )}
          </span>
          <span>
            {host === null
              ? gt("This invitation is for someone else, and it's still there for them.")
              : gt(
                  "This invitation is for someone else, and it's still there for them. You don't need one: sign in with {host} to open {server}.",
                  { host, server },
                )}
          </span>
        </span>
      </Page>
    );
  }
  // A name to choose with its ticket gone, as after a reload, is a sign-in that can't go on.
  return <SignInDidNotFinish server={server} host={host} stale={result.outcome === "name"} />;
}

/**
 * A sign-in through an invitation that failed, which left the invitation as it was; or one that
 * can't go on to a name, whose invitation may have ended meanwhile (`stale`).
 */
function SignInDidNotFinish({
  server,
  host,
  stale = false,
}: {
  readonly server: string;
  readonly host: string | null;
  readonly stale?: boolean;
}) {
  const gt = useGT();
  return (
    <Page server={server} title={gt("Sign-in didn't finish")}>
      {stale
        ? gt(
            "The step where you choose your name was interrupted or took too long, so this sign-in can't go on. To start again, open your invitation once more. If the invitation has ended by then, ask an owner of {server} to invite you again.",
            { server },
          )
        : host === null
          ? gt("Your invitation still works. To try again, open your invitation once more.")
          : gt(
              "Something went wrong between {server} and {host}. Your invitation still works. To try again, open your invitation once more.",
              { server, host },
            )}
    </Page>
  );
}

/** An invitation for one person opened in a browser already paired here as someone. */
export function InvitationOnPairedBrowser({
  server,
  name,
}: {
  readonly server: string;
  readonly name: string | null;
}) {
  const gt = useGT();
  return (
    <Page server={server} title={gt("This browser is already on {server}", { server })}>
      {name === null
        ? gt(
            "Someone is already signed in to {server} in this browser, so this invitation hasn't been used. If that's you, you don't need it: it's for one new person, and it's still there for them. If it's meant for you, open it in a private window or in another browser.",
            { server },
          )
        : gt(
            "{name} is already signed in to {server} in this browser, so this invitation hasn't been used. If you're {name}, you don't need it: it's for one new person, and it's still there for them. If it's meant for you, open it in a private window or in another browser.",
            { name, server },
          )}
    </Page>
  );
}

/** An invitation for many that couldn't name its person: they choose (J5 Connect AC22). */
function ChooseName({
  ticket,
  taken,
  server,
  host,
  onAuthenticated,
}: {
  readonly ticket: string;
  /** The account's own name, already someone's here; `null` when it gave none. */
  readonly taken: string | null;
  readonly server: string;
  readonly host: string | null;
  readonly onAuthenticated: () => void;
}) {
  const gt = useGT();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState<"invitation" | "used" | "sign-in" | null>(null);

  const join = async () => {
    const typed = name.trim();
    if (!isPersonName(typed)) {
      setError(m(NAME_NOT_USABLE));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await post(J5_IDENTITY_INVITATION_NAME_PATH, { ticket, name: typed });
      const body = (await response.json().catch(() => null)) as unknown;
      const credential =
        typeof body === "object" && body !== null && "credential" in body
          ? (body as { readonly credential: unknown }).credential
          : null;
      if (response.ok && typeof credential === "string") {
        // The ticket leaves the address before the browser pairs.
        window.history.replaceState(null, "", "/pair");
        await submitServerAuthCredential(credential);
        onAuthenticated();
        return;
      }
      const error = errorOf(body);
      if (error === INVITATION_ENDED_REFUSAL) setEnded("invitation");
      else if (error === INVITATION_USED_REFUSAL) setEnded("used");
      else if (error === INVITATION_SIGN_IN_EXPIRED_REFUSAL) setEnded("sign-in");
      else if (error === "name_taken") {
        setError(m(msg("Someone on {server} already has that name. Choose another.", { server })));
      } else setError(m(msg("The server could not let you in. Try again.")));
    } catch {
      setError(m(msg("The server could not let you in. Try again.")));
    }
    setBusy(false);
  };

  if (ended === "invitation") return <InvitationEnded kind="invitation-ended" email={null} />;
  if (ended === "used") return <InvitationEnded kind="invitation-used" email={null} signedIn />;
  if (ended === "sign-in") return <SignInDidNotFinish server={server} host={host} stale />;
  return (
    <StandalonePage>
      <StandalonePageHeader
        context={server}
        title={gt("Choose your name on {server}", { server })}
        description={
          taken !== null
            ? gt(
                "The name {name} is already taken on {server}. Choose what people and agents should call you instead.",
                { name: taken, server },
              )
            : host === null
              ? gt("Choose what people and agents on {server} should call you.", { server })
              : gt(
                  "Your account at {host} didn't give a name. Choose what people and agents on {server} should call you.",
                  { host, server },
                )
        }
      />
      <form
        className="mt-6 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void join();
        }}
      >
        <div className="space-y-2">
          <label className="text-sm font-medium text-foreground" htmlFor="invitation-name">
            <T>Your name</T>
          </label>
          <Input
            id="invitation-name"
            autoComplete="name"
            autoFocus
            disabled={busy}
            maxLength={80}
            nativeInput
            onChange={(event) => {
              setName(event.currentTarget.value);
              setError(null);
            }}
            value={name}
          />
        </div>
        {error === null ? null : (
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Button disabled={busy || name.trim() === ""} size="sm" type="submit">
          {busy
            ? gt("Joining…")
            : gt("Join", { $context: "verb, button that joins the server with this link" })}
          {busy ? null : <ArrowRightIcon className="size-3.5" />}
        </Button>
      </form>
    </StandalonePage>
  );
}
