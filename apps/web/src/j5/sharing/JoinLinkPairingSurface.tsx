import { isSignInReturn } from "@t3tools/client-runtime/j5/sign-in";
import { isMarkedShareLink, type LinkDescription } from "@t3tools/contracts/j5";
import { T, useGT, Var } from "gt-react";
import { type ComponentProps, useEffect, useState } from "react";

import {
  PairingPendingSurface,
  PairingRouteSurface,
} from "../../components/auth/PairingRouteSurface";
import { StandalonePage, StandalonePageHeader } from "../../components/ui/standalone-page";
import { peekPairingTokenFromUrl } from "../../environments/primary";
import { describeLink } from "./describeLink";
import { AlreadyOnServer, InvitationEnded, InvitationSurface } from "./InvitationPages";
import { SuspendedOrPairing } from "./SuspendedNotice";
import { SignInPairing } from "./SignInPairing";
import { joinPageState, type JoinPageState } from "./joinPage.logic";

/**
 * The pairing page for a link that may be J5's invitation (People and access AC42, design §4). It
 * asks the server what the invitation opens before anything is spent, so a person sees the server,
 * what they are invited to and at what level, and signs in to use it. A link the server says
 * nothing about, an ordinary pairing link among them, is handed to upstream's pairing page.
 */
export function JoinLinkPairingSurface(props: ComponentProps<typeof PairingRouteSurface>) {
  // A link opened in a tab already on this page changes only the address's fragment, which loads
  // nothing: the page starts again for each new link.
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
  // A browser already paired here and refused is told why: suspended (J5 Connect AC31), or signed
  // out by a leave (AC72). A sign-in's return shows what came back instead.
  return link.token === null && !isSignInReturn(window.location.href) ? (
    <SuspendedOrPairing>{surface}</SuspendedOrPairing>
  ) : (
    surface
  );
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
  if (state.kind === "already-here") {
    return <AlreadyOnServer name={state.name} server={state.server} />;
  }
  const { signIn } = state.description;
  if (signIn === null) return <DeadLink />;
  return (
    <InvitationSurface
      token={token}
      server={state.description.serverName}
      host={signIn.host}
      line={<InvitationLine description={state.description} />}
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
