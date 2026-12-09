import {
  AddSignInOutcome,
  IdentityDescription,
  InvitationOutcome,
  J5_INVITATION_ACCOUNT_FRAGMENT,
  J5_INVITATION_OUTCOME_PARAM,
  J5_INVITATION_PERSON_FRAGMENT,
  J5_ADD_SIGN_IN_NAME_PARAM,
  J5_ADD_SIGN_IN_PARAM,
  J5_IDENTITY_SIGN_IN_PATH,
  J5_JOIN_OUTCOME_PARAM,
  J5_OPEN_APP_PAIRING_URL_FRAGMENT,
  J5_OPEN_APP_PARAM,
  J5_SIGN_IN_APP_PARAM,
  J5_SIGN_IN_CLIENT_PARAM,
  J5_SIGN_IN_DESKTOP_CLIENT,
  J5_SIGN_IN_OUTCOME_PARAM,
  J5_SIGN_IN_TICKET_FRAGMENT,
  type J5AppLinkScheme,
  SignInOutcome,
  type SignInRequestStatus,
  SignInRequestStatusJson,
  isJ5AppLinkScheme,
  appPairingLink,
  JoinOutcome,
} from "@t3tools/contracts/j5";
import { resolveRemotePairingTarget } from "@t3tools/shared/remote";
import * as Schema from "effect/Schema";

const decodeDescription = Schema.decodeUnknownOption(IdentityDescription);
const decodeRequestStatus = Schema.decodeUnknownOption(SignInRequestStatusJson);
const isOutcome = Schema.is(SignInOutcome);
const isAddSignInOutcome = Schema.is(AddSignInOutcome);
const isJoinOutcome = Schema.is(JoinOutcome);
const isInvitationOutcome = Schema.is(InvitationOutcome);

/** How joining a J5 Connect by signing in came back to the pairing page; `null` when it isn't. */
export function joinResultOf(href: string): JoinOutcome | null {
  const outcome = new URL(href).searchParams.get(J5_JOIN_OUTCOME_PARAM);
  return isJoinOutcome(outcome) ? outcome : null;
}

/**
 * What the pairing page names: the server's label, and the J5 Connect's host when the server
 * has joined one (`null` when it hasn't), with whether sign-in works at the address asked
 * (J5 Connect AC10). `null` for an answer that isn't a description.
 */
export function signInDescription(body: unknown): {
  readonly host: string | null;
  readonly issuer: string | null;
  readonly registered: boolean;
  readonly serverLabel: string;
} | null {
  const description = decodeDescription(body);
  return description._tag === "Some"
    ? {
        host: description.value.signIn?.host ?? null,
        issuer: description.value.signIn?.issuer ?? null,
        registered: description.value.signIn?.registered ?? true,
        serverLabel: description.value.serverLabel,
      }
    : null;
}

/** A request's standing as the server answered it; `null` for an answer that isn't one. */
export function requestStatusOf(body: unknown): SignInRequestStatus | null {
  const status = decodeRequestStatus(body);
  return status._tag === "Some" ? status.value : null;
}

/** The request ticket the sign-in's return left in the page's fragment; `null` for none. */
export function requestTicketOf(href: string): string | null {
  const ticket = new URLSearchParams(new URL(href).hash.slice(1)).get(J5_SIGN_IN_TICKET_FRAGMENT);
  return ticket === null || ticket === "" ? null : ticket;
}

/**
 * What the pairing page opens on. A server that offers no sign-in, or doesn't answer, gets the
 * token form, except that someone waiting has no token to type: they get a way to try again. At
 * an address the server didn't register, the page says to open it at its own (S9).
 */
export function pairingDoor(
  description: { readonly host: string | null; readonly registered: boolean } | null,
  href: string,
):
  | { readonly kind: "sign-in"; readonly host: string }
  | { readonly kind: "elsewhere" }
  | { readonly kind: "token" }
  | { readonly kind: "unreachable" } {
  if (description === null) {
    return requestTicketOf(href) === null ? { kind: "token" } : { kind: "unreachable" };
  }
  if (description.host === null) return { kind: "token" };
  return description.registered
    ? { kind: "sign-in", host: description.host }
    : { kind: "elsewhere" };
}

/**
 * Adding a sign-in to yourself, as it came back to the pairing page: added, the account is
 * already someone else's (and whose), or failed. `null` when the page isn't one.
 */
export function addSignInResultOf(
  href: string,
): { readonly outcome: AddSignInOutcome; readonly personName: string | null } | null {
  const params = new URL(href).searchParams;
  const outcome = params.get(J5_ADD_SIGN_IN_PARAM);
  return isAddSignInOutcome(outcome)
    ? { outcome, personName: params.get(J5_ADD_SIGN_IN_NAME_PARAM) }
    : null;
}

/**
 * A sign-in through an invitation that didn't end as a new person, from the pairing page's
 * address: how, with the account's email, or, for someone already here, the credential that pairs
 * the device and who they are, each from the fragment. `null` when the page isn't one.
 */
export function invitationResultOf(href: string): {
  readonly outcome: InvitationOutcome;
  readonly email: string | null;
  readonly personName: string | null;
  readonly credential: string | null;
} | null {
  const url = new URL(href);
  const outcome = url.searchParams.get(J5_INVITATION_OUTCOME_PARAM);
  if (!isInvitationOutcome(outcome)) return null;
  const fragment = new URLSearchParams(url.hash.slice(1));
  const read = (key: string) => {
    const value = fragment.get(key);
    return value === null || value === "" ? null : value;
  };
  return {
    outcome,
    email: read(J5_INVITATION_ACCOUNT_FRAGMENT),
    personName: read(J5_INVITATION_PERSON_FRAGMENT),
    credential: read("token"),
  };
}

/** What the J5 Connect's return said, from the pairing page's address; `null` for none. */
export function signInOutcomeOf(href: string): SignInOutcome | null {
  const value = new URL(href).searchParams.get(J5_SIGN_IN_OUTCOME_PARAM);
  return isOutcome(value) ? value : null;
}

/**
 * The app a sign-in was started from, named on the pairing page's address after it came back
 * without pairing, so the next try goes back to the app too; `null` for a browser's own.
 */
export function signInAppOf(href: string): J5AppLinkScheme | null {
  const value = new URL(href).searchParams.get(J5_SIGN_IN_APP_PARAM);
  return isJ5AppLinkScheme(value) ? value : null;
}

/** Whether the pairing page's sign-in was started by the desktop app, so a retry says so too. */
export function signInDesktopOf(href: string): boolean {
  return new URL(href).searchParams.get(J5_SIGN_IN_CLIENT_PARAM) === J5_SIGN_IN_DESKTOP_CLIENT;
}

/**
 * Where a browser or app starts signing in at a server. An app passes its own link scheme, so a
 * sign-in that pairs comes back to it; the desktop app also says it is one, so it comes back by
 * way of a page that shows the pairing link too.
 */
export function signInUrl(
  serverBase: string,
  appScheme: J5AppLinkScheme | null = null,
  desktop = false,
): string {
  const url = new URL(J5_IDENTITY_SIGN_IN_PATH, serverBase);
  if (appScheme !== null) url.searchParams.set(J5_SIGN_IN_APP_PARAM, appScheme);
  if (appScheme !== null && desktop) {
    url.searchParams.set(J5_SIGN_IN_CLIENT_PARAM, J5_SIGN_IN_DESKTOP_CLIENT);
  }
  return url.toString();
}

/** Whether `/pair` is a desktop sign-in's page back to the app, read from the query alone. */
export const asksToOpenAppOf = (href: string) =>
  isJ5AppLinkScheme(new URL(href).searchParams.get(J5_OPEN_APP_PARAM));

/**
 * The page a desktop app's sign-in lands on: the app's link to open, and the pairing link it
 * carries, to paste if the browser won't open the app. `null` unless both are well-formed.
 */
export function appOpenOf(
  href: string,
): { readonly appLink: string; readonly pairingUrl: string } | null {
  const url = new URL(href);
  const scheme = url.searchParams.get(J5_OPEN_APP_PARAM);
  const pairingUrl = new URLSearchParams(url.hash.slice(1)).get(J5_OPEN_APP_PAIRING_URL_FRAGMENT);
  if (!isJ5AppLinkScheme(scheme) || pairingUrl === null) return null;
  try {
    const { protocol } = new URL(pairingUrl);
    if (protocol !== "http:" && protocol !== "https:") return null;
    const { httpBaseUrl } = resolveRemotePairingTarget({ pairingUrl });
    // Only the host must match: in dev, the server's `/pair` sends the page on to the web's port.
    if (new URL(httpBaseUrl).hostname !== url.hostname) return null;
  } catch {
    return null;
  }
  return { appLink: appPairingLink(scheme, pairingUrl), pairingUrl };
}

/**
 * The desktop app's own link scheme, read from the address its window is served from
 * (`j5code://app/`, `j5code-dev://app/`); `null` outside the desktop app.
 */
export function desktopAppScheme(protocol: string): J5AppLinkScheme | null {
  const scheme = protocol.endsWith(":") ? protocol.slice(0, -1) : protocol;
  return isJ5AppLinkScheme(scheme) ? scheme : null;
}

const LOOPBACK_OR_IP = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?$/i;

/**
 * A server's address from what a person typed into Add environment: upstream's own reading of a
 * host, which takes a name to HTTPS, except that this machine and an IP address stay plain HTTP,
 * as on a local network. `null` for nothing usable.
 */
export function serverBaseFromHost(typed: string): string | null {
  const host = typed.trim();
  if (host === "") return null;
  try {
    const written = LOOPBACK_OR_IP.test(host) ? `http://${host}` : host;
    // The code is never sent: only the address upstream reads from the host is kept.
    return new URL(
      resolveRemotePairingTarget({ host: written, pairingCode: "sign-in" }).httpBaseUrl,
    ).origin;
  } catch {
    return null;
  }
}

const httpOrigin = (address: string): string | null => {
  try {
    const url = new URL(address);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
};

/** Routes whose address is the server's own; an SSH tunnel's or a relay's is not. */
const DIRECT_ROUTES = new Set(["PrimaryConnectionTarget", "BearerConnectionTarget"]);

/**
 * The address a sign-in at a server comes back to, and that joining registers: the page's own
 * when that server serves the page over HTTP, otherwise the address this client reaches it at
 * directly, as the desktop app reaches its own server. None over SSH or a relay.
 */
export function joinAddresses(input: {
  readonly servesPage: boolean;
  readonly pageHref: string;
  readonly reachedAt: { readonly route: string; readonly httpBaseUrl: string } | null;
}): ReadonlyArray<string> {
  const page = input.servesPage ? httpOrigin(input.pageHref) : null;
  const address =
    page ??
    (input.reachedAt === null || !DIRECT_ROUTES.has(input.reachedAt.route)
      ? null
      : httpOrigin(input.reachedAt.httpBaseUrl));
  return address === null ? [] : [address];
}

/**
 * A sign-in an app started that came back without pairing, from the pairing page's address. A
 * browser already paired here still shows it, so the next try can go back to the app.
 */
export function appSignInRetryOf(
  href: string,
): { readonly outcome: SignInOutcome; readonly app: J5AppLinkScheme } | null {
  const outcome = signInOutcomeOf(href);
  const app = signInAppOf(href);
  return outcome === null || app === null ? null : { outcome, app };
}

/**
 * Whether the pairing page is a sign-in's return: its outcome, a waiting request's ticket, an
 * invitation's, a join's or an added sign-in's. Such a page shows what came back, not why the
 * browser's old session was refused (J5 Connect S36).
 */
export function isSignInReturn(href: string): boolean {
  return (
    signInOutcomeOf(href) !== null ||
    requestTicketOf(href) !== null ||
    invitationResultOf(href) !== null ||
    joinResultOf(href) !== null ||
    addSignInResultOf(href) !== null
  );
}
