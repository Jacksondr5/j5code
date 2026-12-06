import { confirmedDateLabel, suspendedNotice } from "@t3tools/client-runtime/j5/suspension";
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

const decodeAnswer = Schema.decodeUnknownOption(SuspensionAnswerJson);

/**
 * Whether this browser's session is a suspended person's: `null` when the server says it isn't or
 * that it pairs nothing, `"unknown"` when it couldn't be asked.
 */
async function readSuspension(): Promise<Suspended | null | "unknown"> {
  try {
    const response = await fetch(resolvePrimaryEnvironmentHttpUrl(J5_IDENTITY_SUSPENSION_PATH), {
      credentials: "include",
      // A server that doesn't answer leaves the pairing page as it was.
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 401) return null;
    if (!response.ok) return "unknown";
    const answer = decodeAnswer(await response.json());
    return answer._tag === "Some" ? answer.value.suspended : "unknown";
  } catch {
    return "unknown";
  }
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
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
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
  return (
    <>
      <StandalonePageHeader title={notice.title} description={notice.why} />
      <p className="mt-3 text-sm text-muted-foreground">
        {onSignInAgain === null
          ? gt("To sign in again, open {server} at its own address.", { server: suspended.server })
          : notice.next}
      </p>
      {suspended.host === null || onSignInAgain === null ? null : (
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
 * refuses them, and anyone else gets the page as it was. A page opened with a link isn't asked.
 */
export function SuspendedOrPairing({ children }: { readonly children: ReactNode }) {
  const [suspended, setSuspended] = useState<Suspended | null | undefined>(undefined);
  const [registered, setRegistered] = useState(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server once whether this browser's session is suspended, and whether it can sign in here.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const answer = await readSuspension();
      // Only a suspended person is offered a sign-in here, so only they wait to hear where.
      const described =
        answer === null || answer === "unknown"
          ? null
          : await describeServer(resolvePrimaryEnvironmentHttpUrl("/"));
      if (cancelled) return;
      // A server that can't be asked shows the page as it was.
      setSuspended(answer === "unknown" ? null : answer);
      setRegistered(described?.registered ?? true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const shown = suspended !== undefined && suspended !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server lifts a suspension by itself (J5 Connect AC52); coming back to the tab asks again, and the app reopens once it has.
  useEffect(() => {
    if (!shown) return;
    let left = false;
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      void readSuspension().then((answer) => {
        // Not once the page has moved on, as to a link pasted meanwhile.
        if (answer === null && !left) window.location.reload();
      });
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      left = true;
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [shown]);
  if (suspended === undefined) return <PairingPendingSurface />;
  if (suspended === null) return children;
  return (
    <StandalonePage>
      <SuspendedNoticeCard
        onSignInAgain={
          registered
            ? () =>
                window.location.assign(resolvePrimaryEnvironmentHttpUrl(J5_IDENTITY_SIGN_IN_PATH))
            : null
        }
        suspended={suspended}
      />
    </StandalonePage>
  );
}
