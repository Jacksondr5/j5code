import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/rpc";

import { EnvironmentAuthorizationError } from "../auth.ts";
import { TrimmedNonEmptyString } from "../baseSchemas.ts";
import { J5ActionError } from "./actionError.ts";
import { HttpUrl, J5ConnectPolicy } from "./j5ConnectPolicy.ts";
import { PersonLevel, PersonScope } from "./levels.ts";

/**
 * Sign-in through the one J5 Connect a server trusts (artifacts/j5-connect/design.md, Identity).
 * Joining, leaving, and deciding who an account is are Owner actions; sign-in never makes a
 * person. These RPCs ride in the People group, so they need no seam in upstream's group.
 */
export const J5_IDENTITY_WS_METHODS = {
  /** The J5 Connect joined, which door the server offers, and the requests waiting. An Owner's. */
  getIdentity: "j5.identity.get",
  /** Starts joining a J5 Connect by signing in there: where the browser goes. */
  startJoin: "j5.identity.startJoin",
  /** Leaves the J5 Connect; the asking device stays, with no sign-in. */
  leave: "j5.identity.leave",
  /** Lets in an account that is no one yet, as a new person at a scope and level. */
  grant: "j5.identity.grant",
  decline: "j5.identity.decline",
  /** Takes a person's account away from them; the person stays, with what they reach. */
  removeSignIn: "j5.identity.removeSignIn",
  /** The J5 Connect and the asking person's own account, for anyone on the server. */
  getOwnSignIn: "j5.identity.getOwnSignIn",
  /** Starts a sign-in that adds its account to the asking person (J5 Connect AC50). */
  startAddSignIn: "j5.identity.startAddSignIn",
} as const;

/** Where a device starts signing in; it is sent on to the J5 Connect. Takes no sign-in. */
export const J5_IDENTITY_SIGN_IN_PATH = "/api/j5/identity/sign-in";
/** Where the J5 Connect sends the browser back. Each registered return address ends here. */
export const J5_IDENTITY_CALLBACK_PATH = "/api/j5/identity/callback";
/** Whether this server offers sign-in, for the pairing page. Takes no sign-in. */
export const J5_IDENTITY_DESCRIBE_PATH = "/api/j5/identity/describe";
/**
 * What a device is told when its person is suspended (J5 Connect AC31). Answers only the device
 * asking, with the sign-in that every other route refuses it.
 */
export const J5_IDENTITY_SUSPENSION_PATH = "/api/j5/identity/suspension";
/** The `j5 auth connect` commands, through a running server. */
export const J5_IDENTITY_CLI_JOIN_PATH = "/api/j5/identity/cli/join";
export const J5_IDENTITY_CLI_LEAVE_PATH = "/api/j5/identity/cli/leave";
export const J5_IDENTITY_CLI_RETURN_URLS_PATH = "/api/j5/identity/cli/return-urls";
export const J5_IDENTITY_CLI_LEAVE_WARNING_PATH = "/api/j5/identity/cli/leave-warning";

/**
 * What the callback tells the pairing page, as `j5-sign-in=<outcome>`. `waiting`, `declined` and
 * `ran-out` carry a request ticket in the fragment; `unnamed`, here and in every sign-in's
 * outcome, is an account with no name, verified email or username (People and access AC81). A
 * sign-in that pairs goes to `/pair#token=…` as a link does.
 */
export const SignInOutcome = Schema.Literals([
  "waiting",
  "declined",
  "ran-out",
  "unnamed",
  "failed",
]);
export type SignInOutcome = typeof SignInOutcome.Type;
export const J5_SIGN_IN_OUTCOME_PARAM = "j5-sign-in";
/** The fragment key, `#request=<ticket>`, kept out of the query so no log holds it. */
export const J5_SIGN_IN_TICKET_FRAGMENT = "request";
/** Where the pairing page reads its request with the ticket, and waits for an Owner. */
export const J5_IDENTITY_REQUEST_PATH = "/api/j5/identity/request";

export const SignInRequestQuery = Schema.Struct({
  ticket: TrimmedNonEmptyString,
  /** Hold the answer while the request waits, until an Owner decides or the server lets go. */
  wait: Schema.Boolean,
});
export type SignInRequestQuery = typeof SignInRequestQuery.Type;

/**
 * Where a request stands, for the page that holds its ticket. `let-in` is answered once, with the
 * device's way in: a credential the page exchanges as a link's, or the app's link. `ended` is a
 * ticket the server no longer knows: spent, or dropped when the server left its J5 Connect.
 */
export const SignInRequestStatus = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("waiting"), email: Schema.NullOr(Schema.String) }),
  Schema.Struct({
    kind: Schema.Literal("declined"),
    email: Schema.NullOr(Schema.String),
    askAgainAt: Schema.DateTimeUtc,
  }),
  Schema.Struct({
    kind: Schema.Literal("ran-out"),
    email: Schema.NullOr(Schema.String),
    requestedAt: Schema.DateTimeUtc,
  }),
  Schema.Struct({
    kind: Schema.Literal("let-in"),
    credential: Schema.String,
    appLink: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("ended") }),
]);
export type SignInRequestStatus = typeof SignInRequestStatus.Type;
export const SignInRequestStatusJson = Schema.toCodecJson(SignInRequestStatus);

/**
 * Where adding a sign-in to yourself comes back to, as `/pair?j5-add-sign-in=<outcome>`: added,
 * the account is already someone else's (named in `j5-add-sign-in-name`), gave no name, or it
 * failed.
 */
export const AddSignInOutcome = Schema.Literals(["added", "taken", "unnamed", "failed"]);
export type AddSignInOutcome = typeof AddSignInOutcome.Type;
export const J5_ADD_SIGN_IN_PARAM = "j5-add-sign-in";
export const J5_ADD_SIGN_IN_NAME_PARAM = "j5-add-sign-in-name";
/**
 * On the sign-in path, the desktop or mobile app's link scheme (`j5code`, `j5code-dev`), when the
 * app opened it in the system browser: a sign-in that pairs goes back to the app as a
 * `<scheme>://pair?pairingUrl=…` link, as a scanned pairing link would.
 */
export const J5_SIGN_IN_APP_PARAM = "app";

/** The J5 Code apps' link schemes, one per channel (scripts/lib/j5-branding.ts); no other. */
const J5_APP_LINK_SCHEMES = ["j5code", "j5code-dev", "j5code-preview"] as const;
export type J5AppLinkScheme = (typeof J5_APP_LINK_SCHEMES)[number];
export const isJ5AppLinkScheme = (value: string | null | undefined): value is J5AppLinkScheme =>
  (J5_APP_LINK_SCHEMES as ReadonlyArray<string | null | undefined>).includes(value);

/**
 * Where an invitation's page starts its sign-in (J5 Connect AC21, AC22): the token in the body,
 * answered with where the browser goes. Takes no sign-in: the invitation is what it trusts.
 */
export const J5_IDENTITY_INVITATION_SIGN_IN_PATH = "/api/j5/identity/invitation/sign-in";
/**
 * A sign-in through an invitation that didn't end where a new person's does, on `/pair` as
 * `j5-invitation=<outcome>`: it was already used, it ended, the account was someone already here
 * (`here`: the device pairs with `token` and is told who they are, by `person`), the account gave
 * no name, or the sign-in failed. `account` in the fragment is a used invitation's email.
 */
export const InvitationOutcome = Schema.Literals(["used", "ended", "here", "unnamed", "failed"]);
export type InvitationOutcome = typeof InvitationOutcome.Type;
export const J5_INVITATION_OUTCOME_PARAM = "j5-invitation";
export const J5_INVITATION_ACCOUNT_FRAGMENT = "account";
export const J5_INVITATION_PERSON_FRAGMENT = "person";

/** Where a join by signing in ends, on `/pair` as `j5-join=<outcome>`. */
export const JoinOutcome = Schema.Literals(["joined", "refused", "unnamed", "failed"]);
export type JoinOutcome = typeof JoinOutcome.Type;
export const J5_JOIN_OUTCOME_PARAM = "j5-join";
/** `j5 auth connect join` without a client: starts joining by signing in, through a running server. */
export const J5_IDENTITY_CLI_START_JOIN_PATH = "/api/j5/identity/cli/start-join";

export const IdentityDescription = Schema.Struct({
  /**
   * The J5 Connect's host, to name it on the button, and its issuer, which a managed client
   * checks against its own policy; `null` when the server joined none. `registered` says whether
   * the address the client asked at is one the server registered, the only kind sign-in works at.
   * Older servers leave it out, and clients offer sign-in there as before.
   */
  signIn: Schema.NullOr(
    Schema.Struct({
      host: Schema.String,
      issuer: Schema.String,
      registered: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  /** The server's label, which the page names it by before anyone is let in. */
  serverLabel: Schema.String,
});
export type IdentityDescription = typeof IdentityDescription.Type;

export const StartJoinRequest = Schema.Struct({
  issuer: HttpUrl,
  /**
   * The address this client reached the server at, which the browser comes back to; `null` over
   * a route with none, such as SSH or a relay, which the server refuses (J5 Connect AC6).
   */
  returnAddress: Schema.NullOr(HttpUrl),
  /** Other addresses of this server to register, beyond those it finds itself. */
  addresses: Schema.optionalKey(Schema.Array(HttpUrl)),
});
export type StartJoinRequest = typeof StartJoinRequest.Type;

/** What the CLI's `j5 auth connect join` sends: by signing in, or by hand with a client. */
export const JoinConnectRequest = Schema.Struct({
  issuer: HttpUrl,
  clientId: TrimmedNonEmptyString,
  clientSecret: TrimmedNonEmptyString,
  /**
   * Addresses this server is reached at beyond those it finds itself (its loopback, LAN and
   * tailnet addresses), such as the one the browser joining is at. Each gets a return address.
   */
  addresses: Schema.optionalKey(Schema.Array(HttpUrl)),
});
export type JoinConnectRequest = typeof JoinConnectRequest.Type;

export const ReturnUrlsRequest = Schema.Struct({
  addresses: Schema.optionalKey(Schema.Array(HttpUrl)),
});
export type ReturnUrlsRequest = typeof ReturnUrlsRequest.Type;

export const ReturnUrls = Schema.Struct({ returnUrls: Schema.Array(Schema.String) });
export type ReturnUrls = typeof ReturnUrls.Type;

export const JoinedConnect = Schema.Struct({
  issuer: Schema.String,
  clientId: Schema.String,
  returnUrls: Schema.Array(Schema.String),
  joinedAt: Schema.DateTimeUtc,
});
export type JoinedConnect = typeof JoinedConnect.Type;
/** How the `j5 auth connect join` route sends `JoinedConnect`, and the CLI reads it. */
export const JoinedConnectJson = Schema.toCodecJson(JoinedConnect);

/**
 * What leaving the J5 Connect this server is joined to would end, for the CLI to warn of before
 * it leaves or switches (AC7, AC66). `null` on a server joined to none.
 */
export const LeaveWarning = Schema.Struct({
  warning: Schema.NullOr(
    Schema.Struct({
      host: Schema.String,
      issuer: Schema.String,
      clientId: Schema.String,
      signedOut: Schema.Array(
        Schema.Struct({ name: Schema.NullOr(Schema.String), email: Schema.NullOr(Schema.String) }),
      ),
      waiting: Schema.Number,
      invitations: Schema.Number,
    }),
  ),
});
export type LeaveWarning = typeof LeaveWarning.Type;

export const AccessRequest = Schema.Struct({
  accountId: Schema.String,
  email: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
  requestedAt: Schema.DateTimeUtc,
});
export type AccessRequest = typeof AccessRequest.Type;

/**
 * The one way a server adds someone, by its state (admin design, "One door"): links while it is
 * joined to no J5 Connect, invitations once it is.
 */
export const IdentityDoor = Schema.Literals(["links", "invitations"]);
export type IdentityDoor = typeof IdentityDoor.Type;

export const IdentityState = Schema.Struct({
  connect: Schema.NullOr(JoinedConnect),
  door: IdentityDoor,
  requests: Schema.Array(AccessRequest),
  /**
   * The last join a J5 Connect refused, until the next join starts: its host, and the account
   * it named (its verified email, else its name).
   */
  joinRefused: Schema.NullOr(
    Schema.Struct({ host: Schema.String, account: Schema.NullOr(Schema.String) }),
  ),
  /** Whether the asking device got in by signing in, or was paired from one that did. */
  thisDeviceSignedIn: Schema.Boolean,
  policy: J5ConnectPolicy,
  /** The J5 Connect this server left at startup because the policy no longer allows it (AC49). */
  leftByPolicy: Schema.NullOr(Schema.Struct({ host: Schema.String, leftAt: Schema.DateTimeUtc })),
  /** Whether this server has ever left a J5 Connect (AC73). Optional for older servers. */
  left: Schema.optionalKey(Schema.Boolean),
});
export type IdentityState = typeof IdentityState.Type;

/** The account a person signs in as, as the J5 Connect named it. */
export const SignInAccount = Schema.Struct({
  /** Only an email the J5 Connect verified. */
  email: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
});
export type SignInAccount = typeof SignInAccount.Type;

export const OwnSignIn = Schema.Struct({
  /** The J5 Connect the server joined, by host and issuer; `null` when it joined none. */
  connect: Schema.NullOr(Schema.Struct({ host: Schema.String, issuer: Schema.String })),
  account: Schema.NullOr(SignInAccount),
  /**
   * When the asker's access ends, or ended, while their account needs a new sign-in (J5 Connect
   * AC193). Absent otherwise, and from older servers.
   */
  signInNeededBy: Schema.optionalKey(Schema.DateTimeUtc),
  /** Whether this server has ever left a J5 Connect (AC73). Optional for older servers. */
  left: Schema.optionalKey(Schema.Boolean),
});
export type OwnSignIn = typeof OwnSignIn.Type;

export const StartAddSignInRequest = Schema.Struct({
  /** The address this client reached the server at, which the sign-in comes back to. */
  returnAddress: HttpUrl,
});
export type StartAddSignInRequest = typeof StartAddSignInRequest.Type;

export const AccountIdRequest = Schema.Struct({ accountId: TrimmedNonEmptyString });
export type AccountIdRequest = typeof AccountIdRequest.Type;

export const GrantAccountRequest = Schema.Struct({
  accountId: TrimmedNonEmptyString,
  /** Ignored: the account names the person (People and access AC54). Older clients send one. */
  name: Schema.optionalKey(Schema.String),
  scope: PersonScope,
  level: PersonLevel,
});
export type GrantAccountRequest = typeof GrantAccountRequest.Type;

export const RemoveSignInRequest = Schema.Struct({ personId: TrimmedNonEmptyString });
export type RemoveSignInRequest = typeof RemoveSignInRequest.Type;

/** A person suspended because their J5 Connect has not confirmed their account for a day. */
export const SuspendedPerson = Schema.Struct({
  personId: Schema.String,
  personName: Schema.NullOr(Schema.String),
  /** Shown only when the J5 Connect verified it. */
  email: Schema.NullOr(Schema.String),
  /** "Not confirmed since": `null` for an account never confirmed. */
  lastConfirmedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type SuspendedPerson = typeof SuspendedPerson.Type;

export const SuspendedPeople = Schema.Struct({
  /** The J5 Connect's host; `null` once the server has left it. */
  host: Schema.NullOr(Schema.String),
  people: Schema.Array(SuspendedPerson),
});
export type SuspendedPeople = typeof SuspendedPeople.Type;

/** Someone whose account the J5 Connect stopped accepting, so only a new sign-in confirms it. */
export const SignInNeededPerson = Schema.Struct({
  personId: Schema.String,
  personName: Schema.NullOr(Schema.String),
  /** Shown only when the J5 Connect verified it. */
  email: Schema.NullOr(Schema.String),
  /** When the person is suspended unless they sign in again first. */
  accessEndsAt: Schema.DateTimeUtc,
});
export type SignInNeededPerson = typeof SignInNeededPerson.Type;

/**
 * The accounts on this server that need a new sign-in (J5 Connect AC185, AC191): the asker's own,
 * for their Inbox item, and, for an Owner, everyone else's. No one suspended is listed.
 */
export const SignInsNeeded = Schema.Struct({
  /** The J5 Connect's host; `null` once the server has left it. */
  host: Schema.NullOr(Schema.String),
  /** The J5 Connect's issuer, which a desktop app's managed policy is asked about. */
  issuer: Schema.NullOr(Schema.String),
  you: Schema.NullOr(
    Schema.Struct({
      /** The account's verified email, or its name. */
      account: Schema.NullOr(Schema.String),
      accessEndsAt: Schema.DateTimeUtc,
      /** Whose devices on the server's own machine keep working (AC56). */
      firstOwner: Schema.Boolean,
    }),
  ),
  people: Schema.Array(SignInNeededPerson),
});
export type SignInsNeeded = typeof SignInsNeeded.Type;

/** The answer at `J5_IDENTITY_SUSPENSION_PATH`; `suspended` is `null` for a device not suspended. */
export const SuspensionAnswer = Schema.Struct({
  suspended: Schema.NullOr(
    Schema.Struct({
      /** The server's label, as upstream's public descriptor gives it. */
      server: Schema.String,
      host: Schema.NullOr(Schema.String),
      email: Schema.NullOr(Schema.String),
      lastConfirmedAt: Schema.NullOr(Schema.DateTimeUtc),
    }),
  ),
  /**
   * For a device the server signed out when it left a J5 Connect (AC72): the server's label and
   * that J5 Connect's host. Optional for older servers.
   */
  left: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ server: Schema.String, host: Schema.String })),
  ),
});
export type SuspensionAnswer = typeof SuspensionAnswer.Type;
export const SuspensionAnswerJson = Schema.toCodecJson(SuspensionAnswer);

const IdentityError = Schema.Union([J5ActionError, EnvironmentAuthorizationError]);
const Done = Schema.Struct({});

export const J5IdentityRpcGroup = RpcGroup.make(
  Rpc.make(J5_IDENTITY_WS_METHODS.getIdentity, {
    payload: Schema.Struct({}),
    success: IdentityState,
    error: IdentityError,
  }),
  Rpc.make(J5_IDENTITY_WS_METHODS.startJoin, {
    payload: StartJoinRequest,
    success: Schema.Struct({ authorizationUrl: Schema.String }),
    error: IdentityError,
  }),
  Rpc.make(J5_IDENTITY_WS_METHODS.leave, {
    payload: Schema.Struct({}),
    success: Done,
    error: IdentityError,
  }),
  Rpc.make(J5_IDENTITY_WS_METHODS.grant, {
    payload: GrantAccountRequest,
    success: Schema.Struct({ personId: Schema.String }),
    error: IdentityError,
  }),
  Rpc.make(J5_IDENTITY_WS_METHODS.decline, {
    payload: AccountIdRequest,
    success: Done,
    error: IdentityError,
  }),
  Rpc.make(J5_IDENTITY_WS_METHODS.removeSignIn, {
    payload: RemoveSignInRequest,
    success: Done,
    error: IdentityError,
  }),
  Rpc.make(J5_IDENTITY_WS_METHODS.getOwnSignIn, {
    payload: Schema.Struct({}),
    success: OwnSignIn,
    error: IdentityError,
  }),
  Rpc.make(J5_IDENTITY_WS_METHODS.startAddSignIn, {
    payload: StartAddSignInRequest,
    success: Schema.Struct({ authorizationUrl: Schema.String }),
    error: IdentityError,
  }),
);
