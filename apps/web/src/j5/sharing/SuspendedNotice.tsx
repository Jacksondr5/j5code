import {
  confirmedDateLabel,
  leftNotice,
  suspendedNotice,
} from "@t3tools/client-runtime/j5/suspension";
import {
  J5_IDENTITY_SIGN_IN_PATH,
  J5_IDENTITY_SUSPENSION_PATH,
  SuspensionAnswerJson,
  type SuspensionAnswer,
} from "@t3tools/contracts/j5";
import * as Schema from "effect/Schema";
import { useGT, useLocale, useMessages } from "gt-react";
import { type ReactNode, useEffect, useState } from "react";

import { PairingPendingSurface } from "../../components/auth/PairingRouteSurface";
import { Button } from "../../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../../components/ui/standalone-page";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary";
import { describeServer } from "./describeServer";

type Suspended = NonNullable<SuspensionAnswer["suspended"]>;
type Left = NonNullable<SuspensionAnswer["left"]>;
type Refusal =
  | { readonly kind: "suspended"; readonly suspended: Suspended }
  | { readonly kind: "left"; readonly left: Left };

const decodeAnswer = Schema.decodeUnknownOption(SuspensionAnswerJson);

/**
 * Why the server refuses this browser's session: its person is suspended, or leaving a J5 Connect
 * signed it out. `null` when neither, or it pairs nothing; `"unknown"` when it couldn't be asked.
 */
async function readRefusal(): Promise<Refusal | null | "unknown"> {
  try {
    const response = await fetch(resolvePrimaryEnvironmentHttpUrl(J5_IDENTITY_SUSPENSION_PATH), {
      credentials: "include",
      // A server that doesn't answer leaves the pairing page as it was.
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 401) return null;
    if (!response.ok) return "unknown";
    const answer = decodeAnswer(await response.json());
    if (answer._tag === "None") return "unknown";
    const { suspended, left } = answer.value;
    if (suspended !== null) return { kind: "suspended", suspended };
    return left === undefined || left === null ? null : { kind: "left", left };
  } catch {
    return "unknown";
  }
}

/** What a device that leaving signed out shows, before the pairing page (J5 Connect AC72). */
function LeftNoticeCard({
  left,
  onContinue,
}: {
  readonly left: Left;
  readonly onContinue: () => void;
}) {
  const notice = leftNotice(left, useMessages());
  return (
    <>
      <StandalonePageHeader title={notice.title} description={notice.why} />
      <p className="mt-3 text-sm text-muted-foreground">{notice.next}</p>
      <div className="mt-5 flex justify-end">
        <Button onClick={onContinue} type="button" variant="outline">
          {notice.continue}
        </Button>
      </div>
    </>
  );
}

export function useSuspensionNotice(suspended: Suspended | null, registered: boolean) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  if (suspended === null) return null;
  const notice = suspendedNotice(
    {
      server: suspended.server,
      host: suspended.host,
      account: suspended.email,
      since:
        suspended.lastConfirmedAt === null
          ? null
          : confirmedDateLabel(suspended.lastConfirmedAt, locale),
    },
    messages,
  );
  return {
    ...notice,
    canSignIn: registered && suspended.host !== null,
    next: registered
      ? notice.next
      : gt("To sign in again, open {server} at its own address.", { server: suspended.server }),
  };
}

/** What a suspended person's device shows in place of the server (J5 Connect AC31). */
function SuspendedNoticeCard({
  suspended,
  onSignInAgain,
}: {
  readonly suspended: Suspended;
  /** `null` at an address the server didn't register, where a sign-in can't start (AC10). */
  readonly onSignInAgain: (() => void) | null;
}) {
  const notice = useSuspensionNotice(suspended, onSignInAgain !== null)!;
  return (
    <>
      <StandalonePageHeader title={notice.title} description={notice.why} />
      <p className="mt-3 text-sm text-muted-foreground">{notice.next}</p>
      {!notice.canSignIn || onSignInAgain === null ? null : (
        <div className="mt-5 flex justify-end">
          <Button onClick={onSignInAgain} type="button">
            {notice.signInAgain}
          </Button>
        </div>
      )}
    </>
  );
}

/**
 * The pairing page for a browser already paired here: a suspended person is told why the server
 * refuses them, a device that leaving a J5 Connect signed out is told that first, and anyone else
 * gets the page as it was. A page opened with a link isn't asked.
 */
export function SuspendedOrPairing({ children }: { readonly children: ReactNode }) {
  const [refusal, setRefusal] = useState<Refusal | null | undefined>(undefined);
  const [registered, setRegistered] = useState(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server once why it refuses this browser's session, and whether it can sign in here.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const answer = await readRefusal();
      // Only a suspended person is offered a sign-in here, so only they wait to hear where.
      const described =
        answer === null || answer === "unknown" || answer.kind !== "suspended"
          ? null
          : await describeServer(resolvePrimaryEnvironmentHttpUrl("/"));
      if (cancelled) return;
      // A server that can't be asked shows the page as it was.
      setRefusal(answer === "unknown" ? null : answer);
      setRegistered(described?.registered ?? true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const suspendedShown = refusal?.kind === "suspended";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server lifts a suspension by itself (J5 Connect AC52); coming back to the tab asks again, and the app reopens once it has.
  useEffect(() => {
    if (!suspendedShown) return;
    let left = false;
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      void readRefusal().then((answer) => {
        // Not once the page has moved on, as to a link pasted meanwhile.
        if (left) return;
        if (answer === null) window.location.reload();
        // Leaving clears the suspension and signs the device out (AC70, AC72).
        else if (answer !== "unknown" && answer.kind === "left") setRefusal(answer);
      });
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      left = true;
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [suspendedShown]);
  if (refusal === undefined) return <PairingPendingSurface />;
  if (refusal === null) return children;
  if (refusal.kind === "left") {
    return (
      <StandalonePage>
        <LeftNoticeCard left={refusal.left} onContinue={() => setRefusal(null)} />
      </StandalonePage>
    );
  }
  return (
    <StandalonePage>
      <SuspendedNoticeCard
        onSignInAgain={
          registered
            ? () =>
                window.location.assign(resolvePrimaryEnvironmentHttpUrl(J5_IDENTITY_SIGN_IN_PATH))
            : null
        }
        suspended={refusal.suspended}
      />
    </StandalonePage>
  );
}
