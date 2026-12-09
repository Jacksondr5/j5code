import { useNavigate } from "@tanstack/react-router";
import {
  J5_IDENTITY_REQUEST_PATH,
  type SignInOutcome,
  type SignInRequestStatus,
} from "@t3tools/contracts/j5";
import * as DateTime from "effect/DateTime";
import { readPairingAppLink } from "@t3tools/shared/remote";
import { useGT } from "gt-react";
import { CopyIcon } from "lucide-react";
import { type ComponentProps, useEffect, useState } from "react";

import {
  PairingPendingSurface,
  PairingRouteSurface,
} from "../../components/auth/PairingRouteSurface";
import { Button } from "../../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../../components/ui/standalone-page";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary";
import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { getActiveLocale } from "../../i18n/messages";
import {
  addSignInResultOf,
  appOpenOf,
  asksToOpenAppOf,
  joinResultOf,
  appSignInRetryOf,
  invitationResultOf,
  pairingDoor,
  requestStatusOf,
  requestTicketOf,
  signInAppOf,
  signInDesktopOf,
  signInOutcomeOf,
} from "@t3tools/client-runtime/j5/sign-in";
import { InvitationResult } from "./InvitationPages";
import { CouldNotReach, type Description, Page, SignInButton, useDescription } from "./signInPage";

/** Longer than the 25 seconds the server holds a waiting read, so only a stalled one ends. */
const REQUEST_READ_TIMEOUT_MS = 40_000;

/**
 * Where the request this page holds a ticket for stands, read again each time the server lets go
 * of a waiting read, until an Owner decides (J5 Connect AC18). `status` is `null` until the first
 * answer. A read that fails stops, and says so with `lost`, so the page offers to sign in again
 * rather than promise to open by itself.
 */
function useRequestStatus(ticket: string | null): {
  readonly status: SignInRequestStatus | null;
  readonly lost: boolean;
} {
  const [status, setStatus] = useState<SignInRequestStatus | null>(null);
  const [lost, setLost] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds a read open on the server, which answers when an Owner decides.
  useEffect(() => {
    if (ticket === null) return;
    const stop = new AbortController();
    void (async () => {
      let wait = false;
      while (!stop.signal.aborted) {
        let answer: SignInRequestStatus | null = null;
        try {
          const response = await fetch(resolvePrimaryEnvironmentHttpUrl(J5_IDENTITY_REQUEST_PATH), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ticket, wait }),
            signal: AbortSignal.any([stop.signal, AbortSignal.timeout(REQUEST_READ_TIMEOUT_MS)]),
          });
          answer = response.ok ? requestStatusOf(await response.json()) : null;
        } catch {
          answer = null;
        }
        if (stop.signal.aborted) return;
        if (answer === null) {
          setLost(true);
          return;
        }
        setStatus(answer);
        if (answer.kind !== "waiting") return;
        wait = true;
      }
    })();
    return () => stop.abort();
  }, [ticket]);
  return { status, lost };
}

const dayOf = (at: DateTime.Utc) =>
  new Intl.DateTimeFormat(getActiveLocale(), { month: "long", day: "numeric" }).format(
    DateTime.toDateUtc(at),
  );

/** A quiet way to the token form, never a second main button. */
function TokenLink({ onClick }: { readonly onClick: () => void }) {
  const gt = useGT();
  return (
    <Button size="sm" variant="link" onClick={onClick}>
      {gt("Use a pairing token")}
    </Button>
  );
}

/**
 * Handed back to the app: opens it, and shows the pairing link to paste into Add environment, for
 * a browser that won't open app links. `openOnLoad` tries the app once, as the server's own link
 * did before.
 */
function BackToApp({
  server,
  appLink,
  pairingUrl,
  openOnLoad,
}: {
  readonly server: string;
  readonly appLink: string;
  readonly pairingUrl: string | null;
  readonly openOnLoad: boolean;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget("link"),
    onCopy: () => toastManager.add({ type: "success", title: gt("Link copied") }),
    onError: () => toastManager.add({ type: "error", title: gt("Could not copy") }),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the sign-in to the app once on arrival, as a redirect to its link would.
  useEffect(() => {
    if (openOnLoad) window.location.assign(appLink);
  }, [openOnLoad, appLink]);
  return (
    <StandalonePage>
      <StandalonePageHeader
        context={server}
        title={gt("You're in")}
        description={gt("J5 Code should open now. Once it does, you can close this tab.")}
      />
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Button size="sm" render={<a href={appLink} />}>
          {gt("Open J5 Code", { $context: "button, opens the J5 Code app" })}
        </Button>
      </div>
      {pairingUrl === null ? null : (
        <div className="mt-6 flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            {gt(
              "If J5 Code didn't open, copy this link and paste it into the Host field in Add environment.",
            )}
          </p>
          <Textarea
            readOnly
            aria-label={gt("Pairing link")}
            value={pairingUrl}
            rows={3}
            onFocus={(event) => event.currentTarget.select()}
          />
          <div>
            <Button size="sm" variant="outline" onClick={() => copyToClipboard(pairingUrl)}>
              <CopyIcon />
              {isCopied
                ? gt("Copied", { $context: "button label after the link was copied" })
                : gt("Copy", { $context: "verb, copies the link" })}
            </Button>
          </div>
        </div>
      )}
    </StandalonePage>
  );
}

/**
 * The pairing page's sign-in (admin design, section 8): before signing in, and after one that
 * didn't pair, whether the request waits, was declined or ran out, or the sign-in failed. A
 * sign-in an app started goes back to the app; the token form is only ever a quiet link.
 */
function SignInCard({
  description,
  onToken,
}: {
  readonly description: Description & { readonly host: string };
  readonly onToken: (() => void) | null;
}) {
  const gt = useGT();
  const [page] = useState(() => {
    const href = window.location.href;
    return {
      outcome: signInOutcomeOf(href),
      ticket: requestTicketOf(href),
      app: signInAppOf(href),
      desktop: signInDesktopOf(href),
    };
  });
  // A sign-in that failed, or gave no name, made no request to wait on.
  const settled = page.outcome === "failed" || page.outcome === "unnamed";
  const { status, lost } = useRequestStatus(settled ? null : page.ticket);
  const { host, serverLabel: server } = description;
  const { app, desktop } = page;
  const token = onToken === null ? null : <TokenLink onClick={onToken} />;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an Owner let this account in: the page opens the server, or goes back to the app (AC18).
  useEffect(() => {
    if (status?.kind !== "let-in") return;
    window.location.replace(
      status.appLink ?? `/pair#token=${encodeURIComponent(status.credential)}`,
    );
  }, [status]);

  const shown: SignInOutcome | "before" =
    status === null
      ? page.ticket === null && !settled
        ? "before"
        : (page.outcome ?? "before")
      : status.kind === "ended"
        ? "before"
        : status.kind === "let-in"
          ? "waiting"
          : status.kind;
  const email = status !== null && "email" in status ? status.email : null;

  // Handed to the app: the tab left behind says so, with a way back if the browser didn't follow.
  if (status?.kind === "let-in" && status.appLink !== null) {
    return (
      <BackToApp
        server={server}
        appLink={status.appLink}
        pairingUrl={desktop ? readPairingAppLink(status.appLink) : null}
        openOnLoad={false}
      />
    );
  }
  if (shown === "waiting") {
    return (
      <Page
        server={server}
        title={gt("Waiting to be let in to {server}", { server })}
        note={gt(
          "Already use {server} on another device? Add a sign-in from that device instead, in Settings › People, so you aren't added a second time.",
          { server },
        )}
        {...(lost
          ? {
              actions: (
                <>
                  <SignInButton host={host} app={app} desktop={desktop} label="again" />
                  {app === null ? token : null}
                </>
              ),
            }
          : app === null && token !== null
            ? { actions: token }
            : {})}
      >
        <span className="flex flex-col gap-2">
          <span>
            {email === null
              ? gt("The owners have been told you're waiting.")
              : gt("You're signed in as {email}, and the owners have been told you're waiting.", {
                  email,
                })}
          </span>
          <span>
            {lost
              ? gt(
                  "This page lost touch with {server}, so it can't tell when you're let in. Sign in again to check.",
                  { server },
                )
              : app === null
                ? gt(
                    "Keep this page open and you'll go straight in as soon as an owner lets you in. If you close it, sign in again later.",
                  )
                : gt(
                    "Keep this page open and you'll go straight back to the J5 Code app as soon as an owner lets you in. If you close it, sign in again from the app.",
                  )}
          </span>
        </span>
      </Page>
    );
  }
  if (shown === "declined") {
    const askAgainAt = status?.kind === "declined" ? status.askAgainAt : null;
    return (
      <Page
        server={server}
        title={gt("An owner of {server} declined your request", { server })}
        {...(token === null ? {} : { actions: token })}
      >
        <span className="flex flex-col gap-2">
          <span>
            {email === null
              ? gt(
                  "If you think that's a mistake, talk to an owner. They can still send you an invitation, and it works right away.",
                )
              : gt(
                  "You asked to join as {email}. If you think that's a mistake, talk to an owner. They can still send you an invitation, and it works right away.",
                  { email },
                )}
          </span>
          {askAgainAt === null ? null : (
            <span>
              {gt("You can ask again with this account after {date}.", {
                date: dayOf(askAgainAt),
              })}
            </span>
          )}
        </span>
      </Page>
    );
  }
  if (shown === "ran-out") {
    const requestedAt = status?.kind === "ran-out" ? status.requestedAt : null;
    return (
      <Page
        server={server}
        title={gt("Nobody answered your request to join {server}", { server })}
        actions={
          <>
            <SignInButton host={host} app={app} desktop={desktop} label="ask-again" />
            {token}
          </>
        }
      >
        {email === null || requestedAt === null
          ? gt(
              "A request ends after 7 days if nobody answers. Ask again, and let an owner know you're waiting.",
            )
          : gt(
              "You asked as {email} on {date}, and a request ends after 7 days if nobody answers. Ask again, and let an owner know you're waiting.",
              { email, date: dayOf(requestedAt) },
            )}
      </Page>
    );
  }
  if (shown === "failed") {
    return (
      <Page
        server={server}
        title={gt("Sign-in didn't finish")}
        actions={
          <>
            <SignInButton host={host} app={app} desktop={desktop} label="again" />
            {token}
          </>
        }
      >
        {gt("Something went wrong between {server} and {host}. Try again.", { server, host })}
      </Page>
    );
  }
  if (shown === "unnamed") {
    return (
      <Page
        server={server}
        title={gt("Your account needs a name")}
        actions={
          <>
            <SignInButton host={host} app={app} desktop={desktop} label="again" />
            {token}
          </>
        }
      >
        {gt(
          "{host} didn't give {server} a name for you. Add a name or a verified email to your account there, then try again.",
          { server, host },
        )}
      </Page>
    );
  }
  return (
    <Page
      server={server}
      title={gt("Sign in to {server}", { server })}
      actions={
        <>
          <SignInButton host={host} app={app} desktop={desktop} label="first" />
          {token}
        </>
      }
    >
      {gt(
        "Sign in with your account at {host}. If that account is new here, the owners are asked to let you in.",
        { host },
      )}
    </Page>
  );
}

/**
 * A joined server opened at an address it didn't register, where J5 Connect can't send a sign-in
 * back (J5 Connect S9): no sign-in, a way to the token form, and where to go instead.
 */
function NotRegisteredHere({
  server,
  onToken,
}: {
  readonly server: string;
  readonly onToken: (() => void) | null;
}) {
  const gt = useGT();
  return (
    <Page
      server={server}
      title={gt("Sign-in isn't available at this address")}
      {...(onToken === null ? {} : { actions: <TokenLink onClick={onToken} /> })}
    >
      {onToken === null
        ? gt("To sign in, open {server} at its own address.", { server })
        : gt("To sign in, open {server} at its own address. A pairing token still works here.", {
            server,
          })}
    </Page>
  );
}

/**
 * The pairing page with no link in it, on a server joined to a J5 Connect: sign in, or pair with a
 * token as before. A server joined to none gets upstream's page alone.
 */
export function SignInPairing(props: ComponentProps<typeof PairingRouteSurface>) {
  const gt = useGT();
  const description = useDescription();
  const [withToken, setWithToken] = useState(false);

  if (description === undefined) return <PairingPendingSurface />;
  const door = pairingDoor(description, window.location.href);
  if (door.kind === "unreachable") return <CouldNotReach />;
  if (description === null || door.kind === "token") return <PairingRouteSurface {...props} />;
  if (withToken) {
    // Upstream's card scrolls in its own space, with the way back below it.
    return (
      <div className="flex h-full flex-col bg-background">
        <div className="min-h-0 flex-1">
          <PairingRouteSurface {...props} />
        </div>
        <div className="flex justify-center px-4 pb-6">
          <Button size="sm" variant="link" onClick={() => setWithToken(false)}>
            {door.kind === "sign-in"
              ? gt("Sign in with {host} instead", { host: door.host })
              : gt("Back", { $context: "button, leaves the pairing token form" })}
          </Button>
        </div>
      </div>
    );
  }
  if (door.kind === "elsewhere") {
    return (
      <NotRegisteredHere server={description.serverLabel} onToken={() => setWithToken(true)} />
    );
  }
  return (
    <SignInCard
      description={{ ...description, host: door.host }}
      onToken={() => setWithToken(true)}
    />
  );
}

/**
 * Whether `/pair` carries a sign-in's result to show even to a browser paired here: an app's
 * sign-in that came back without pairing, adding a sign-in to yourself, joining, or using an
 * invitation.
 */
export const isSignInResult = (href: string) =>
  asksToOpenAppOf(href) ||
  appSignInRetryOf(href) !== null ||
  addSignInResultOf(href) !== null ||
  joinResultOf(href) !== null ||
  invitationResultOf(href) !== null;

/**
 * A sign-in's result. Adding a sign-in or joining goes on to People in a browser paired here, and
 * in the system browser the desktop app opened, says how it went and to close the tab, while the
 * app's People page updates itself. An app's sign-in that didn't pair shows its page, whose next
 * try goes back to the app.
 */
export function SignInResult({ paired }: { readonly paired: boolean }) {
  const gt = useGT();
  const description = useDescription();
  const [result] = useState(() => {
    const href = window.location.href;
    return {
      added: addSignInResultOf(href),
      joined: joinResultOf(href),
      invitation: invitationResultOf(href) !== null,
      openApp: appOpenOf(href),
    };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the pairing link leaves the address bar and history once read.
  useEffect(() => {
    if (result.openApp !== null) {
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search,
      );
    }
  }, [result.openApp]);
  // A browser that signed in with an invitation is told how it went, paired here or not.
  if (result.invitation) {
    return <InvitationResult />;
  }
  if (description === undefined) return <PairingPendingSurface />;
  const server = description?.serverLabel ?? "";
  const host = description?.host ?? null;
  if (result.openApp !== null) {
    return (
      <BackToApp
        server={server}
        appLink={result.openApp.appLink}
        pairingUrl={result.openApp.pairingUrl}
        openOnLoad
      />
    );
  }
  // Mid-sentence only: the description that names the server may not have loaded.
  const named = server === "" ? gt("this server") : server;
  const told =
    result.added !== null
      ? {
          ok: result.added.outcome === "added",
          title:
            result.added.outcome === "added"
              ? gt("Sign-in added")
              : result.added.outcome === "taken"
                ? result.added.personName === null
                  ? gt("That account is already someone else's sign-in")
                  : gt("That account is already {name}'s sign-in", {
                      name: result.added.personName,
                    })
                : result.added.outcome === "unnamed"
                  ? gt("Your account needs a name")
                  : gt("Sign-in didn't finish"),
          ...(result.added.outcome === "unnamed"
            ? host === null
              ? {
                  detail: gt(
                    "Add a name or a verified email to your J5 Connect account, then add your sign-in again. You can close this tab.",
                  ),
                  toast: gt(
                    "Your J5 Connect account needs a name. Add a name or a verified email to it, then add your sign-in again.",
                  ),
                }
              : {
                  detail: gt(
                    "Add a name or a verified email to your account at {host}, then add your sign-in again. You can close this tab.",
                    { host },
                  ),
                  toast: gt(
                    "Your account at {host} needs a name. Add a name or a verified email there, then add your sign-in again.",
                    { host },
                  ),
                }
            : {}),
        }
      : result.joined !== null
        ? {
            ok: result.joined === "joined" || result.joined === "unnamed",
            title:
              result.joined === "joined"
                ? host === null
                  ? gt("Joined", { $context: "a server joined a J5 Connect" })
                  : gt("People can now sign in to {server} with {host}", { server, host })
                : result.joined === "refused"
                  ? gt("Joining didn't work")
                  : result.joined === "unnamed"
                    ? host === null
                      ? gt("J5 Connect now includes {server}", { server: named })
                      : gt("{server} joined {host}", { server, host })
                    : gt("Joining didn't finish"),
            // People says why a join was refused, under the field.
            quiet: result.joined === "refused",
            // The toast is a sentence; the heading isn't.
            toast:
              result.joined === "joined" && host !== null
                ? gt("People can now sign in to {server} with {host}.", { server, host })
                : result.joined === "unnamed"
                  ? host === null
                    ? gt(
                        "J5 Connect now includes {server}. Add a name or a verified email to your account there, then add your sign-in.",
                        { server: named },
                      )
                    : gt(
                        "{server} joined {host}. Add a name or a verified email to your account there, then add your sign-in.",
                        { server, host },
                      )
                  : null,
            ...(result.joined === "unnamed"
              ? {
                  detail: gt(
                    "Your account there needs a name before it can be your sign-in. Add a name or a verified email to it, then go to Settings › People to add your sign-in. You can close this tab.",
                  ),
                }
              : {}),
          }
        : null;
  if (told !== null) {
    return paired ? (
      <OnToPeople
        ok={told.ok}
        title={("toast" in told ? told.toast : null) ?? told.title}
        quiet={"quiet" in told && told.quiet}
      />
    ) : (
      <StandalonePage>
        <StandalonePageHeader
          {...(server === "" ? {} : { context: server })}
          title={told.title}
          description={
            "detail" in told
              ? told.detail
              : result.joined === "refused"
                ? gt(
                    "The reason is in Settings › People, where you started joining. You can close this tab.",
                  )
                : gt("You can close this tab.")
          }
        />
      </StandalonePage>
    );
  }
  if (description !== null && host === null) {
    // It answered, but has left its J5 Connect since the sign-in started.
    return (
      <StandalonePage>
        <StandalonePageHeader
          {...(server === "" ? {} : { context: server })}
          title={gt("Sign-in isn't available here anymore")}
          description={gt("Ask an owner for a pairing link instead.")}
        />
      </StandalonePage>
    );
  }
  if (description === null || host === null) {
    return <CouldNotReach />;
  }
  // An app too old to ask first started its sign-in here; trying again here fails the same way.
  if (!description.registered) {
    return <NotRegisteredHere server={server} onToken={null} />;
  }
  return <SignInCard description={{ ...description, host }} onToken={null} />;
}

function OnToPeople({
  ok,
  title,
  quiet,
}: {
  readonly ok: boolean;
  readonly title: string;
  readonly quiet: boolean;
}) {
  const navigate = useNavigate();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in came back to this paired browser; it goes on to People once, saying how it went.
  useEffect(() => {
    if (!quiet) toastManager.add({ type: ok ? "success" : "error", title });
    void navigate({ to: "/settings/people", replace: true });
  }, [navigate, ok, quiet, title]);
  return <PairingPendingSurface />;
}
