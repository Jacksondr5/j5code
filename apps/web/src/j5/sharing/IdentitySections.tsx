import { useAtomValue } from "@effect/atom-react";
import {
  accessRequestSignedInThrough,
  accessRequestTitle,
  allOfServerLabel,
  connectHost,
  declinedToast,
  letInToast,
  requestName,
} from "@t3tools/client-runtime/j5/accessRequests";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import {
  type AccessRequest,
  type PeopleEntry,
  type PersonLevel,
  type PersonScope,
  type PersonSignIn,
  PUBLIC_J5_CONNECT_HOST,
} from "@t3tools/contracts/j5";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import { ChevronRightIcon, LogInIcon } from "lucide-react";
import { useState } from "react";

import { ITEM_ROW_CLASSNAME } from "../../components/settings/itemRows";
import { SettingsSection } from "../../components/settings/settingsLayout";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { requestConfirmDialog } from "../../confirmDialog";
import { getActiveLocale, m } from "../../i18n/messages";
import { ensureLocalApi } from "../../localApi";
import { useProjects } from "../../state/entities";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useEnvironmentQuery } from "../../state/query";
import { usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useRegisteredAt } from "./describeServer";
import { identityManage, identityQuery, refreshIdentity } from "./identityManage";
import { joinConnect } from "./joinConnect.logic";
import { machinePolicyRefusal } from "./machinePolicy";
import { levelLabel, linkInForce, minuteMs, raisesToWriting } from "./people.logic";
import { PersonAvatar } from "./PersonAvatar";
import { PersonDetail } from "./PersonDetail";
import { WritingWarning } from "./ShareDialog";
import {
  failureToast,
  linksQuery,
  readFailureMessage,
  refreshSharing,
  refusalMessage,
} from "./sharingManage";
import { desktopAppScheme, joinAddresses } from "@t3tools/client-runtime/j5/signIn";
import { accessEndsTimeLabel } from "@t3tools/client-runtime/j5/signInsNeeded";

const ROW_NOTE_CLASSNAME = `${ITEM_ROW_CLASSNAME} text-xs text-muted-foreground`;
const LEVELS: ReadonlyArray<PersonLevel> = ["viewer", "collaborator", "owner"];

/** Runs one change, says so plainly when the server refuses, and reads people and sign-in again. */
function changeRunner(environmentId: EnvironmentId) {
  return async (
    title: string,
    run: () => Promise<{ readonly _tag: string; readonly cause?: unknown }>,
  ) => {
    const result = await run();
    if (result._tag === "Failure") {
      toastManager.add(
        failureToast(result as Parameters<typeof refusalMessage>[0], environmentId, title),
      );
    }
    refreshIdentity(environmentId);
    refreshSharing(environmentId);
    return result._tag === "Success";
  };
}

/** The server's label, which every screen names it by. */
function useServerLabel(environmentId: EnvironmentId): string {
  // Named by its label, never "this server"; the label is there once the server is listed.
  return useEnvironment(environmentId)?.label ?? "…";
}

/**
 * Where a sign-in started from this client comes back to: the address it reached the server at
 * (J5 Connect AC10). `null` over SSH or a relay, which have none.
 */
function useReturnAddress(environmentId: EnvironmentId): string | null {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const prepared = usePreparedConnection(environmentId);
  return (
    joinAddresses({
      servesPage: environmentId === primaryEnvironmentId,
      pageHref: window.location.href,
      reachedAt: Option.isSome(prepared)
        ? { route: prepared.value.target._tag, httpBaseUrl: prepared.value.httpBaseUrl }
        : null,
    })[0] ?? null
  );
}

const inDesktopApp = () =>
  desktopAppScheme(window.location.protocol) !== null && window.desktopBridge !== undefined;

/**
 * Whether this machine's managed policy lets the desktop app sign in through the J5 Connect,
 * asked before anything starts; a browser has no machine policy to ask.
 */
async function machineAllows(
  connect: { readonly issuer: string; readonly host: string },
  gt: ReturnType<typeof useGT>,
): Promise<boolean> {
  // By scheme alone, so a desktop page that lost its bridge is refused rather than let through.
  if (desktopAppScheme(window.location.protocol) === null) return true;
  const refusal = await machinePolicyRefusal(connect, gt);
  if (refusal !== null) toastManager.add({ type: "error", title: refusal });
  return refusal === null;
}

/** On the web, a tab for another server's sign-in, taken while the click counts, so no browser blocks it. */
function reserveTab(servesPage: boolean): Window | null | "blocked" {
  if (desktopAppScheme(window.location.protocol) !== null || servesPage) return null;
  const tab = window.open("", "_blank");
  if (tab === null) return "blocked";
  tab.opener = null;
  return tab;
}

/**
 * Sends the person to sign in at a J5 Connect. In the desktop app it is the system browser, and
 * the People page updates itself when the server hears back. On the web it is this tab when the
 * server serves this page, and a new one for another server, whose own page the sign-in ends on.
 */
async function openSignIn(url: string, words: { readonly failed: string }, tab: Window | null) {
  if (!inDesktopApp()) {
    if (tab !== null) tab.location.href = url;
    else window.location.assign(url);
    return;
  }
  try {
    await ensureLocalApi().shell.openExternal(url);
  } catch {
    toastManager.add({ type: "error", title: words.failed });
  }
}

/**
 * Someone who signed in with no invitation (admin design, section 3): who it is, Level and Where
 * side by side, Decline and Let in. Let in always makes a new person.
 */
function RequestDecision({
  environmentId,
  server,
  request,
}: {
  readonly environmentId: EnvironmentId;
  readonly server: string;
  readonly request: AccessRequest;
}) {
  const gt = useGT();
  const messages = useMessages();
  const grant = useAtomCommand(identityManage.grant, { reportFailure: false });
  const decline = useAtomCommand(identityManage.decline, { reportFailure: false });
  const canDecide = useAtomValue(identityManage.grant.permissionAtom(environmentId));
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && project.isScratch !== true,
  );
  // The account names the person it becomes (People and access AC54), so no name is asked for.
  const name = requestName(request);
  const [where, setWhere] = useState<string>("server");
  const [level, setLevel] = useState<PersonLevel>("viewer");
  const [busy, setBusy] = useState(false);
  const levels = where === "server" ? LEVELS : LEVELS.filter((entry) => entry !== "owner");
  const scope: PersonScope =
    where === "server" ? { kind: "server" } : { kind: "project", projectId: where as ProjectId };
  const account = request.email ?? name;
  const warns = raisesToWriting(null, level);

  const letIn = async () => {
    setBusy(true);
    const result = await grant({
      environmentId,
      // A server from before names came from accounts still takes the name it needs from here.
      input: { accountId: request.accountId, scope, level, ...(name === null ? {} : { name }) },
    });
    setBusy(false);
    refreshIdentity(environmentId);
    refreshSharing(environmentId);
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: letInToast(name, messages) });
      return;
    }
    toastManager.add(
      failureToast(
        result as Parameters<typeof refusalMessage>[0],
        environmentId,
        name === null
          ? gt("Could not let this account in")
          : m(msg("Could not let {name} in", { name })),
      ),
    );
  };
  const turnDown = async () => {
    setBusy(true);
    const result = await decline({ environmentId, input: { accountId: request.accountId } });
    setBusy(false);
    refreshIdentity(environmentId);
    refreshSharing(environmentId);
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: declinedToast(account, messages) });
      return;
    }
    toastManager.add({
      type: "error",
      title: gt("Could not decline the request"),
      description: refusalMessage(result as Parameters<typeof refusalMessage>[0], environmentId),
    });
  };

  const buttons = (
    <span className="flex shrink-0 items-center gap-2">
      <Button
        size="xs"
        variant="ghost"
        disabled={!canDecide || busy}
        onClick={() => void turnDown()}
      >
        <T context="verb, refuses a request to be let in">Decline</T>
      </Button>
      <Button size="xs" disabled={!canDecide || busy} onClick={() => void letIn()}>
        <T context="verb, lets a waiting person in">Let in</T>
      </Button>
    </span>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {/* Level and Where sit side by side, and on a narrow screen wrap at their own width. */}
        <span className="flex max-w-full shrink-0 items-center gap-2 max-sm:flex-wrap">
          <span className="flex max-w-full sm:contents">
            <Select value={level} onValueChange={(next) => setLevel(next as PersonLevel)}>
              <SelectTrigger size="xs" aria-label={gt("Level", { $context: "a person's level" })}>
                <SelectValue>{levelLabel(level, messages)}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {levels.map((entry) => (
                  <SelectItem hideIndicator key={entry} value={entry}>
                    {levelLabel(entry, messages)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </span>
          <span className="flex max-w-full sm:contents">
            <Select
              value={where}
              onValueChange={(next) => {
                setWhere(next ?? "server");
                // Owner is offered only for the whole server.
                if (next !== "server" && level === "owner") setLevel("collaborator");
              }}
            >
              <SelectTrigger
                size="xs"
                aria-label={gt("Where", { $context: "where a level is held" })}
              >
                <SelectValue>
                  {where === "server"
                    ? allOfServerLabel(server, messages)
                    : (projects.find((project) => project.id === where)?.title ??
                      gt("A project", { $context: "a project with no title" }))}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                <SelectItem hideIndicator value="server">
                  {allOfServerLabel(server, messages)}
                </SelectItem>
                {projects.map((project) => (
                  <SelectItem hideIndicator key={project.id} value={project.id}>
                    {project.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </span>
        </span>
        <span className="flex-1" />
        {warns ? null : buttons}
      </div>
      {/* The writing warning comes under the controls, before the button that lets them in. */}
      {warns ? (
        <>
          <WritingWarning name={name} change="invite" />
          <div className="flex justify-end">{buttons}</div>
        </>
      ) : null}
    </div>
  );
}

/** "grace@example.test · signed in 10 minutes ago": the email only when J5 Connect verified it. */
function RequestSummary({
  request,
  nowMs,
}: {
  readonly request: AccessRequest;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const age = formatRelativeTimeLabel(DateTime.formatIso(request.requestedAt), nowMs);
  return (
    <p className="truncate text-xs text-muted-foreground">
      {request.email === null ? null : <>{request.email} · </>}
      {gt("signed in {age}", {
        age,
        $context: "when someone waiting signed in; age is like '10m ago'",
      })}
    </p>
  );
}

/** "Waiting to be let in" at the top of People: only while someone is, with a count and no description. */
export function WaitingSection({
  environmentId,
  nowMs,
}: {
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const identity = useEnvironmentQuery(identityQuery(environmentId));
  const server = useServerLabel(environmentId);
  const requests = identity.data?.requests ?? [];
  if (requests.length === 0) return null;
  return (
    <SettingsSection
      title={gt("Waiting to be let in")}
      titleAction={<span className="text-xs text-muted-foreground">{requests.length}</span>}
    >
      {requests.map((request) => {
        const name = requestName(request);
        return (
          <div key={request.accountId} className={`${ITEM_ROW_CLASSNAME} flex items-start gap-2.5`}>
            <PersonAvatar personId={request.accountId} name={name} size="md" />
            {/* The name shares a line with the decision where there's room, and wraps above it. */}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 max-w-full sm:max-w-72">
                <h3 className="truncate text-sm font-medium text-foreground">
                  {name ?? gt("An account with no name", { $context: "a waiting account" })}
                </h3>
                <RequestSummary request={request} nowMs={nowMs} />
              </div>
              <div className="min-w-0 flex-1 basis-80">
                <RequestDecision environmentId={environmentId} server={server} request={request} />
              </div>
            </div>
          </div>
        );
      })}
    </SettingsSection>
  );
}

/**
 * The same requests in the Inbox, each an ordinary item: Soon, the usual labels and its title,
 * and opened, who signed in and the same decision (admin design, section 3).
 */
export function InboxAccessRequests({
  waiting,
  nowMs,
}: {
  readonly waiting: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly requests: ReadonlyArray<AccessRequest>;
  }>;
  readonly nowMs: number;
}) {
  const gt = useGT();
  if (waiting.length === 0) return null;
  return (
    <ol aria-label={gt("Waiting to be let in")} className="divide-y divide-border/70">
      {waiting.flatMap((entry) =>
        entry.requests.map((request) => (
          <InboxAccessRequest
            key={`${entry.environmentId}:${request.accountId}`}
            environmentId={entry.environmentId}
            request={request}
            nowMs={nowMs}
          />
        )),
      )}
    </ol>
  );
}

function InboxAccessRequest({
  environmentId,
  request,
  nowMs,
}: {
  readonly environmentId: EnvironmentId;
  readonly request: AccessRequest;
  readonly nowMs: number;
}) {
  const messages = useMessages();
  const server = useServerLabel(environmentId);
  const identity = useEnvironmentQuery(identityQuery(environmentId));
  const connect = identity.data?.connect ?? null;
  const host = connect === null ? null : connectHost(connect.issuer);
  const age = formatRelativeTimeLabel(DateTime.formatIso(request.requestedAt), nowMs);
  return (
    <li className="border-b border-border/70 last:border-b-0">
      <details className="group/details" open>
        <summary className="flex cursor-pointer list-none items-start gap-3 px-1 py-4 outline-hidden marker:hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:gap-4 [&::-webkit-details-marker]:hidden">
          <Badge className="mt-0.5" variant="warning">
            <span className="uppercase tracking-wide">
              <T context="urgency badge on an Inbox item: an answer is wanted soon">Soon</T>
            </span>
          </Badge>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground/80">J5</span>
              <span aria-hidden>·</span>
              <span className="truncate">{server}</span>
              <span aria-hidden>·</span>
              <span className="tabular-nums">{age}</span>
            </div>
            <h2 className="mt-1 break-words text-pretty text-base font-semibold leading-snug text-foreground">
              {accessRequestTitle({ name: requestName(request), server }, messages)}
            </h2>
          </div>
          <ChevronRightIcon
            aria-hidden
            className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open/details:rotate-90"
          />
        </summary>
        <div className="flex flex-col gap-3 px-1 pb-4">
          {host === null ? null : (
            <p className="text-sm text-muted-foreground">
              {accessRequestSignedInThrough({ host, email: request.email }, messages)}
            </p>
          )}
          <RequestDecision environmentId={environmentId} server={server} request={request} />
        </div>
      </details>
    </li>
  );
}

/**
 * The sign-in part of a People row's summary, on a server that is joined or has left (admin
 * design, section 4; J5 Connect AC73), only when it needs attention: no sign-in, or an account
 * that isn't confirmed. A working sign-in shows in the person's card and details. Only a joined
 * server's people can still add one ("yet").
 */
export function signInSummaryLabel(
  signIn:
    | (Pick<PersonSignIn, "email" | "name"> &
        Partial<Pick<PersonSignIn, "suspendedAt" | "lastConfirmedAt" | "signInNeededBy">>)
    | null,
  resolve: ReturnType<typeof useMessages>,
  joined = true,
): string | null {
  if (signIn === null)
    return joined
      ? resolve(msg("no sign-in yet", { $context: "a person with no account" }))
      : resolve(
          msg("no sign-in", {
            $context: "a person with no account, on a server that left J5 Connect",
          }),
        );
  if (signIn.suspendedAt != null) return notConfirmedLabel(signIn, resolve);
  return signIn.signInNeededBy === undefined
    ? null
    : resolve(
        msg("needs to sign in again", {
          $context: "a person whose account J5 Connect stopped accepting, in their People row",
        }),
      );
}

const notConfirmedLabel = (
  signIn: Partial<Pick<PersonSignIn, "suspendedAt" | "lastConfirmedAt">>,
  resolve: ReturnType<typeof useMessages>,
) =>
  resolve(
    msg("not confirmed since {date}", {
      $context: "an account J5 Connect has not confirmed lately",
      date: dayOf((signIn.lastConfirmedAt ?? signIn.suspendedAt)!),
    }),
  );

const dayOf = (at: DateTime.Utc) =>
  new Intl.DateTimeFormat(getActiveLocale(), { month: "long", day: "numeric" }).format(
    DateTime.toDateUtc(at),
  );

/**
 * Remove sign-in… for a person: asks first, saying who it signs out, then removes it. The row's
 * menu offers it, and a suspended person's Sign-in block.
 */
export function useRemoveSignIn(
  environmentId: EnvironmentId,
  person: Pick<PeopleEntry, "personId" | "name" | "you" | "signIn">,
) {
  const gt = useGT();
  const server = useServerLabel(environmentId);
  const change = changeRunner(environmentId);
  const removeSignIn = useAtomCommand(identityManage.removeSignIn, { reportFailure: false });
  // Removing your own sign-in from a device that got in with it signs this device out too.
  const thisDeviceSignedIn =
    useEnvironmentQuery(identityQuery(environmentId)).data?.thisDeviceSignedIn ?? false;
  const signIn = person.signIn;
  const name = person.name ?? gt("Someone without a name yet");

  return async () => {
    const account = signIn?.email ?? signIn?.name ?? null;
    const confirmed = await requestConfirmDialog(
      person.you ? gt("Remove your sign-in?") : gt("Remove {name}'s sign-in?", { name }),
      { variant: "destructive" },
      {
        confirmLabel: gt("Remove sign-in", { $context: "verb, confirms removing a sign-in" }),
        content: (
          <div className="flex flex-col gap-2 text-sm text-muted-foreground">
            <p>
              {account === null
                ? gt("This signs out every device that signed in with that account.")
                : gt("This signs out every device that signed in as {account}.", { account })}
            </p>
            <p>
              {person.you
                ? gt(
                    "You stay on {server} with the same levels, and devices paired by link keep working.",
                    { server },
                  )
                : gt(
                    "{name} stays on {server} with the same levels, and devices paired by link keep working.",
                    { name, server },
                  )}
            </p>
            <p>
              {gt(
                "If that account signs in again, it will be waiting to be let in, like any new account.",
              )}
            </p>
            {person.you && thisDeviceSignedIn ? (
              <Alert variant="warning">
                <AlertDescription>
                  <p>
                    <strong className="font-semibold">
                      {gt("This device signed in with it, so you'll be signed out too.")}
                    </strong>{" "}
                    {gt("To come back, sign in again and wait for an owner to let you in.")}
                  </p>
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        ),
      },
    );
    if (confirmed !== true) return;
    await change(
      person.you
        ? m(msg("Could not remove your sign-in"))
        : m(msg("Could not remove {name}'s sign-in", { name })),
      () => removeSignIn({ environmentId, input: { personId: person.personId } }),
    );
  };
}

/**
 * A People row's Sign-in, between Access and Devices (admin design, sections 4 to 6): the account,
 * its J5 Connect and when it was confirmed, or Add sign-in for the asker with none. A suspended
 * person's says why, with Remove sign-in… and Remove…, and on their own row Sign in again when it
 * was refused for good (J5 Connect AC193); anyone else's Remove sign-in… is in the row's menu.
 */
export function PersonSignInBlock({
  environmentId,
  person,
  host,
  issuer,
  nowMs,
  canManage,
  onRemovePerson,
}: {
  readonly environmentId: EnvironmentId;
  readonly person: Pick<PeopleEntry, "personId" | "name" | "you" | "signIn">;
  readonly host: string;
  readonly issuer: string;
  readonly nowMs: number;
  readonly canManage: boolean;
  readonly onRemovePerson: (() => void) | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const server = useServerLabel(environmentId);
  const remove = useRemoveSignIn(environmentId, person);
  const signIn = person.signIn;
  const name = person.name ?? gt("Someone without a name yet");

  return (
    <PersonDetail label={<T context="heading over a person's sign-in">Sign-in</T>}>
      {signIn === null ? (
        person.you ? (
          <AddSignIn environmentId={environmentId} host={host} issuer={issuer} />
        ) : (
          <p className="flex min-h-7 items-center text-xs text-muted-foreground">
            <T context="a person with no sign-in, under the Sign-in heading">None yet</T>
          </p>
        )
      ) : signIn.suspendedAt === null && signIn.signInNeededBy !== undefined ? (
        <SignInNeededDetail
          environmentId={environmentId}
          account={signIn.email ?? signIn.name}
          connect={{ host, issuer }}
          endsAt={signIn.signInNeededBy}
          nowMs={nowMs}
          name={person.you ? null : name}
        />
      ) : signIn.suspendedAt === null ? (
        // Padded, not centred, so the label stays beside the first line when this wraps.
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 py-1.5 text-xs">
          <span className="min-w-0 truncate text-foreground">
            {signIn.email ?? signIn.name ?? gt("An account with no name")}
          </span>
          <span className="text-muted-foreground">
            · {host} ·{" "}
            {signIn.lastConfirmedAt === null
              ? gt("not confirmed yet")
              : gt("confirmed {age}", {
                  age: formatRelativeTimeLabel(DateTime.formatIso(signIn.lastConfirmedAt), nowMs),
                  $context: "when J5 Connect last confirmed an account; age is like '2h ago'",
                })}
          </span>
        </p>
      ) : (
        <div className="flex flex-col gap-2 text-xs @min-[30rem]/person:pt-1.5">
          <p className="[overflow-wrap:anywhere]">
            <span className="text-foreground">
              {signIn.email ?? signIn.name ?? gt("An account with no name")}
            </span>
            <span className="text-muted-foreground"> · {notConfirmedLabel(signIn, messages)}</span>
          </p>
          <p className="text-muted-foreground">
            {gt("{name} can't reach {server} until {host} confirms this account again.", {
              name,
              server,
              host,
            })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {person.you && signIn.signInNeededBy !== undefined ? (
              <SignInAgainButton
                environmentId={environmentId}
                connect={{ host, issuer }}
                size="xs"
              />
            ) : null}
            <Button size="xs" variant="outline" disabled={!canManage} onClick={() => void remove()}>
              <T context="verb, opens the dialog that removes a sign-in">Remove sign-in…</T>
            </Button>
            {onRemovePerson === null ? null : (
              <Button
                size="xs"
                variant="destructive-outline"
                disabled={!canManage}
                onClick={onRemovePerson}
              >
                {gt("Remove {name}…", { name })}
              </Button>
            )}
          </div>
        </div>
      )}
    </PersonDetail>
  );
}

/**
 * The Sign-in on the asker's own row on a server they don't own: the account they sign in as,
 * which an owner removes, or Add sign-in.
 */
export function OwnSignInBlock({
  environmentId,
  connect,
  account,
  signInNeededBy,
}: {
  readonly environmentId: EnvironmentId;
  readonly connect: { readonly host: string; readonly issuer: string };
  readonly account: { readonly email: string | null; readonly name: string | null } | null;
  readonly signInNeededBy: DateTime.Utc | undefined;
}) {
  const gt = useGT();
  const nowMs = minuteMs(useNowMinute());
  return (
    <PersonDetail label={<T context="heading over a person's sign-in">Sign-in</T>}>
      {account === null ? (
        <AddSignIn environmentId={environmentId} host={connect.host} issuer={connect.issuer} />
      ) : signInNeededBy !== undefined ? (
        <SignInNeededDetail
          environmentId={environmentId}
          account={account.email ?? account.name}
          connect={connect}
          endsAt={signInNeededBy}
          nowMs={nowMs}
          name={null}
        />
      ) : (
        <p className="flex min-h-7 items-center gap-1.5 text-xs">
          <span className="min-w-0 truncate text-foreground">
            {account.email ?? account.name ?? gt("An account with no name")}
          </span>
          <span className="shrink-0 text-muted-foreground">· {connect.host}</span>
        </p>
      )}
    </PersonDetail>
  );
}

/**
 * Starts adding a sign-in to the asker, from a device they already use (J5 Connect AC50), which is
 * also how they sign in again to an account that needs it (AC187). `blocked` says why it can't
 * start here: no address to come back to over SSH or a relay, or one J5 Connect doesn't know.
 */
function useAddSignIn(
  environmentId: EnvironmentId,
  connect: { readonly host: string; readonly issuer: string },
  failed: string,
) {
  const gt = useGT();
  const servesPage = usePrimaryEnvironmentId() === environmentId;
  const returnAddress = useReturnAddress(environmentId);
  const unregistered = useRegisteredAt(returnAddress) === false;
  const start = useAtomCommand(identityManage.startAddSignIn, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const blocked = returnAddress === null ? "relay" : unregistered ? "unregistered" : null;

  const add = async () => {
    if (returnAddress === null || unregistered || busy) return;
    const tab = reserveTab(servesPage);
    // A blocked tab must not turn into leaving this page.
    if (tab === "blocked") {
      toastManager.add({
        type: "error",
        title: gt("Your browser blocked the sign-in tab. Allow pop-ups here and try again."),
      });
      return;
    }
    // Held from here, so a second click or Enter can't start another while this one runs.
    setBusy(true);
    if (!(await machineAllows(connect, gt))) {
      setBusy(false);
      return;
    }
    const result = await start({ environmentId, input: { returnAddress } });
    setBusy(false);
    if (result._tag === "Failure") {
      tab?.close();
      toastManager.add({
        type: "error",
        title: failed,
        description: refusalMessage(result as Parameters<typeof refusalMessage>[0], environmentId),
      });
      return;
    }
    await openSignIn(
      result.value.authorizationUrl,
      { failed: gt("Could not open the browser to sign in") },
      tab,
    );
  };

  return { blocked, busy, start: add } as const;
}

/**
 * An account the J5 Connect stopped accepting (J5 Connect AC192): when access ends, until it has,
 * and on the asker's own (`name` null) Sign in again (AC193).
 */
function SignInNeededDetail({
  environmentId,
  account,
  connect,
  endsAt,
  nowMs,
  name,
}: {
  readonly environmentId: EnvironmentId;
  readonly account: string | null;
  readonly connect: { readonly host: string; readonly issuer: string };
  readonly endsAt: DateTime.Utc;
  readonly nowMs: number;
  readonly name: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const server = useServerLabel(environmentId);
  const time = accessEndsTimeLabel(endsAt, nowMs, messages, locale);
  const ended = DateTime.toEpochMillis(endsAt) <= nowMs;
  return (
    <div className="flex flex-col gap-2 text-xs @min-[30rem]/person:pt-1.5">
      <p className="[overflow-wrap:anywhere]">
        <span className="text-foreground">{account ?? gt("An account with no name")}</span>
        <span className="text-muted-foreground">
          {" · "}
          {gt("{host} has stopped accepting this sign-in", { host: connect.host })}
        </span>
      </p>
      {ended ? null : (
        <p className="text-muted-foreground">
          {name === null
            ? gt(
                "You have until {time} to sign in again. After that, your devices can't reach {server} until you do.",
                { time, server },
              )
            : gt(
                "{name} has until {time} to sign in again. After that, they're suspended until they do.",
                { name, time },
              )}
        </p>
      )}
      {name === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <SignInAgainButton environmentId={environmentId} connect={connect} size="xs" />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Sign in again to the account the asker already has, while it needs a new sign-in (J5 Connect
 * AC187): added again as AC50 adds one, so it pairs nothing. Where it can't start, says where to.
 */
export function SignInAgainButton({
  environmentId,
  connect,
  size,
  end = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly connect: { readonly host: string; readonly issuer: string };
  readonly size: "xs" | "sm";
  /** Right-aligns the button; the sentence shown in its place stays at the start. */
  readonly end?: boolean;
}) {
  const gt = useGT();
  const server = useServerLabel(environmentId);
  const { blocked, busy, start } = useAddSignIn(
    environmentId,
    connect,
    gt("Could not start signing in again"),
  );
  if (blocked !== null) {
    return (
      <span className="text-muted-foreground">
        {gt("To sign in again, open {server} at its own address.", { server })}
      </span>
    );
  }
  const button = (
    <Button size={size} disabled={busy} onClick={() => void start()}>
      <LogInIcon className={size === "xs" ? "size-3" : "size-3.5"} />
      <T context="verb, signs the asker in again to the account they already have">Sign in again</T>
    </Button>
  );
  return end ? <div className="flex justify-end">{button}</div> : button;
}

/**
 * Someone already on the server adds a sign-in to themselves, from a device they already use
 * (J5 Connect AC50). No Owner takes part.
 */
function AddSignIn({
  environmentId,
  host,
  issuer,
}: {
  readonly environmentId: EnvironmentId;
  readonly host: string;
  readonly issuer: string;
}) {
  const gt = useGT();
  const server = useServerLabel(environmentId);
  const { blocked, busy, start } = useAddSignIn(
    environmentId,
    { host, issuer },
    gt("Could not start adding a sign-in"),
  );

  return (
    <div className="flex min-h-7 flex-wrap items-center gap-2 text-xs">
      <span className="min-w-0 flex-1 text-muted-foreground">
        {blocked === "relay"
          ? gt("To add a sign-in, open {server} at its own address, not over SSH or a relay.", {
              server,
            })
          : blocked === "unregistered"
            ? gt("To add a sign-in, open {server} at its own address.", { server })
            : gt("None yet. Add one to skip pairing links.", {
                $context: "the asker has no sign-in, beside the Add sign-in button",
              })}
      </span>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="xs"
              variant="outline"
              disabled={blocked !== null || busy}
              onClick={() => void start()}
            />
          }
        >
          <LogInIcon className="size-3" />
          <T context="verb, adds a sign-in to the person asking">Add sign-in</T>
        </TooltipTrigger>
        <TooltipPopup side="top">
          {gt("Sign in on your other devices with {host}, no pairing link needed.", { host })}
        </TooltipPopup>
      </Tooltip>
    </div>
  );
}

/**
 * Settings › People's Sign-in section on a joined server (admin design, section 1): who people
 * sign in with, how many do, and Leave….
 */
export function SignInSection({
  environmentId,
  people,
}: {
  readonly environmentId: EnvironmentId;
  /** `null` until People is read, so Leave never names an empty list it hasn't read. */
  readonly people: ReadonlyArray<PeopleEntry> | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const server = useServerLabel(environmentId);
  const identity = useEnvironmentQuery(identityQuery(environmentId));
  const connect = identity.data?.connect ?? null;
  const policy = identity.data?.policy ?? null;
  const leftByPolicy = identity.data?.leftByPolicy ?? null;
  return (
    <SettingsSection
      title={gt("Sign-in", { $context: "section about signing in with J5 Connect" })}
      {...(identity.data !== null && connect === null && policy?.kind !== "disabled"
        ? {
            description: gt("Let people sign in to {server} with an account.", { server }),
          }
        : {})}
    >
      {identity.data === null ? (
        <p className={ROW_NOTE_CLASSNAME}>
          {readFailureMessage(identity, environmentId, messages) ?? gt("Reading sign-in…")}
        </p>
      ) : connect === null ? (
        <>
          {leftByPolicy === null ? null : (
            <p className={ROW_NOTE_CLASSNAME}>
              {gt("{server} left {host} because your organization's policy doesn't allow it.", {
                server,
                host: leftByPolicy.host,
              })}
            </p>
          )}
          {policy?.kind === "disabled" ? (
            <p className={ROW_NOTE_CLASSNAME}>
              {gt(
                "Your organization turned off signing in through a J5 Connect. No one new can get into {server} until that changes.",
                { server },
              )}
            </p>
          ) : (
            <JoinRow
              environmentId={environmentId}
              refused={identity.data.joinRefused}
              locked={policy?.kind === "locked" ? policy : null}
            />
          )}
        </>
      ) : (
        <JoinedRow
          environmentId={environmentId}
          host={connectHost(connect.issuer)}
          people={people}
          waiting={identity.data.requests.length}
          thisDeviceSignedIn={identity.data.thisDeviceSignedIn}
          refused={identity.data.joinRefused}
          locked={policy?.kind === "locked" ? policy : null}
        />
      )}
    </SettingsSection>
  );
}

/** Why the J5 Connect an Owner signed in at to join didn't let them add the server (AC63). */
function joinRefusedText(
  gt: ReturnType<typeof useGT>,
  refused: { readonly host: string; readonly account: string | null },
) {
  return refused.account === null
    ? gt("{host} doesn't let that account add servers. Ask whoever runs it.", {
        host: refused.host,
      })
    : gt("{host} doesn't let {account} add servers. Ask whoever runs it.", {
        host: refused.host,
        account: refused.account,
      });
}

/**
 * Joining a J5 Connect by signing in there (admin design, section 1): one field and one button.
 * The server registers itself, and the owner's account becomes their sign-in.
 */
function JoinRow({
  environmentId,
  refused,
  locked,
  confirmLeaving,
}: {
  readonly environmentId: EnvironmentId;
  readonly refused: { readonly host: string; readonly account: string | null } | null;
  /** The company J5 Connect a managed policy locks the server to, with no field (AC46). */
  readonly locked: { readonly issuer: string; readonly host: string } | null;
  /** On a joined server: the leave warning a switch confirms first (AC66). */
  readonly confirmLeaving?: (() => Promise<boolean>) | undefined;
}) {
  const gt = useGT();
  const server = useServerLabel(environmentId);
  const servesPage = usePrimaryEnvironmentId() === environmentId;
  const returnAddress = useReturnAddress(environmentId);
  const startJoin = useAtomCommand(identityManage.startJoin, { reportFailure: false });
  const canJoin = useAtomValue(identityManage.startJoin.permissionAtom(environmentId));
  // The address starts on the public J5 Connect when no company policy names one.
  const [address, setAddress] = useState(PUBLIC_J5_CONNECT_HOST);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const join = async () => {
    const typed = address.trim();
    if (returnAddress === null || busy || !canJoin || (locked === null && typed === "")) return;
    // Asked before the tab is reserved, so cancelling leaves no blank tab behind.
    if (confirmLeaving !== undefined) {
      setBusy(true);
      const confirmed = await confirmLeaving();
      setBusy(false);
      if (!confirmed) return;
    }
    const connect = joinConnect(typed, locked);
    const { issuer } = connect;
    const named = locked?.host ?? typed;
    const tab = reserveTab(servesPage);
    // A blocked tab must not turn into leaving this page.
    if (tab === "blocked") {
      toastManager.add({
        type: "error",
        title: gt("Your browser blocked the sign-in tab. Allow pop-ups here and try again."),
      });
      return;
    }
    // Held from here, so a second click or Enter can't start another while this one runs.
    setBusy(true);
    if (!(await machineAllows(connect, gt))) {
      setBusy(false);
      return;
    }
    setFailure(null);
    const result = await startJoin({ environmentId, input: { issuer, returnAddress } });
    setBusy(false);
    if (result._tag === "Failure") {
      tab?.close();
      const code = (squashAtomCommandFailure(result) as { readonly code?: unknown } | null)?.code;
      if (code === "J5ConnectUnreachableError" || code === "OidcError") {
        setFailure(
          gt("Couldn't reach a J5 Connect at {address}. Check the address and try again.", {
            address: named,
          }),
        );
      } else if (code === "J5ConnectPolicyRefusedError") {
        setFailure(refusalMessage(result as Parameters<typeof refusalMessage>[0], environmentId));
      } else {
        toastManager.add({
          type: "error",
          title: gt("Could not join {address}", { address: named }),
          description: refusalMessage(
            result as Parameters<typeof refusalMessage>[0],
            environmentId,
          ),
        });
      }
      return;
    }
    await openSignIn(
      result.value.authorizationUrl,
      { failed: gt("Could not open the browser to sign in") },
      tab,
    );
  };

  const problem =
    returnAddress === null
      ? gt("To join, open {server} at its own address, not over SSH or a relay.", { server })
      : failure !== null
        ? failure
        : refused === null
          ? null
          : joinRefusedText(gt, refused);

  return (
    <>
      <div className={`${ITEM_ROW_CLASSNAME} @container/join flex flex-col gap-1.5`}>
        <div className="flex flex-col gap-3 @min-[32rem]/join:flex-row @min-[32rem]/join:items-center">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">
              {locked === null ? (
                <T context="name of the service a server joins">J5 Connect</T>
              ) : (
                locked.host
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {locked === null
                ? gt("Use the public one, or enter your company's address.")
                : gt(
                    "Your organization only lets you connect to its J5 Connect. Sign in to it to join.",
                  )}
            </p>
          </div>
          {/* Breaks on the row's width, like upstream's SettingsRow: the settings dialog is narrower than the viewport. */}
          <div className="flex flex-wrap items-center gap-3 @min-[32rem]/join:shrink-0 @min-[32rem]/join:flex-nowrap">
            {locked === null ? (
              <div className="flex min-w-40 flex-1 @min-[32rem]/join:w-48 @min-[32rem]/join:flex-none">
                <Input
                  size="sm"
                  aria-label={gt("J5 Connect address")}
                  value={address}
                  disabled={returnAddress === null}
                  onChange={(event) => setAddress(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void join();
                  }}
                />
              </div>
            ) : null}
            <Button
              size="xs"
              disabled={
                !canJoin ||
                busy ||
                returnAddress === null ||
                (locked === null && address.trim() === "")
              }
              onClick={() => void join()}
            >
              <LogInIcon className="size-3" />
              <T context="verb, joins a J5 Connect by signing in there">Sign in to join</T>
            </Button>
          </div>
        </div>
        {problem === null ? null : (
          <p
            role="status"
            className={`text-xs wrap-anywhere ${returnAddress === null ? "text-muted-foreground" : "text-destructive"}`}
          >
            {problem}
          </p>
        )}
      </div>
      <p className={ROW_NOTE_CLASSNAME}>
        {gt("Whoever runs a J5 Connect can sign in as anyone on the servers that join it.")}
      </p>
    </>
  );
}

/**
 * What leaving the J5 Connect ends, named before an Owner leaves it or switches from it (AC7,
 * AC66): who is signed out, the waiting requests and open invitations that end.
 */
function LeaveWarningBody({
  server,
  signingIn,
  waiting,
  invitations,
  thisDeviceSignedIn,
}: {
  readonly server: string;
  readonly signingIn: ReadonlyArray<PeopleEntry>;
  readonly waiting: number;
  readonly invitations: number;
  readonly thisDeviceSignedIn: boolean;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-2 text-sm text-muted-foreground">
      {signingIn.length === 0 ? null : (
        <>
          <p>
            {gt(
              "These people sign in through it. Leaving signs out every device they signed in on.",
            )}
          </p>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {signingIn.map((person) => (
              <li
                key={person.personId}
                className="flex items-center gap-2 px-2.5 py-1.5 text-foreground"
              >
                <PersonAvatar personId={person.personId} name={person.name} size="xs" />
                <span className="min-w-0 truncate">
                  {person.name ?? gt("Someone without a name yet")}
                </span>
                {person.you ? (
                  <Badge variant="outline" size="sm">
                    <T context="badge, marks the signed-in person">you</T>
                  </Badge>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
      {waiting === 0 ? null : (
        <p>
          {gt(
            "{count, plural, one {{count} person is waiting to be let in, and their request ends.} other {{count} people are waiting to be let in, and their requests end.}}",
            { count: waiting },
          )}
        </p>
      )}
      {invitations === 0 ? null : (
        <p>
          {gt(
            "{count, plural, one {{count} invitation is still open, and it ends.} other {{count} invitations are still open, and they end.}}",
            { count: invitations },
          )}
        </p>
      )}
      <p>
        {gt(
          "Nobody is removed. Everyone keeps their levels on {server}. Anyone signed out can't get back in until {server} joins a J5 Connect again.",
          {
            server,
          },
        )}
      </p>
      {/* The device that leaves stays, as a plain owner device (AC7). */}
      {thisDeviceSignedIn ? (
        <Alert variant="info">
          <AlertDescription>
            <p>
              {gt(
                "This device stays connected, so you can join again from here. Your other signed-in devices are signed out.",
              )}
            </p>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function JoinedRow({
  environmentId,
  host,
  people,
  waiting,
  thisDeviceSignedIn,
  refused,
  locked,
}: {
  readonly environmentId: EnvironmentId;
  readonly host: string;
  readonly people: ReadonlyArray<PeopleEntry> | null;
  readonly waiting: number;
  readonly thisDeviceSignedIn: boolean;
  readonly refused: { readonly host: string; readonly account: string | null } | null;
  readonly locked: { readonly issuer: string; readonly host: string } | null;
}) {
  const gt = useGT();
  const server = useServerLabel(environmentId);
  const change = changeRunner(environmentId);
  const leave = useAtomCommand(identityManage.leave, { reportFailure: false });
  const canLeave = useAtomValue(identityManage.leave.permissionAtom(environmentId));
  const canJoin = useAtomValue(identityManage.startJoin.permissionAtom(environmentId));
  const [switching, setSwitching] = useState(false);
  const signingIn = (people ?? []).filter((person) => person.signIn !== null);
  // Leaving ends every invitation still open (AC7).
  const nowMs = minuteMs(useNowMinute());
  // `null` until read, so Leave never warns of no invitations it hasn't counted.
  const links = useEnvironmentQuery(linksQuery(environmentId)).data;
  const invitations = (links?.links ?? []).filter(
    (link) => link.signIn && linkInForce(link, nowMs),
  ).length;
  const warning = (
    <LeaveWarningBody
      server={server}
      signingIn={signingIn}
      waiting={waiting}
      invitations={invitations}
      thisDeviceSignedIn={thisDeviceSignedIn}
    />
  );
  const warningRead = people !== null && links !== null;

  const leaveConnect = async () => {
    const confirmed = await requestConfirmDialog(
      gt("Leave {host}?", { host }),
      { variant: "destructive" },
      {
        confirmLabel: gt("Leave", { $context: "verb, confirms leaving a J5 Connect" }),
        content: warning,
      },
    );
    if (confirmed !== true) return;
    await change(m(msg("Could not leave {host}", { host })), () =>
      leave({ environmentId, input: {} }),
    );
  };

  // Switching is leaving first, so it warns as Leave does (AC66).
  const confirmSwitch = async () =>
    (await requestConfirmDialog(
      gt("Leave {host} to switch?", { host }),
      { variant: "destructive" },
      {
        confirmLabel: gt("Switch", { $context: "verb, confirms switching to another J5 Connect" }),
        content: warning,
      },
    )) === true;

  return (
    <>
      {/* Breaks on the row's width, as JoinRow does: two buttons leave no room for the host. */}
      <div className={`${ITEM_ROW_CLASSNAME} @container/joined flex flex-col gap-1.5`}>
        <div className="flex flex-col gap-3 @min-[28rem]/joined:flex-row @min-[28rem]/joined:items-center">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">
              {gt("People sign in with {host}", { host })}
            </p>
            {people === null ? null : (
              <p className="truncate text-xs text-muted-foreground">
                {gt(
                  "{count, plural, one {{count} person signs in this way} other {{count} people sign in this way}}",
                  { count: signingIn.length },
                )}
              </p>
            )}
          </div>
          <div className="flex items-center justify-end gap-3">
            <Button
              size="xs"
              variant="outline"
              aria-expanded={switching}
              disabled={!canJoin || !warningRead}
              onClick={() => setSwitching((open) => !open)}
            >
              <T context="verb, opens the form that switches to another J5 Connect">Switch…</T>
            </Button>
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={!canLeave || !warningRead}
              onClick={() => void leaveConnect()}
            >
              <T context="verb, opens the dialog that leaves a J5 Connect">Leave…</T>
            </Button>
          </div>
        </div>
        {/* A switch the new J5 Connect refused comes back here, still joined (AC63). */}
        {switching || refused === null ? null : (
          <p role="status" className="text-xs wrap-anywhere text-destructive">
            {joinRefusedText(gt, refused)}
          </p>
        )}
      </div>
      {switching ? (
        <JoinRow
          environmentId={environmentId}
          refused={refused}
          locked={locked}
          confirmLeaving={confirmSwitch}
        />
      ) : null}
    </>
  );
}
