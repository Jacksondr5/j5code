import {
  J5_LINK_JOIN_PATH,
  isMarkedShareLink,
  isPersonName,
  type LinkDescription,
} from "@t3tools/contracts/j5";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { ArrowRightIcon } from "lucide-react";
import { type ComponentProps, useEffect, useState } from "react";

import {
  PairingPendingSurface,
  PairingRouteSurface,
} from "../../components/auth/PairingRouteSurface";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { StandalonePage, StandalonePageHeader } from "../../components/ui/standalone-page";
import {
  peekPairingTokenFromUrl,
  resolvePrimaryEnvironmentHttpUrl,
  stripPairingTokenFromUrl,
  submitServerAuthCredential,
} from "../../environments/primary";
import { m } from "../../i18n/messages";
import { describeLink } from "./describeLink";
import { InvitationEnded, InvitationOnPairedBrowser, InvitationSurface } from "./InvitationPages";
import { SuspendedOrPairing } from "./SuspendedNotice";
import { NAME_NOT_USABLE } from "./shareLink.logic";
import { SignInPairing } from "./SignInPairing";
import {
  ALREADY_YOURS,
  asYourselfWords,
  joinPageState,
  joinRefusal,
  joinView,
  refusalWords,
  someoneElsesWords,
  type JoinPageState,
} from "./joinPage.logic";

const post = (path: string, body: unknown) =>
  fetch(resolvePrimaryEnvironmentHttpUrl(path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
  });

const serverMessage = (body: unknown) =>
  typeof body === "object" &&
  body !== null &&
  "message" in body &&
  typeof body.message === "string" &&
  body.message.trim() !== ""
    ? body.message
    : null;

const messageOf = (error: unknown) =>
  error instanceof Error && error.message.trim() !== "" ? error.message : m(msg("Pairing failed."));

/**
 * The pairing page for a link that may be J5's (People and access AC42, design §4). It asks the
 * server what the link opens before anything is spent, so a person sees the server, what they
 * are invited to and at what level, and confirms or types their name. A link the server says
 * nothing about, an ordinary pairing link among them, is handed to upstream's pairing page.
 */
export function JoinLinkPairingSurface(props: ComponentProps<typeof PairingRouteSurface>) {
  // A link opened in a tab already on this page changes only the address's fragment, which loads
  // nothing: the page starts again for each new link. Joining takes the token out of the address,
  // which is not a new link.
  const [link, setLink] = useState(() => ({
    token: peekPairingTokenFromUrl(),
    marked: isMarkedShareLink(window.location.href),
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the URL fragment, which a pasted link changes without a navigation.
  useEffect(() => {
    const onHashChange = () => {
      const token = peekPairingTokenFromUrl();
      if (token !== null) setLink({ token, marked: isMarkedShareLink(window.location.href) });
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  const surface = (
    <LinkSurface key={link.token ?? ""} {...props} token={link.token} marked={link.marked} />
  );
  // A browser already paired here and refused is a suspended person's, told why (J5 Connect AC31).
  return link.token === null ? <SuspendedOrPairing>{surface}</SuspendedOrPairing> : surface;
}

function LinkSurface({
  token,
  marked,
  ...props
}: ComponentProps<typeof PairingRouteSurface> & {
  readonly token: string | null;
  /** Only a link J5 made is asked about; an ordinary pairing link's token is sent nowhere else. */
  readonly marked: boolean;
}) {
  const [state, setState] = useState<JoinPageState | null>(
    token === null || !marked ? { kind: "upstream" } : null,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server what a marked link opens, and drops a stale answer when the link changes.
  useEffect(() => {
    if (token === null || !marked) return;
    let cancelled = false;
    void describeLink(token).then((answer) => {
      if (cancelled) return;
      setState(joinPageState({ marked, ...answer }));
    });
    return () => {
      cancelled = true;
    };
  }, [marked, token]);

  if (state === null) return <PairingPendingSurface />;
  // With no link at all, a server that trusts a J5 Connect offers sign-in beside the token form.
  if (token === null) return <SignInPairing {...props} />;
  if (state.kind === "upstream") return <PairingRouteSurface {...props} />;
  if (state.kind === "dead") return <DeadLink />;
  if (state.kind === "invitation-used" || state.kind === "invitation-ended") {
    return <InvitationEnded kind={state.kind} email={null} />;
  }
  const { signIn, device, use } = state.description;
  // A browser paired here as someone would spend an invitation for one person, then be refused.
  if (signIn !== null && use === "one" && device.state === "paired") {
    return <InvitationOnPairedBrowser server={state.description.serverName} name={device.name} />;
  }
  if (signIn !== null) {
    return (
      <InvitationSurface
        token={token}
        server={state.description.serverName}
        host={signIn.host}
        line={<InvitationLine description={state.description} />}
      />
    );
  }
  return (
    <JoinSurface
      token={token}
      description={state.description}
      onAuthenticated={props.onAuthenticated}
    />
  );
}

function DeadLink() {
  const gt = useGT();
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={gt("This link does not work")}
        description={gt(
          "It may have been used, expired or revoked. Ask whoever sent it for a new one.",
        )}
      />
    </StandalonePage>
  );
}

/** "You have been invited to <thread> in <project> as a [Collaborator]." */
function InvitationLine({ description }: { readonly description: LinkDescription }) {
  const server = description.serverName;
  if (description.kind === "device") {
    return description.personName === null ? (
      <T>
        This link pairs this device as someone on <Var>{server}</Var>.
      </T>
    ) : (
      <T>
        This link pairs this device as <Var>{description.personName}</Var> on <Var>{server}</Var>.
      </T>
    );
  }
  // Only a device link has no level.
  if (description.level === null) return null;
  const { opens } = description;
  const title =
    opens.kind === "server" ? null : (
      <strong className="font-semibold text-foreground">
        {opens.kind === "project" ? opens.projectTitle : opens.threadTitle}
      </strong>
    );
  const project = opens.kind === "thread" ? opens.projectTitle : null;
  // The level is a tag inside the sentence; each level is its own sentence so its words agree.
  const tag = "inline-flex rounded-md bg-accent px-1.5 text-xs text-foreground";
  const sentence =
    title === null ? (
      description.level === "viewer" ? (
        <T>
          You have been invited to <Var>{server}</Var> as a <span className={tag}>Viewer</span>.
        </T>
      ) : description.level === "collaborator" ? (
        <T>
          You have been invited to <Var>{server}</Var> as a{" "}
          <span className={tag}>Collaborator</span>.
        </T>
      ) : (
        <T>
          You have been invited to <Var>{server}</Var> as an <span className={tag}>Owner</span>.
        </T>
      )
    ) : project === null ? (
      description.level === "viewer" ? (
        <T>
          You have been invited to <Var>{title}</Var> as a <span className={tag}>Viewer</span>.
        </T>
      ) : description.level === "collaborator" ? (
        <T>
          You have been invited to <Var>{title}</Var> as a <span className={tag}>Collaborator</span>
          .
        </T>
      ) : (
        <T>
          You have been invited to <Var>{title}</Var> as an <span className={tag}>Owner</span>.
        </T>
      )
    ) : description.level === "viewer" ? (
      <T>
        You have been invited to <Var>{title}</Var> in <Var>{project}</Var> as a{" "}
        <span className={tag}>Viewer</span>.
      </T>
    ) : description.level === "collaborator" ? (
      <T>
        You have been invited to <Var>{title}</Var> in <Var>{project}</Var> as a{" "}
        <span className={tag}>Collaborator</span>.
      </T>
    ) : (
      <T>
        You have been invited to <Var>{title}</Var> in <Var>{project}</Var> as an{" "}
        <span className={tag}>Owner</span>.
      </T>
    );
  return (
    <>
      {sentence}
      {description.level === "viewer" ? (
        <>
          {" "}
          <T>You can read it and watch the agent work; you cannot send it anything.</T>
        </>
      ) : null}
    </>
  );
}

function JoinSurface({
  token,
  description,
  onAuthenticated,
}: {
  readonly token: string;
  readonly description: LinkDescription;
  readonly onAuthenticated: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  // A join refused for want of a name asks for one, whatever the description said.
  const [askName, setAskName] = useState(false);
  const described = joinView(description, messages);
  const view: typeof described = askName
    ? { kind: "name", prefill: "", placeholder: null }
    : described;
  const [name, setName] = useState(view.kind === "name" ? view.prefill : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dead, setDead] = useState(false);
  const title = gt("Join {server}", { server: description.serverName });

  const attemptJoin = async (typed: string) => {
    const response = await post(
      J5_LINK_JOIN_PATH,
      view.kind === "name" ? { token, name: typed } : { token },
    );
    const body = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      const refusal = joinRefusal(response.status, body);
      if (refusal === "dead") {
        setDead(true);
        return;
      }
      if (refusal === "invalid_request" && view.kind !== "name") setAskName(true);
      // A request the server could not take says why in its own words.
      const said = serverMessage(body);
      setError(
        refusal === "invalid_request" && said !== null
          ? said
          : refusal === null
            ? (said ?? m(msg("The server could not let you in. Try again.")))
            : refusalWords(refusal, description, m),
      );
      return;
    }
    const result = body as { readonly kind?: unknown; readonly credential?: unknown };
    if (result.kind === "joined") {
      // Already paired: the app starts afresh, and the first screen shows what was added.
      window.location.replace("/");
      return;
    }
    if (result.kind !== "pair" || typeof result.credential !== "string") {
      setError(m(msg("The server could not let you in. Try again.")));
      return;
    }
    stripPairingTokenFromUrl();
    // The link may have been revoked between the join and the pairing it allowed; the server
    // then refuses the pairing, and the link no longer works.
    const paired = await submitServerAuthCredential(result.credential).then(
      () => true,
      () => false,
    );
    if (!paired) {
      setDead(true);
      return;
    }
    onAuthenticated();
  };

  const join = async () => {
    const typed = name.trim();
    if (view.kind === "name" && !isPersonName(typed)) {
      setError(m(NAME_NOT_USABLE));
      return;
    }
    setBusy(true);
    setError(null);
    await attemptJoin(typed).catch((cause: unknown) => setError(messageOf(cause)));
    setBusy(false);
  };

  if (dead) return <DeadLink />;
  if (view.kind === "someone-elses" || view.kind === "already-yours") {
    return (
      <StandalonePage>
        <StandalonePageHeader
          title={title}
          description={
            view.kind === "already-yours"
              ? messages(ALREADY_YOURS)
              : someoneElsesWords(view.name, messages)
          }
        />
      </StandalonePage>
    );
  }

  return (
    <StandalonePage>
      <StandalonePageHeader
        title={title}
        description={
          view.kind === "as-yourself" ? (
            asYourselfWords(description, view.name, messages)
          ) : (
            <InvitationLine description={description} />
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
        {view.kind === "name" ? (
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="join-name">
              <T>Your name</T>
            </label>
            <Input
              id="join-name"
              autoComplete="name"
              autoFocus
              disabled={busy}
              maxLength={80}
              nativeInput
              placeholder={view.placeholder ?? undefined}
              onChange={(event) => {
                setName(event.currentTarget.value);
                setError(null);
              }}
              value={name}
            />
          </div>
        ) : null}
        {error === null ? null : (
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Button
          disabled={busy || (view.kind === "name" && name.trim() === "")}
          size="sm"
          type="submit"
        >
          {busy
            ? gt("Joining…")
            : view.kind === "as-yourself"
              ? gt("Continue")
              : gt("Join", { $context: "verb, button that joins the server with this link" })}
          {busy ? null : <ArrowRightIcon className="size-3.5" />}
        </Button>
      </form>
    </StandalonePage>
  );
}
