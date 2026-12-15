// @effect-diagnostics nodeBuiltinImport:off - account ids, and the addresses a CLI join finds.
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";

import type { AuthSessionId } from "@t3tools/contracts";
import {
  type AccessRequest,
  allowsJ5Connect,
  type IdentityDescription,
  type IdentityState,
  J5_IDENTITY_CALLBACK_PATH,
  type J5AppLinkScheme,
  j5ConnectPolicyOf,
  type JoinedConnect,
  type LeaveWarning,
  type OwnSignIn,
  isJ5AppLinkScheme,
  type PersonLevel,
  type PersonScope,
  type SignInRequestStatus,
  type SignInsNeeded,
  type SuspendedPeople,
  type SuspensionAnswer,
} from "@t3tools/contracts/j5";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as PairingGrantStore from "../../auth/PairingGrantStore.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as DirectEndpoints from "../../environment/DirectEndpoints.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { ParticipantId } from "../a2a/contracts.ts";
import * as ReadChanges from "../a2a/ReadChanges.ts";
import { Access } from "../sharing/Access.ts";
import {
  InvitationEndedError,
  InvitationUsedError,
  mintPairingCredential,
  recordLinkJoin,
  requireScope,
  spendLink,
  toScope,
} from "../sharing/Links.ts";
import { PairingIntents } from "../sharing/PairingIntents.ts";
import { PersonAccess, type SessionIdentity } from "../sharing/PersonAccess.ts";
import { accountName } from "../sharing/personNames.ts";
import { j5AnalyticsRecorder } from "../analytics/recorder.ts";
import {
  callbackErrorReason,
  connectKind,
  failureReason,
  REFUSED_OUTCOMES,
  type SignInStage,
} from "./connectAnalytics.ts";
import * as Oidc from "./Oidc.ts";
import * as Registration from "./Registration.ts";
import { accessEndsAt, CONFIRMATION_LAPSE, sessionSuspension } from "./suspension.ts";

/**
 * Sign-in through the one J5 Connect a server trusts. A good sign-in mints a J5 link's pairing
 * credential; sign-in never makes a person. Refresh can't tell a disabled account from an outage
 * (Dex answers both alike), so only a day without a confirmation suspends an account's person.
 */

export class IdentityNotJoinedError extends Schema.TaggedError<IdentityNotJoinedError>()(
  "IdentityNotJoinedError",
  {},
) {
  override get message(): string {
    return "This server trusts no J5 Connect. An owner joins one with `j5 auth connect join` or in Settings.";
  }
}

/** The managed policy allows no J5 Connect, or another one than this (register D52). */
export class J5ConnectPolicyRefusedError extends Schema.TaggedError<J5ConnectPolicyRefusedError>()(
  "J5ConnectPolicyRefusedError",
  { organization: Schema.String, issuer: Schema.String, allowed: Schema.NullOr(Schema.String) },
) {
  override get message(): string {
    // The full issuers, since they must match exactly: a trailing slash is a different issuer.
    return this.allowed === null
      ? `${this.organization}'s policy turned off J5 Connect.`
      : `${this.organization}'s policy allows only the J5 Connect at ${this.allowed}, not ${this.issuer}.`;
  }
}

export class ClientSecretRefusedError extends Schema.TaggedError<ClientSecretRefusedError>()(
  "ClientSecretRefusedError",
  { clientId: Schema.String },
) {
  override get message(): string {
    return `J5 Connect refused the secret for client ${this.clientId}. Check the client id and secret its operator registered.`;
  }
}

/** Some of this server's addresses are not registered with the J5 Connect, so nothing changed. */
export class ReturnUrlsNotRegisteredError extends Schema.TaggedError<ReturnUrlsNotRegisteredError>()(
  "ReturnUrlsNotRegisteredError",
  {
    clientId: Schema.String,
    toRegister: Schema.Array(Schema.String),
    missing: Schema.Array(Schema.String),
  },
) {
  override get message(): string {
    return [
      `J5 Connect would not send a browser back to ${String(this.missing.length)} of this server's addresses. Have its operator register these redirect URIs for client ${this.clientId}, then join again:`,
      ...this.toRegister.map((url) => `  ${url}`),
    ].join("\n");
  }
}

/** A join asked for over a route with no address to come back to, such as SSH (AC6). */
export class JoinNeedsAddressError extends Schema.TaggedError<JoinNeedsAddressError>()(
  "JoinNeedsAddressError",
  {},
) {
  override get message(): string {
    return "Open this server at its own address to join a J5 Connect.";
  }
}

/** The person who started a join is no longer an Owner of the whole server. */
export class JoinerNotOwnerError extends Schema.TaggedError<JoinerNotOwnerError>()(
  "JoinerNotOwnerError",
  {},
) {
  override get message(): string {
    return "Only an owner of this server can finish joining a J5 Connect.";
  }
}

/** No J5 Connect that registers servers answered at the address given. */
export class J5ConnectUnreachableError extends Schema.TaggedError<J5ConnectUnreachableError>()(
  "J5ConnectUnreachableError",
  { issuer: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `Couldn't reach a J5 Connect at ${this.issuer}.`;
  }
}

/** A sign-in started from an address the J5 Connect was not told about at join. */
export class AddressNotRegisteredError extends Schema.TaggedError<AddressNotRegisteredError>()(
  "AddressNotRegisteredError",
  { origin: Schema.String },
) {
  override get message(): string {
    return `Sign-in isn't set up for ${this.origin}. Open this server at an address an owner registered when joining J5 Connect, or join again from this one.`;
  }
}

/** A sign-in refused because the account gave no name, verified email or username (AC81). */
export class AccountUnnamedError extends Schema.TaggedError<AccountUnnamedError>()(
  "AccountUnnamedError",
  {},
) {
  override get message(): string {
    return "J5 Connect gave no name for this account.";
  }
}

/** The sign-in's state was never issued here, was used, or is more than ten minutes old. */
export class SignInExpiredError extends Schema.TaggedError<SignInExpiredError>()(
  "SignInExpiredError",
  {},
) {
  override get message(): string {
    return "This sign-in expired or was already used. Start it again.";
  }
}

/** The J5 Connect sent the browser back to another address than the sign-in started at. */
export class SignInElsewhereError extends Schema.TaggedError<SignInElsewhereError>()(
  "SignInElsewhereError",
  {},
) {
  override get message(): string {
    return "This sign-in came back to a different address than it started at. Start it again.";
  }
}

export class AccountNotFoundError extends Schema.TaggedError<AccountNotFoundError>()(
  "AccountNotFoundError",
  { accountId: Schema.String },
) {
  override get message(): string {
    return "That account isn't waiting to be let in: it was decided, it expired, or it signed in elsewhere.";
  }
}

export class PersonAlreadyBoundError extends Schema.TaggedError<PersonAlreadyBoundError>()(
  "PersonAlreadyBoundError",
  { personName: Schema.NullOr(Schema.String) },
) {
  override get message(): string {
    return `${this.personName ?? "That person"} already signs in with an account here. Remove that sign-in first.`;
  }
}

export class NoPersonError extends Schema.TaggedError<NoPersonError>()("NoPersonError", {}) {
  override get message(): string {
    return "This device is no one's on this server.";
  }
}

export class PersonNotBoundError extends Schema.TaggedError<PersonNotBoundError>()(
  "PersonNotBoundError",
  {},
) {
  override get message(): string {
    return "That person has no J5 Connect account here.";
  }
}

/** Some sign-in sessions could not be ended; they are named so an Owner can end them by hand. */
export class SignInSessionsLiveError extends Schema.TaggedError<SignInSessionsLiveError>()(
  "SignInSessionsLiveError",
  { sessionIds: Schema.Array(Schema.String), cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `Sign-in was ended, but these sessions are still live: ${this.sessionIds.join(", ")}. End each one by hand in Sharing & access.`;
  }
}

export class IdentityStorageError extends Schema.TaggedError<IdentityStorageError>()(
  "IdentityStorageError",
  { operation: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `Could not ${this.operation}.`;
  }
}

/** What a finished sign-in tells the device. */
export type SignInOutcome =
  | {
      readonly kind: "pair";
      readonly credential: string;
      /** For a sign-in an app started: the `<scheme>://pair` link that takes it back there. */
      readonly appLink: string | null;
    }
  /**
   * A request: the app that started it, when one did, so the device's next try goes back there
   * too, and the ticket the page reads the request with.
   */
  | {
      readonly kind: "waiting" | "declined" | "ran-out";
      readonly appScheme: J5AppLinkScheme | null;
      readonly ticket: string;
    }
  /**
   * Adding a sign-in to someone already here: added, refused as another person's account, or
   * failed (the person left, or has another account already).
   */
  | { readonly kind: "added" | "add-failed" }
  | { readonly kind: "taken"; readonly personName: string | null }
  /** The joining owner signed in with the server's new client (J5 Connect AC3). */
  | { readonly kind: "joined" }
  /**
   * A sign-in through an invitation that didn't pair (J5 Connect AC21, AC103): already used by
   * another account, or ended.
   */
  | { readonly kind: "invitation-used"; readonly email: string | null }
  | { readonly kind: "invitation-ended" }
  /**
   * Someone already here signed in with an invitation: the device pairs as them with the
   * credential, and is told who they are (J5 Connect AC171, AC172).
   */
  | {
      readonly kind: "invitation-here";
      readonly credential: string;
      readonly personName: string | null;
    };

/**
 * Where a join goes once its registration is claimed: on to sign the joining owner in with the
 * new client, joined with no one to sign in, or refused by the J5 Connect's policy.
 */
export type JoinStep =
  | { readonly kind: "sign-in"; readonly url: string }
  | { readonly kind: "joined" }
  | { readonly kind: "refused" };

export class AppSchemeRefusedError extends Schema.TaggedError<AppSchemeRefusedError>()(
  "AppSchemeRefusedError",
  {},
) {
  override get message(): string {
    return "A sign-in goes back only to the J5 Code app.";
  }
}

/** The sign-ins that leave who is here, and what anyone waits on, as they were. */
const UNCHANGED_BY: ReadonlySet<SignInOutcome["kind"]> = new Set([
  "declined",
  "taken",
  "add-failed",
  "invitation-used",
  "invitation-ended",
]);

/** The sign-ins that lift the suspension of the person whose account signed in (AC137). */
const LIFTED_BY: ReadonlySet<SignInOutcome["kind"]> = new Set([
  "pair",
  "invitation-here",
  "added",
  "joined",
]);

const CLIENT_SECRET_NAME = "j5-connect-client-secret";
const SIGN_IN_LIFETIME = Duration.minutes(10);
/**
 * A request is shown to Owners this long, and then runs out. A declined one can't ask again for
 * as long again; one that ran out asks afresh at its next sign-in.
 */
const REQUEST_LIFETIME = Duration.days(7);
/** How long a waiting page's request holds before the page asks again. */
const REQUEST_HOLD = Duration.seconds(25);
const CONFIRMATION_INTERVAL = Duration.hours(1);
/** A day of hourly passes: past this many with no answer, J5 Connect counts as gone. */
const PASSES_IN_A_LAPSE =
  Duration.toMillis(CONFIRMATION_LAPSE) / Duration.toMillis(CONFIRMATION_INTERVAL);
/** Refreshes run side by side, each bounded on its own, so one slow account holds up none. */
const REFRESH_CONCURRENCY = 4;

const StoredUrls = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeUrls = Schema.decodeUnknownOption(StoredUrls);
const encodeUrls = Schema.encodeSync(StoredUrls);
const isSqlError = Schema.is(SqlError.SqlError);

/** What recording a sign-in can fail with, past storage: naming its person, or an invitation. */
type SignInFailure =
  | Effect.Error<ReturnType<PersonAccess["Service"]["createPerson"]>>
  | Effect.Error<ReturnType<PersonAccess["Service"]["setName"]>>
  | Effect.Error<ReturnType<Access["Service"]["setLevel"]>>
  | Effect.Error<ReturnType<typeof spendLink>>
  | Effect.Error<ReturnType<typeof recordLinkJoin>>
  | Effect.Error<ReturnType<typeof mintPairingCredential>>
  | AccountUnnamedError;

type ChangeFailure =
  | IdentityStorageError
  | SignInSessionsLiveError
  | Effect.Error<ReturnType<Access["Service"]["endMcpApprovals"]>>;

export class Identity extends Context.Service<
  Identity,
  {
    /** Whether this server offers sign-in at `origin`, the address a client asked at. */
    readonly describe: (
      origin: string,
    ) => Effect.Effect<Pick<IdentityDescription, "signIn">, IdentityStorageError>;
    /**
     * The J5 Connect joined, the door and the requests waiting, for Owners, and whether the
     * asking device's session came from sign-in.
     */
    readonly state: (
      sessionId: AuthSessionId | null,
    ) => Effect.Effect<IdentityState, IdentityStorageError>;
    /**
     * The return addresses a J5 Connect's operator registers for this server before it joins:
     * one per address it finds itself, and per one of `addresses`.
     */
    readonly returnUrls: (addresses: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>;
    /**
     * Trusts a J5 Connect, after checking its client's secret and that it sends browsers back to
     * every address of this server: those it finds, and any `addresses` given. Joining another
     * J5 Connect leaves this one first; joining the same one again keeps its bindings.
     */
    readonly join: (input: {
      readonly issuer: string;
      readonly clientId: string;
      readonly clientSecret: string;
      readonly addresses: ReadonlyArray<string>;
    }) => Effect.Effect<
      JoinedConnect,
      | J5ConnectPolicyRefusedError
      | Oidc.OidcError
      | ClientSecretRefusedError
      | ReturnUrlsNotRegisteredError
      | ChangeFailure
      | ServerSecretStore.SecretStoreError
    >;
    /**
     * Starts joining a J5 Connect by its owner signing in there (J5 Connect AC2): registers this
     * server, with every address of it, to come back to `returnAddress`, the address the
     * owner's browser is at. Where the browser goes next. `personId` is the joining owner, whose
     * account becomes their sign-in (AC3).
     */
    readonly startJoin: (input: {
      readonly issuer: string;
      readonly returnAddress: string | null;
      readonly addresses: ReadonlyArray<string>;
      readonly personId: string | null;
      /** The asking device, which stays connected if the join leaves another J5 Connect. */
      readonly sessionId: AuthSessionId | null;
    }) => Effect.Effect<
      string,
      | J5ConnectPolicyRefusedError
      | JoinNeedsAddressError
      | J5ConnectUnreachableError
      | Oidc.OidcError
      | IdentityStorageError
    >;
    /**
     * Finishes a join the J5 Connect sent back to `origin`: claims the registration, and when the
     * account was allowed, joins and signs the joining owner in with the new client.
     */
    readonly completeJoin: (input: {
      readonly registrationId: string;
      readonly state: string;
      readonly origin: string;
    }) => Effect.Effect<
      JoinStep,
      | IdentityNotJoinedError
      | JoinerNotOwnerError
      | IdentityStorageError
      | AddressNotRegisteredError
      | SignInExpiredError
      | Registration.RegistrationError
      | J5ConnectPolicyRefusedError
      | Oidc.OidcError
      | ClientSecretRefusedError
      | ReturnUrlsNotRegisteredError
      | ChangeFailure
      | ServerSecretStore.SecretStoreError
    >;
    /**
     * Clears every binding and request, and ends every session that came from sign-in, except
     * `keep`'s: the device an Owner left from stays, no longer tied to a sign-in (AC7).
     */
    readonly leave: (
      keep: AuthSessionId | null,
    ) => Effect.Effect<void, ChangeFailure | ServerSecretStore.SecretStoreError>;
    /** Who and what a leave with no device kept would end, for the CLI's warning (AC7, AC66). */
    readonly leaveWarning: Effect.Effect<LeaveWarning, IdentityStorageError>;
    /**
     * Leaves the J5 Connect this server is joined to when the managed policy no longer allows it,
     * keeping no session, and records which one so Settings can say why (AC49). On a server joined
     * to none it ends what a leave that stopped part way left. Run at startup.
     */
    readonly leaveAtStartup: Effect.Effect<
      void,
      ChangeFailure | ServerSecretStore.SecretStoreError
    >;
    /**
     * Where a browser at `origin` goes to sign in. With `appScheme`, the desktop or mobile app
     * started it in the system browser, and a sign-in that pairs goes back to that app.
     */
    readonly startSignIn: (input: {
      readonly origin: string;
      readonly appScheme: string | null;
    }) => Effect.Effect<
      string,
      | IdentityNotJoinedError
      | AddressNotRegisteredError
      | AppSchemeRefusedError
      | Oidc.OidcError
      | IdentityStorageError
    >;
    /**
     * What a sign-in still on its way back was for, so a failure goes back where it started;
     * `null` for one this server doesn't know.
     */
    readonly signInStarted: (state: string) => Effect.Effect<{
      readonly purpose: string;
      readonly appScheme: J5AppLinkScheme | null;
      /** Started from an invitation, whose page a failure goes back to. */
      readonly invitation: boolean;
    } | null>;
    /**
     * Ends a sign-in J5 Connect sent back with an OAuth `error` in place of a code, and counts it
     * once as failed there (AC53). A state this server doesn't hold, or a replay, counts nothing.
     */
    readonly signInReturnedError: (input: {
      readonly state: string;
      readonly origin: string;
      readonly error: string;
    }) => Effect.Effect<void>;
    /**
     * Where a browser at `origin` goes to sign in with an invitation (J5 Connect AC21, AC22).
     * One that no longer works is told apart as used or ended (AC23).
     */
    readonly startInvitationSignIn: (input: {
      readonly token: string;
      readonly origin: string;
    }) => Effect.Effect<
      string,
      | InvitationUsedError
      | InvitationEndedError
      | IdentityNotJoinedError
      | AddressNotRegisteredError
      | Oidc.OidcError
      | IdentityStorageError
    >;
    /** Finishes a sign-in the J5 Connect sent back to `origin`, the address it started at. */
    readonly completeSignIn: (input: {
      readonly state: string;
      readonly code: string;
      readonly origin: string;
    }) => Effect.Effect<
      SignInOutcome,
      | IdentityNotJoinedError
      | SignInExpiredError
      | SignInElsewhereError
      | Oidc.OidcError
      | IdentityStorageError
      | ServerSecretStore.SecretStoreError
      | SignInFailure
    >;
    /**
     * Lets in an account that is waiting, as a new person at a scope and level, named by the
     * account (People and access AC55).
     */
    readonly grant: (input: {
      readonly accountId: string;
      readonly scope: PersonScope;
      readonly level: PersonLevel;
    }) => Effect.Effect<
      ParticipantId,
      | AccountNotFoundError
      | AccountUnnamedError
      | IdentityStorageError
      | Effect.Error<ReturnType<PersonAccess["Service"]["createPerson"]>>
      | Effect.Error<ReturnType<Access["Service"]["setLevel"]>>
      | Effect.Error<ReturnType<typeof requireScope>>
    >;
    readonly decline: (
      accountId: string,
    ) => Effect.Effect<void, AccountNotFoundError | IdentityStorageError>;
    /**
     * Takes a person's account away from them, ending the sessions that came from its sign-in.
     * The person stays, with what they reach.
     */
    readonly removeSignIn: (
      personId: string,
    ) => Effect.Effect<void, PersonNotBoundError | ChangeFailure>;
    /** The J5 Connect joined and the asking person's own account. */
    readonly ownSignIn: (
      session: SessionIdentity,
    ) => Effect.Effect<OwnSignIn, NoPersonError | IdentityStorageError>;
    /**
     * Where a person goes to add a sign-in to themselves from a device they already use (J5
     * Connect AC50): a sign-in that, when it comes back, makes its account theirs.
     */
    readonly startAddSignIn: (input: {
      readonly session: SessionIdentity;
      readonly returnAddress: string;
    }) => Effect.Effect<
      string,
      | NoPersonError
      | PersonAlreadyBoundError
      | IdentityNotJoinedError
      | AddressNotRegisteredError
      | Oidc.OidcError
      | IdentityStorageError
    >;
    /**
     * Where the request a ticket was given for stands. A request let in is answered once, with
     * the device's way in. With `wait`, a request still waiting is held until an Owner decides or
     * a while passes, whichever is first.
     */
    readonly requestStatus: (input: {
      readonly ticket: string;
      readonly wait: boolean;
    }) => Effect.Effect<
      SignInRequestStatus,
      IdentityStorageError | Effect.Error<ReturnType<typeof mintPairingCredential>>
    >;
    /**
     * Refreshes every bound account through the J5 Connect, lifting the suspension of each it
     * confirms, then suspends the person of each not confirmed for a day, so long as J5 Connect
     * answered this pass or has not answered for a day of passes. Run each hour.
     */
    readonly confirmAll: Effect.Effect<void, IdentityStorageError>;
    /** Everyone suspended here but the first owner, for its Owners' Inbox item (Inbox AC28). */
    readonly suspended: Effect.Effect<SuspendedPeople, IdentityStorageError>;
    /**
     * The accounts J5 Connect stopped accepting, which only a new sign-in confirms (J5 Connect
     * AC185, AC191): `personId`'s own, and for an Owner everyone else's. No one suspended.
     */
    readonly signInsNeeded: (input: {
      readonly personId: string | null;
      readonly owner: boolean;
    }) => Effect.Effect<SignInsNeeded, IdentityStorageError>;
    /** What a device is told when its person is suspended; `null` when it isn't (AC31). */
    readonly suspensionOf: (
      session: SessionIdentity,
    ) => Effect.Effect<
      Omit<NonNullable<SuspensionAnswer["suspended"]>, "server"> | null,
      IdentityStorageError
    >;
    /** The J5 Connect a session's device was signed out of when the server left it (AC72). */
    readonly leftOf: (
      sessionId: AuthSessionId,
    ) => Effect.Effect<{ readonly host: string } | null, IdentityStorageError>;
  }
>()("t3/j5/identity/Identity") {}

interface ConnectRow {
  readonly issuer: string;
  readonly client_id: string;
  readonly return_urls_json: string;
  readonly joined_at: string;
}

interface InvitationRow {
  readonly link_id: string;
  readonly scope_kind: "server" | "project" | "thread";
  readonly scope_id: string;
  readonly level: PersonLevel;
  readonly use: "one" | "many";
  readonly offered_name: string | null;
  readonly used_at: string | null;
  readonly revoked_at: string | null;
  readonly expires_at: string;
}

interface AccountRow {
  readonly account_id: string;
  readonly issuer: string;
  readonly subject: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly username: string | null;
  readonly person_id: string | null;
  readonly person_removed: number | null;
  readonly refresh_token: string | null;
  readonly last_confirmed_at: string | null;
  readonly requested_at: string | null;
  readonly declined_at: string | null;
  readonly suspended_at: string | null;
}

const toConnect = (row: ConnectRow): JoinedConnect => ({
  issuer: row.issuer,
  clientId: row.client_id,
  returnUrls: Option.getOrElse(decodeUrls(row.return_urls_json), () => []),
  joinedAt: DateTime.makeUnsafe(row.joined_at),
});

const callbackUrl = (origin: string) => `${origin}${J5_IDENTITY_CALLBACK_PATH}`;

/** Whether a sign-in can start at `origin`: J5 Connect returns only to an address registered. */
const registeredAt = (row: ConnectRow, origin: string) =>
  toConnect(row).returnUrls.includes(callbackUrl(origin));

/** Tickets are kept by their hash, so a read of the database can't collect anyone's way in. */
const hashTicket = (ticket: string) =>
  NodeCrypto.createHash("sha256").update(ticket).digest("base64url");

/** For a sign-in an app started: the `<scheme>://pair` link, the one a person would scan. */
const appLinkFor = (appScheme: J5AppLinkScheme | null, origin: string, credential: string) =>
  appScheme === null
    ? null
    : `${appScheme}://pair?${new URLSearchParams([
        ["pairingUrl", `${origin}/#token=${encodeURIComponent(credential)}`],
      ])}`;

const toDateTime = (iso: string | null) => (iso === null ? null : DateTime.makeUnsafe(iso));

const addIso = (iso: string, duration: Duration.Duration) =>
  DateTime.formatIso(
    DateTime.add(DateTime.makeUnsafe(iso), { milliseconds: Duration.toMillis(duration) }),
  );

type RequestStanding =
  | { readonly kind: "bound" | "none" | "waiting" }
  | { readonly kind: "declined"; readonly askAgainAt: string }
  | { readonly kind: "ran-out"; readonly requestedAt: string };

/**
 * Where an account stands as a request, read at `now` (J5 Connect AC19): waiting for an Owner,
 * declined (quiet for a week after), ran out undecided (until its next sign-in asks afresh), or
 * neither.
 */
const requestStanding = (account: AccountRow, now: string): RequestStanding => {
  if (account.person_id !== null && account.person_removed !== 1) return { kind: "bound" };
  if (account.person_id !== null || account.requested_at === null) return { kind: "none" };
  if (account.declined_at !== null) {
    const askAgainAt = addIso(account.declined_at, REQUEST_LIFETIME);
    return askAgainAt > now ? { kind: "declined", askAgainAt } : { kind: "none" };
  }
  return addIso(account.requested_at, REQUEST_LIFETIME) > now
    ? { kind: "waiting" }
    : { kind: "ran-out", requestedAt: account.requested_at };
};

/**
 * Whether a request that ran out hasn't been counted yet. The hourly tidy counts it as it drops
 * the request's token, so a request a sign-in or its page tells first is counted there.
 */
const stillCounted = (account: AccountRow) =>
  account.refresh_token !== null || account.last_confirmed_at !== null;

/**
 * The addresses this server is reached at, as origins: its loopback address, the LAN and tailnet
 * addresses it advertises, and any given. Each gets one return address on the J5 Connect.
 */
const serverOrigins = Effect.fn("j5.identity.serverOrigins")(function* (input: {
  readonly config: ServerConfig.ServerConfig["Service"];
  readonly endpoints: Option.Option<DirectEndpoints.DirectEndpoints["Service"]>;
  readonly extra: ReadonlyArray<string>;
}) {
  const { config, endpoints, extra } = input;
  const bound = Option.isSome(endpoints)
    ? yield* endpoints.value.resolveAvailable()
    : DirectEndpoints.resolveBoundEndpoints({
        platform: yield* HostProcess.Platform,
        host: config.host,
        port: config.port,
        interfaces: NodeOS.networkInterfaces(),
      });
  const origins = [
    `http://localhost:${String(config.port)}`,
    ...bound.map((endpoint) => new URL(endpoint.httpBaseUrl).origin),
    ...extra.map((address) => new URL(address).origin),
  ];
  return [...new Set(origins)];
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const people = yield* PersonAccess;
  const access = yield* Access;
  const intents = yield* PairingIntents;
  const grants = yield* PairingGrantStore.PairingGrantStore;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const httpClient = yield* HttpClient.HttpClient;
  const config = yield* ServerConfig.ServerConfig;
  const directEndpoints = yield* Effect.serviceOption(DirectEndpoints.DirectEndpoints);
  const environment = yield* Effect.serviceOption(ServerEnvironment);
  // A join or leave changes the client row and the secret store apart; one at a time keeps them
  // naming the same client.
  const changingClient = yield* Semaphore.make(1);
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
  const policyAllows = (issuer: string) => allowsJ5Connect(managedPolicy.document, issuer);
  /** Refuses a J5 Connect the managed policy doesn't allow, before anything reaches it. */
  const requireAllowed = (issuer: string) => {
    if (policyAllows(issuer)) return Effect.void;
    const policy = j5ConnectPolicyOf(managedPolicy.document);
    return Effect.fail(
      new J5ConnectPolicyRefusedError({
        organization: managedPolicy.document?.organization ?? "",
        issuer,
        allowed: policy.kind === "locked" ? policy.issuer : null,
      }),
    );
  };
  const readChanges = yield* ReadChanges.ReadChanges;
  // A request waits in its Owners' Inbox as well as on the People page.
  const peopleChanged = readChanges.notify("sharing", "inbox");
  const recordAnalytics = yield* j5AnalyticsRecorder;
  const signInFailed = (stage: SignInStage) => (error: unknown) =>
    recordAnalytics("j5.connect.sign_in_failed", { stage, reason: failureReason(error) });
  /** One event for each person, so a count of events is a count of people. */
  const recordTimes = (
    event: `j5.${string}`,
    times: number,
    properties: Readonly<Record<string, unknown>> = {},
  ) =>
    Effect.forEach(Array.from({ length: times }), () => recordAnalytics(event, properties), {
      discard: true,
    });
  const storage = (operation: string) => (cause: unknown) =>
    new IdentityStorageError({ operation, cause });
  const personOf = (session: SessionIdentity) =>
    people.sessionReach(session).pipe(
      Effect.mapError(storage("read whose this device is")),
      Effect.flatMap((reach) =>
        reach.kind === "person"
          ? Effect.succeed(reach.person.personId)
          : Effect.fail(new NoPersonError({})),
      ),
    );
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const nowMillis = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
  const ago = (duration: Duration.Duration) =>
    DateTime.now.pipe(
      Effect.map((now) =>
        DateTime.formatIso(DateTime.subtract(now, { milliseconds: Duration.toMillis(duration) })),
      ),
    );
  const withHttp = <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient>) =>
    Effect.provideService(effect, HttpClient.HttpClient, httpClient);
  const committed = <A, E, R>(operation: string, effect: Effect.Effect<A, E, R>) =>
    sql
      .withTransaction(effect)
      .pipe(
        Effect.mapError((cause) =>
          isSqlError(cause)
            ? new IdentityStorageError({ operation, cause })
            : (cause as Exclude<E, SqlError.SqlError>),
        ),
      );

  const returnUrls = (addresses: ReadonlyArray<string>) =>
    serverOrigins({ config, endpoints: directEndpoints, extra: addresses }).pipe(
      Effect.map((origins) => origins.map(callbackUrl)),
    );

  const readConnect = sql<ConnectRow>`
    SELECT issuer, client_id, return_urls_json, joined_at FROM j5_identity_connect
  `.pipe(
    Effect.map((rows) => rows[0] ?? null),
    Effect.mapError(storage("read the J5 Connect this server trusts")),
  );

  const readLeft = sql`SELECT 1 AS found FROM j5_identity_left`.pipe(
    Effect.map((rows) => rows.length > 0),
    Effect.mapError(storage("read whether this server left J5 Connect")),
  );

  const requireConnect = readConnect.pipe(
    Effect.filterOrFail(
      (row): row is ConnectRow => row !== null,
      () => new IdentityNotJoinedError({}),
    ),
  );

  const clientSecret = secrets.get(CLIENT_SECRET_NAME).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.fail(new IdentityNotJoinedError({})),
        onSome: (bytes) => Effect.succeed(new TextDecoder().decode(bytes)),
      }),
    ),
  );

  const selectAccounts = sql`
    SELECT account.account_id, account.issuer, account.subject, account.email, account.name,
      account.username,
      account.person_id, person.removed_at IS NOT NULL AS person_removed, account.refresh_token,
      account.last_confirmed_at, account.requested_at, account.declined_at, account.suspended_at
    FROM j5_identity_account AS account
    LEFT JOIN j5_a2a_human_person AS person ON person.person_id = account.person_id
  `;

  const readAccount = (accountId: string) =>
    sql<AccountRow>`${selectAccounts} WHERE account.account_id = ${accountId}`.pipe(
      Effect.map((rows) => rows[0] ?? null),
    );

  /** An account's request, read inside the decision's transaction; refused unless it waits. */
  const waitingRequest = Effect.fn("j5.identity.waitingRequest")(function* (accountId: string) {
    const account = yield* readAccount(accountId);
    if (account === null || requestStanding(account, yield* nowIso).kind !== "waiting") {
      return yield* new AccountNotFoundError({ accountId });
    }
    return account;
  });

  /**
   * Ends what the sign-ins `which` names left behind: each session, through the gate's revoke of
   * that one session, which closes its sockets and leaves a device key's other sessions alone;
   * and each credential a sign-in minted that no device has exchanged yet. Run after the change
   * that stops them pairing or renewing has committed, so nothing new can start meanwhile.
   */
  const endSignIn = Effect.fn("j5.identity.endSignIn")(function* (
    which: { readonly accountId: string } | { readonly every: true },
  ) {
    const sessions = yield* (
      "every" in which
        ? sql<{ readonly session_id: AuthSessionId }>`
            SELECT session_id FROM j5_a2a_person_session WHERE sign_in_account_id IS NOT NULL
          `
        : sql<{ readonly session_id: AuthSessionId }>`
            SELECT session_id FROM j5_a2a_person_session
            WHERE sign_in_account_id = ${which.accountId}
          `
    ).pipe(Effect.mapError(storage("read the sessions from sign-in")));
    const stillLive: Array<string> = [];
    let firstCause: unknown;
    for (const { session_id: sessionId } of sessions) {
      const ended = yield* Effect.result(auth.revokeSession(sessionId));
      if (ended._tag === "Failure") {
        stillLive.push(sessionId);
        firstCause ??= ended.failure;
      }
    }
    const waiting = yield* (
      "every" in which
        ? sql<{ readonly pairing_link_id: string }>`
            SELECT pairing_link_id FROM j5_a2a_pairing_intent WHERE sign_in_account_id IS NOT NULL
          `
        : sql<{ readonly pairing_link_id: string }>`
            SELECT pairing_link_id FROM j5_a2a_pairing_intent
            WHERE sign_in_account_id = ${which.accountId}
          `
    ).pipe(Effect.mapError(storage("read the waiting sign-ins")));
    for (const credential of waiting) {
      yield* grants
        .revoke(credential.pairing_link_id)
        .pipe(Effect.mapError(storage("revoke a waiting sign-in")));
      yield* intents
        .forget(credential.pairing_link_id)
        .pipe(Effect.mapError(storage("forget a waiting sign-in")));
    }
    if (stillLive.length > 0) {
      return yield* new SignInSessionsLiveError({ sessionIds: stillLive, cause: firstCause });
    }
  });

  /**
   * Forgets every account and sign-in, and ends every invitation still in force, inside the
   * caller's transaction. `keep`'s session, the device an Owner left or switched from, stays as a
   * plain device tied to no sign-in (AC7).
   */
  const forgetAccounts = Effect.fn("j5.identity.forgetAccounts")(function* (
    keep: AuthSessionId | null,
  ) {
    if (keep !== null) {
      yield* sql`
        UPDATE j5_a2a_person_session SET sign_in_account_id = NULL WHERE session_id = ${keep}
      `;
    }
    const connect = yield* readConnect;
    if (connect !== null) {
      const now = yield* nowIso;
      // Only the devices this leave ends (AC72): a key-bound session's row runs to its renewal
      // window's end, so a phone that could still renew counts, as does one J5 ended for renewal.
      yield* sql`
        INSERT INTO j5_identity_left_session (session_id, host, left_at)
        SELECT bound.session_id, ${new URL(connect.issuer).host}, ${now}
        FROM j5_a2a_person_session AS bound
        JOIN auth_sessions AS session ON session.session_id = bound.session_id
        WHERE bound.sign_in_account_id IS NOT NULL
          AND (session.revoked_at IS NULL OR bound.renew_pending_since IS NOT NULL)
          AND session.expires_at > ${now}
        ON CONFLICT (session_id) DO UPDATE SET host = excluded.host, left_at = excluded.left_at
      `;
    }
    // Clearing a suspended person's account lifts the suspension (AC70); how many, for usage data.
    // A removed person's account keeps its mark, but they are gone, not lifted.
    const [suspended] = yield* sql<{ readonly people: number }>`
      SELECT COUNT(*) AS people FROM j5_identity_account AS account
      JOIN j5_a2a_human_person AS person
        ON person.person_id = account.person_id AND person.removed_at IS NULL
      WHERE account.suspended_at IS NOT NULL
    `;
    yield* sql`DELETE FROM j5_identity_account`;
    yield* sql`DELETE FROM j5_identity_sign_in`;
    yield* sql`
      UPDATE j5_a2a_link SET revoked_at = ${yield* nowIso}
      WHERE sign_in = 1 AND revoked_at IS NULL
    `;
    return suspended?.people ?? 0;
  });

  const leave = Effect.fn("j5.identity.leave")(
    function* (keep: AuthSessionId | null) {
      const { left, lifted } = yield* committed(
        "leave J5 Connect",
        Effect.gen(function* () {
          const current = yield* readConnect;
          const liftedNow = yield* forgetAccounts(keep);
          yield* sql`
          INSERT INTO j5_identity_left (singleton)
          SELECT 1 FROM j5_identity_connect WHERE true
          ON CONFLICT (singleton) DO NOTHING
        `;
          yield* sql`DELETE FROM j5_identity_connect`;
          // A join still on its way back would otherwise join again after this leave.
          yield* sql`DELETE FROM j5_identity_join`;
          return { left: current, lifted: liftedNow };
        }),
      );
      if (left !== null) {
        yield* recordAnalytics("j5.connect.left", { connect: connectKind(left.issuer) });
      }
      yield* recordTimes("j5.connect.suspension_lifted", lifted, { by: "left" });
      yield* endSignIn({ every: true });
      yield* secrets.remove(CLIENT_SECRET_NAME);
      yield* peopleChanged;
      // A request that goes away mid-leave must not leave devices signed in until the next start.
    },
    changingClient.withPermits(1),
    Effect.uninterruptible,
  );

  const leaveAtStartup: Identity["Service"]["leaveAtStartup"] = Effect.gen(function* () {
    const connect = yield* readConnect;
    // A leave deletes the join first; one that stopped after that left sessions and the secret.
    if (connect === null) {
      yield* endSignIn({ every: true });
      return yield* secrets.remove(CLIENT_SECRET_NAME);
    }
    if (policyAllows(connect.issuer)) return;
    yield* Effect.logWarning("Leaving J5 Connect: the managed policy does not allow it", {
      issuer: connect.issuer,
      organization: managedPolicy.document?.organization,
    });
    const leftAt = yield* nowIso;
    yield* sql`
      INSERT INTO j5_identity_policy_leave (singleton, issuer, left_at)
      VALUES (1, ${connect.issuer}, ${leftAt})
      ON CONFLICT (singleton) DO UPDATE SET issuer = excluded.issuer, left_at = excluded.left_at
    `.pipe(Effect.mapError(storage("record leaving J5 Connect under policy")));
    yield* leave(null);
  }).pipe(Effect.withSpan("j5.identity.leaveAtStartup"));

  /** The J5 Connect a policy made this server leave, while the policy still doesn't allow it. */
  const readLeftByPolicy = sql<{ readonly issuer: string; readonly left_at: string }>`
    SELECT issuer, left_at FROM j5_identity_policy_leave
  `.pipe(
    Effect.map((rows) => {
      const row = rows[0];
      return row === undefined || policyAllows(row.issuer)
        ? null
        : { host: new URL(row.issuer).host, leftAt: DateTime.makeUnsafe(row.left_at) };
    }),
    Effect.mapError(storage("read why this server left J5 Connect")),
  );

  const waitingRequests = Effect.fn("j5.identity.waitingRequests")(function* () {
    const now = yield* nowIso;
    const rows = yield* sql<AccountRow>`
      ${selectAccounts}
      WHERE account.person_id IS NULL AND account.requested_at IS NOT NULL
      ORDER BY account.requested_at DESC, account.account_id
    `;
    const requests: Array<AccessRequest> = [];
    for (const row of rows) {
      if (requestStanding(row, now).kind !== "waiting") continue;
      requests.push({
        accountId: row.account_id,
        email: row.email,
        name: accountName(row),
        requestedAt: DateTime.makeUnsafe(row.requested_at!),
      });
    }
    return requests;
  });

  /** Tells the gate, the People page and the Inbox that these people's suspension changed. */
  const suspensionsChanged = Effect.fn("j5.identity.suspensionsChanged")(function* (
    personIds: ReadonlyArray<string>,
  ) {
    if (personIds.length === 0) return;
    // Each one closes the open sockets of a person just suspended (`AccessGate`).
    yield* Effect.forEach(personIds, (personId) => people.announce(ParticipantId.make(personId)), {
      discard: true,
    });
    yield* peopleChanged;
  });

  /**
   * Names a person by their account (People and access AC56 to AC58), inside the caller's
   * transaction. Written only when it changed, so a confirmation that changes nothing tells no
   * one; a shared conversation's agent is told the change at its next message (AC64).
   */
  const nameFromAccount = Effect.fn("j5.identity.nameFromAccount")(function* (
    personId: string,
    name: string,
  ) {
    const [person] = yield* sql<{ readonly display_name: string | null }>`
      SELECT display_name FROM j5_a2a_human_person
      WHERE person_id = ${personId} AND removed_at IS NULL
    `;
    if (person === undefined || person.display_name === name) return;
    yield* people.setName({ personId: ParticipantId.make(personId), displayName: name });
  });

  /**
   * Refreshes one account; its own failure is logged and leaves the others alone. Whether J5
   * Connect answered it for certain, as a success or a refusal it gave, not an outage's.
   */
  const confirmOne = Effect.fn("j5.identity.confirmOne")(function* (
    connect: ConnectRow,
    discovery: Oidc.Discovery,
    secret: string,
    account: {
      readonly account_id: string;
      readonly subject: string;
      readonly refresh_token: string;
      readonly person_id: string;
      readonly suspended_at: string | null;
    },
    lifted: Array<string>,
  ) {
    const refreshed = yield* withHttp(
      Oidc.refresh({
        discovery,
        clientId: connect.client_id,
        clientSecret: secret,
        refreshToken: account.refresh_token,
        subject: account.subject,
        nowMillis: yield* nowMillis,
      }),
    ).pipe(Effect.result);
    if (refreshed._tag === "Failure") {
      yield* Effect.logWarning("J5 Connect did not confirm an account", {
        accountId: account.account_id,
        cause: refreshed.failure,
      });
      // Only a new sign-in confirms it now, so the token is never sent again (J5 Connect AC181,
      // AC182). Only over the token sent: a sign-in meanwhile keeps the one it brought.
      if (Oidc.refusedForGood(refreshed.failure)) {
        const dropped = yield* sql`
          UPDATE j5_identity_account SET refresh_token = NULL
          WHERE account_id = ${account.account_id} AND refresh_token = ${account.refresh_token}
          RETURNING account_id
        `.pipe(Effect.mapError(storage("drop a token J5 Connect refused")));
        if (dropped.length > 0) yield* recordAnalytics("j5.connect.refresh_refused", {});
      }
      return Oidc.answered(refreshed.failure);
    }
    const { refreshToken, identity: checked } = refreshed.success;
    if (checked._tag === "Failure") {
      yield* Effect.logWarning("J5 Connect did not confirm an account", {
        accountId: account.account_id,
        cause: checked.failure,
      });
      // J5 Connect spent the token sent, so the one it gave back is kept, though it confirms
      // nothing; only over the token it refreshed, as a confirmation is.
      yield* sql`
        UPDATE j5_identity_account SET refresh_token = ${refreshToken}
        WHERE account_id = ${account.account_id} AND refresh_token = ${account.refresh_token}
      `.pipe(Effect.mapError(storage("keep a refreshed token")));
      return Oidc.answered(checked.failure);
    }
    const identity = checked.success;
    const name = accountName(identity);
    const at = yield* nowIso;
    // Only over the token it refreshed: a sign-in meanwhile keeps the newer one it brought, and
    // the name it gave. A confirmation lifts a suspension (J5 Connect AC52), and renames the
    // person unless the token gives no name, which keeps the one they have (People and access AC56).
    const confirmed = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql`
            UPDATE j5_identity_account
            SET refresh_token = ${refreshToken}, last_confirmed_at = ${at}, suspended_at = NULL,
              email = ${identity.email}, name = ${identity.name}, username = ${identity.username}
            WHERE account_id = ${account.account_id} AND refresh_token = ${account.refresh_token}
            RETURNING account_id
          `;
          if (rows.length > 0 && name !== null) yield* nameFromAccount(account.person_id, name);
          return rows.length > 0;
        }),
      )
      .pipe(Effect.mapError(storage("record a confirmation")));
    if (confirmed && account.suspended_at !== null) lifted.push(account.person_id);
    return true;
  });

  /**
   * Refreshes every bound account with the J5 Connect and secret read together at the start of
   * the pass. Whether it answered: discovery did, with the secret in hand, and so did at least one
   * refresh, when any is due. A failed discovery or a missing secret is never an answer.
   */
  const refreshAll = Effect.fn("j5.identity.refreshAll")(function* (
    connect: ConnectRow,
    secret: Option.Option<string>,
    lifted: Array<string>,
  ) {
    const discovery = yield* withHttp(Oidc.discover(connect.issuer)).pipe(Effect.result);
    if (discovery._tag === "Failure") {
      yield* Effect.logWarning("J5 Connect could not be reached to confirm accounts", {
        cause: discovery.failure,
      });
      return false;
    }
    if (Option.isNone(secret)) return false;
    const confirming = yield* sql<{
      readonly account_id: string;
      readonly subject: string;
      readonly refresh_token: string;
      readonly person_id: string;
      readonly suspended_at: string | null;
    }>`
      SELECT account.account_id, account.subject, account.refresh_token, account.person_id,
        account.suspended_at
      FROM j5_identity_account AS account
      JOIN j5_a2a_human_person AS person
        ON person.person_id = account.person_id AND person.removed_at IS NULL
      WHERE account.refresh_token IS NOT NULL
    `.pipe(Effect.mapError(storage("read the accounts to confirm")));
    if (confirming.length === 0) return true;
    const answers = yield* Effect.forEach(
      confirming,
      (account) =>
        confirmOne(connect, discovery.success, secret.value, account, lifted).pipe(
          Effect.catchTags({
            IdentityStorageError: (cause) =>
              Effect.logWarning("Could not record a J5 Connect confirmation", { cause }).pipe(
                Effect.as(true),
              ),
          }),
        ),
      { concurrency: REFRESH_CONCURRENCY },
    );
    return answers.some((answered) => answered);
  });

  /** Suspends the person of every bound account not confirmed for a day (J5 Connect AC27). */
  const sweep = Effect.fn("j5.identity.sweep")(function* () {
    const suspended = yield* sql<{ readonly person_id: string }>`
      UPDATE j5_identity_account SET suspended_at = ${yield* nowIso}
      WHERE person_id IS NOT NULL AND suspended_at IS NULL
        AND (last_confirmed_at IS NULL OR last_confirmed_at <= ${yield* ago(CONFIRMATION_LAPSE)})
        AND person_id IN (SELECT person_id FROM j5_a2a_human_person WHERE removed_at IS NULL)
      RETURNING person_id
    `.pipe(Effect.mapError(storage("suspend the accounts not confirmed")));
    if (suspended.length > 0) {
      yield* Effect.logInfo("J5 Connect has not confirmed accounts for a day; suspending them", {
        people: suspended.length,
      });
    }
    const personIds = suspended.map((row) => row.person_id);
    yield* recordTimes("j5.connect.person_suspended", personIds.length);
    return personIds;
  });

  const confirmAll: Identity["Service"]["confirmAll"] = Effect.gen(function* () {
    const now = yield* nowIso;
    const ranOut = yield* committed(
      "tidy expired sign-ins and requests",
      Effect.gen(function* () {
        yield* sql`DELETE FROM j5_identity_sign_in WHERE expires_at <= ${now}`;
        // A ticket says its request ran out for a week after it did, then goes.
        yield* sql`
          DELETE FROM j5_identity_request_ticket
          WHERE requested_at <= ${yield* ago(Duration.sum(REQUEST_LIFETIME, REQUEST_LIFETIME))}
        `;
        // A request past its week keeps no token to carry onto a binding. Only an undecided
        // request still holds a confirmation, so each one that ran out is counted once.
        return yield* sql<{ readonly account_id: string }>`
          UPDATE j5_identity_account SET refresh_token = NULL, last_confirmed_at = NULL
          WHERE person_id IS NULL AND requested_at <= ${yield* ago(REQUEST_LIFETIME)}
            AND (refresh_token IS NOT NULL OR last_confirmed_at IS NOT NULL)
          RETURNING account_id
        `;
      }),
    );
    yield* recordTimes("j5.connect.request_ran_out", ranOut.length);
    // The J5 Connect and its secret are read together, so a pass never sends one J5 Connect's
    // secret to another's endpoints.
    const connect = yield* readConnect;
    if (connect === null) return;
    const secret = yield* clientSecret.pipe(Effect.option);
    const lifted: Array<string> = [];
    const answeredNow = yield* refreshAll(connect, secret, lifted).pipe(
      Effect.ensuring(
        Effect.suspend(() =>
          recordTimes("j5.connect.suspension_lifted", lifted.length, { by: "confirmation" }).pipe(
            Effect.andThen(suspensionsChanged(lifted)),
          ),
        ),
      ),
    );
    // Passes with no answer at all, kept across restarts, so a server restarted daily during an
    // outage still suspends; counted in passes, not wall time, so a long sleep is not an outage.
    const [counted] = yield* sql<{ readonly unanswered_passes: number }>`
      UPDATE j5_identity_connect
      SET unanswered_passes = ${answeredNow ? sql`0` : sql`unanswered_passes + 1`}
      RETURNING unanswered_passes
    `.pipe(Effect.mapError(storage("count passes J5 Connect did not answer")));
    // Each start runs a pass, so a restart while J5 Connect is silent counts as one: it fails
    // closed.
    const silentForADay = (counted?.unanswered_passes ?? 0) >= PASSES_IN_A_LAPSE;
    if (answeredNow || silentForADay) yield* suspensionsChanged(yield* sweep());
    // People show when each account was last confirmed (AC26).
    if (answeredNow) yield* peopleChanged;
  }).pipe(Effect.withSpan("j5.identity.confirmAll"));

  /**
   * Records a sign-in on its way to the J5 Connect, and says where to send the browser. A join's
   * names the account the J5 Connect let add the server, the only one it binds.
   */
  const beginSignIn = Effect.fn("j5.identity.beginSignIn")(function* (input: {
    readonly origin: string;
    readonly appScheme: J5AppLinkScheme | null;
    readonly purpose: "pair" | "attach" | "join";
    readonly personId: string | null;
    readonly joinSubject?: string;
    /** The invitation a sign-in that pairs is used with (J5 Connect AC21, AC22). */
    readonly linkId?: string;
  }) {
    const connect = yield* requireConnect;
    const returnUrl = callbackUrl(input.origin);
    if (!registeredAt(connect, input.origin)) {
      return yield* new AddressNotRegisteredError({ origin: input.origin });
    }
    const discovery = yield* withHttp(Oidc.discover(connect.issuer));
    const signIn = Oidc.newSignIn();
    const now = yield* DateTime.now;
    const expiresAt = DateTime.formatIso(
      DateTime.add(now, { milliseconds: Duration.toMillis(SIGN_IN_LIFETIME) }),
    );
    yield* sql`
      INSERT INTO j5_identity_sign_in (
        state, nonce, code_verifier, return_url, app_scheme, purpose, person_id, join_subject,
        link_id, expires_at
      ) VALUES (
        ${signIn.state}, ${signIn.nonce}, ${signIn.codeVerifier}, ${returnUrl}, ${input.appScheme},
        ${input.purpose}, ${input.personId}, ${input.joinSubject ?? null}, ${input.linkId ?? null},
        ${expiresAt}
      )
    `.pipe(Effect.mapError(storage("start a sign-in")));
    yield* recordAnalytics("j5.connect.sign_in_started", {
      purpose: input.purpose,
      invitation: input.linkId !== undefined,
    });
    return Oidc.authorizationUrl({
      discovery,
      clientId: connect.client_id,
      returnUrl,
      state: signIn.state,
      nonce: signIn.nonce,
      codeChallenge: signIn.codeChallenge,
    });
  });

  /**
   * A pairing credential for the person an account is, which ends with the account's sign-in. It
   * is the sign-in's, never an invitation's: revoking one after it let someone in ends no pairing
   * (J5 Connect AC57).
   */
  const mintFor = (account: { readonly account_id: string; readonly person_id: string | null }) =>
    mintPairingCredential({
      linkId: null,
      signInAccountId: account.account_id,
      personId: ParticipantId.make(account.person_id!),
      name: null,
    }).pipe(
      Effect.provideService(PersonAccess, people),
      Effect.provideService(PairingIntents, intents),
      Effect.provideService(PairingGrantStore.PairingGrantStore, grants),
    );

  /** A ticket for the request made at `requestedAt`, which the device's page reads it with. */
  const issueTicket = Effect.fn("j5.identity.issueTicket")(function* (input: {
    readonly account: AccountRow;
    readonly origin: string;
    readonly appScheme: J5AppLinkScheme | null;
    readonly requestedAt: string;
  }) {
    const ticket = NodeCrypto.randomBytes(32).toString("base64url");
    yield* sql`
      INSERT INTO j5_identity_request_ticket (
        ticket_hash, account_id, origin, app_scheme, requested_at, created_at
      ) VALUES (
        ${hashTicket(ticket)}, ${input.account.account_id}, ${input.origin}, ${input.appScheme},
        ${input.requestedAt}, ${yield* nowIso}
      )
    `;
    return ticket;
  });

  /**
   * Makes an account the sign-in of the person who started it (J5 Connect AC50), inside the
   * sign-in's transaction, and the account's name theirs (People and access AC57, AC58). An
   * account already someone else's, or a second one for a person who has one, is refused (AC20).
   */
  const attach = Effect.fn("j5.identity.attach")(function* (input: {
    readonly account: AccountRow;
    readonly standing: RequestStanding;
    readonly personId: string;
    readonly name: string;
    readonly refreshToken: string | null;
  }) {
    const at = yield* nowIso;
    const nameOf = (personId: string) =>
      sql<{ readonly display_name: string | null }>`
        SELECT display_name FROM j5_a2a_human_person
        WHERE person_id = ${personId} AND removed_at IS NULL
      `.pipe(Effect.map((rows) => rows[0] ?? null));
    if ((yield* nameOf(input.personId)) === null) return { kind: "add-failed" as const };
    if (input.standing.kind === "bound" && input.account.person_id !== input.personId) {
      const owner = yield* nameOf(input.account.person_id!);
      return { kind: "taken" as const, personName: owner?.display_name ?? null };
    }
    const held = yield* sql`
      SELECT 1 AS found FROM j5_identity_account
      WHERE person_id = ${input.personId} AND account_id <> ${input.account.account_id}
    `;
    if (held.length > 0) return { kind: "add-failed" as const };
    // A request the account had waiting goes with it: its person is here already.
    yield* sql`
      UPDATE j5_identity_account
      SET person_id = ${input.personId},
        bound_at = COALESCE(CASE WHEN person_id = ${input.personId} THEN bound_at END, ${at}),
        refresh_token = ${input.refreshToken}, last_confirmed_at = ${at},
        requested_at = NULL, declined_at = NULL, suspended_at = NULL
      WHERE account_id = ${input.account.account_id}
    `;
    yield* nameFromAccount(input.personId, input.name);
    return { kind: "added" as const };
  });

  /** An invitation by its link, read inside a sign-in's transaction; `null` for none. */
  const readInvitation = (linkId: string) =>
    sql<InvitationRow>`
      SELECT link_id, scope_kind, scope_id, level, use, offered_name, used_at, revoked_at,
        expires_at
      FROM j5_a2a_link WHERE link_id = ${linkId} AND kind = 'invite' AND sign_in = 1
    `.pipe(Effect.map((rows) => rows[0] ?? null));

  /**
   * Whether an invitation still lets anyone in: `used` for one for one person someone used,
   * `ended` once revoked, expired, or what it opens is gone, `open` otherwise.
   */
  const invitationStanding = Effect.fn("j5.identity.invitationStanding")(function* (
    invitation: InvitationRow,
  ) {
    if (invitation.use === "one" && invitation.used_at !== null) return "used" as const;
    if (invitation.revoked_at !== null || invitation.expires_at <= (yield* nowIso)) {
      return "ended" as const;
    }
    const there = yield* requireScope(
      sql,
      toScope(invitation.scope_kind, invitation.scope_id)!,
    ).pipe(Effect.as(true), Effect.catchTags({ ScopeNotFoundError: () => Effect.succeed(false) }));
    return there ? ("open" as const) : ("ended" as const);
  });

  /**
   * Makes the account a new person through an invitation, inside the sign-in's transaction: under
   * the account's `name`, at the invitation's scope and level, with the account as their sign-in,
   * confirmed now. Any request it had waiting goes with it. The credential pairs the device that
   * signed in.
   */
  const letInThrough = Effect.fn("j5.identity.letInThrough")(function* (input: {
    readonly account: AccountRow;
    readonly invitation: InvitationRow;
    readonly name: string;
    readonly refreshToken: string | null;
  }) {
    const { invitation } = input;
    if (invitation.use === "one") yield* spendLink(sql, invitation.link_id);
    const person = yield* people.createPerson({ displayName: input.name });
    yield* access.setLevel({
      personId: person.personId,
      scope: toScope(invitation.scope_kind, invitation.scope_id)!,
      level: invitation.level,
    });
    const at = yield* nowIso;
    yield* sql`
      UPDATE j5_identity_account
      SET person_id = ${person.personId}, bound_at = ${at}, refresh_token = ${input.refreshToken},
        last_confirmed_at = ${at}, requested_at = NULL, declined_at = NULL, suspended_at = NULL
      WHERE account_id = ${input.account.account_id}
    `;
    // A waiting page the account left open elsewhere is not let in by this: only the device that
    // signed in pairs (AC111).
    yield* sql`DELETE FROM j5_identity_request_ticket WHERE account_id = ${input.account.account_id}`;
    yield* recordLinkJoin(sql, invitation.link_id, person.personId);
    return yield* mintFor({ account_id: input.account.account_id, person_id: person.personId });
  });

  /**
   * Uses an invitation with the account that just signed in (J5 Connect AC21, AC22), inside the
   * sign-in's transaction. `pair` is how an account already a person's signs in, run when the
   * invitation lets it in as themselves.
   */
  const redeem = Effect.fn("j5.identity.redeem")(function* <E>(input: {
    readonly account: AccountRow;
    readonly standing: RequestStanding;
    readonly linkId: string;
    readonly name: string;
    readonly refreshToken: string | null;
    readonly pair: Effect.Effect<SignInOutcome, E>;
  }) {
    const { account } = input;
    // Someone already here signs in as themselves, whatever the invitation: the device is paired
    // as them, nothing about their access changes, and an invitation for one person stays unused
    // (AC171 to AC173, People and access AC33). The page then says who they are (AC172).
    if (input.standing.kind === "bound") {
      const paired = yield* input.pair;
      if (paired.kind !== "pair") return paired;
      const [person] = yield* sql<{ readonly display_name: string | null }>`
        SELECT display_name FROM j5_a2a_human_person WHERE person_id = ${account.person_id!}
      `;
      return {
        kind: "invitation-here" as const,
        credential: paired.credential,
        personName: person?.display_name ?? null,
      };
    }
    const invitation = yield* readInvitation(input.linkId);
    if (invitation === null) return { kind: "invitation-ended" as const };
    const standing = yield* invitationStanding(invitation);
    if (standing === "used") return { kind: "invitation-used" as const, email: account.email };
    if (standing === "ended") return { kind: "invitation-ended" as const };
    // The account names the new person; an invitation's label never does (People and access
    // AC53). Refused after reading it as open: another sign-in used it first, or it expired.
    return yield* letInThrough({
      account,
      invitation,
      name: input.name,
      refreshToken: input.refreshToken,
    }).pipe(
      Effect.map((credential) => ({ kind: "pair" as const, credential, appLink: null })),
      Effect.catchTags({
        LinkRefusedError: () =>
          readInvitation(input.linkId).pipe(
            Effect.map((reread) =>
              reread !== null && reread.use === "one" && reread.used_at !== null
                ? { kind: "invitation-used" as const, email: account.email }
                : { kind: "invitation-ended" as const },
            ),
          ),
      }),
    );
  });

  type TicketStanding =
    | { readonly kind: "ended" | "let-in" | "waiting" }
    | { readonly kind: "declined"; readonly askAgainAt: string }
    | { readonly kind: "ran-out"; readonly requestedAt: string };

  const readTicket = Effect.fn("j5.identity.readTicket")(function* (ticketHash: string) {
    const [ticket] = yield* sql<{
      readonly account_id: string;
      readonly origin: string;
      readonly app_scheme: string | null;
      readonly requested_at: string;
    }>`
      SELECT account_id, origin, app_scheme, requested_at FROM j5_identity_request_ticket
      WHERE ticket_hash = ${ticketHash}
    `;
    if (ticket === undefined) return null;
    const account = yield* readAccount(ticket.account_id);
    return account === null ? null : { ...ticket, account };
  });

  /** Where a ticket's request stands: let in, declined, waiting, or ran out undecided. */
  const ticketStanding = (
    found: Effect.Success<ReturnType<typeof readTicket>>,
    now: string,
  ): TicketStanding => {
    if (found === null) return { kind: "ended" };
    const standing = requestStanding(found.account, now);
    if (standing.kind === "bound") return { kind: "let-in" };
    if (standing.kind === "declined") return standing;
    if (standing.kind === "waiting") return { kind: "waiting" };
    // A decline whose week is over is no longer anything to tell; the account may ask again.
    if (found.account.declined_at !== null) return { kind: "ended" };
    if (addIso(found.requested_at, REQUEST_LIFETIME) <= now) {
      return { kind: "ran-out", requestedAt: found.requested_at };
    }
    return { kind: "ended" };
  };

  const peekRequest = (ticketHash: string) =>
    Effect.all([readTicket(ticketHash), nowIso]).pipe(
      Effect.map(([found, now]) => ticketStanding(found, now).kind),
      Effect.mapError(storage("read a request")),
    );

  /**
   * Answers a ticket; one let in is answered once, with the device's way in. `ranOut` says this
   * answer cleared a request that ran out and wasn't counted yet, to record once it commits.
   */
  const answerRequest = Effect.fn("j5.identity.answerRequest")(function* (ticketHash: string) {
    const found = yield* readTicket(ticketHash);
    const standing = ticketStanding(found, yield* nowIso);
    if (found === null || standing.kind === "ended") {
      return { status: { kind: "ended" as const }, ranOut: false };
    }
    const email = found.account.email;
    switch (standing.kind) {
      case "waiting":
        return { status: { kind: "waiting" as const, email }, ranOut: false };
      case "declined":
        return {
          status: {
            kind: "declined" as const,
            email,
            askAgainAt: DateTime.makeUnsafe(standing.askAgainAt),
          },
          ranOut: false,
        };
      case "ran-out":
        // Told here, so the next sign-in asks afresh, as one told at sign-in would.
        const cleared = yield* sql`
          UPDATE j5_identity_account
          SET requested_at = NULL, refresh_token = NULL, last_confirmed_at = NULL
          WHERE account_id = ${found.account.account_id} AND person_id IS NULL
            AND requested_at = ${found.requested_at}
          RETURNING account_id
        `;
        return {
          status: {
            kind: "ran-out" as const,
            email,
            requestedAt: DateTime.makeUnsafe(standing.requestedAt),
          },
          // Counted only when this ticket's own request is the one cleared.
          ranOut: cleared.length > 0 && stillCounted(found.account),
        };
      case "let-in": {
        yield* sql`DELETE FROM j5_identity_request_ticket WHERE ticket_hash = ${ticketHash}`;
        const credential = yield* mintFor(found.account);
        const appScheme = isJ5AppLinkScheme(found.app_scheme) ? found.app_scheme : null;
        return {
          status: {
            kind: "let-in" as const,
            credential,
            appLink: appLinkFor(appScheme, found.origin, credential),
          },
          ranOut: false,
        };
      }
    }
  });

  /**
   * Trusts a J5 Connect's client, after checking its secret and that it sends browsers back to
   * each of `toRegister`. Joining another J5 Connect, or a new client at this one, leaves the
   * old one, keeping `keep`'s session; joining the same client again keeps its bindings.
   * `settle` runs in the join's own transaction, so what it checks still holds when it commits.
   */
  const joinClient = Effect.fn("j5.identity.joinClient")(function* <E>(input: {
    readonly issuer: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly toRegister: ReadonlyArray<string>;
    readonly keep: AuthSessionId | null;
    readonly settle: Effect.Effect<void, E>;
  }) {
    const { toRegister } = input;
    yield* requireAllowed(input.issuer);
    const discovery = yield* withHttp(Oidc.discover(input.issuer));
    const accepted = yield* withHttp(
      Oidc.secretAccepted({
        discovery,
        clientId: input.clientId,
        clientSecret: input.clientSecret,
        returnUrl: toRegister[0]!,
      }),
    );
    if (!accepted) return yield* new ClientSecretRefusedError({ clientId: input.clientId });
    const missing: Array<string> = [];
    for (const returnUrl of toRegister) {
      const registered = yield* withHttp(
        Oidc.returnUrlRegistered({ discovery, clientId: input.clientId, returnUrl }),
      );
      if (!registered) missing.push(returnUrl);
    }
    if (missing.length > 0) {
      return yield* new ReturnUrlsNotRegisteredError({
        clientId: input.clientId,
        toRegister,
        missing,
      });
    }
    const row: ConnectRow = {
      issuer: input.issuer,
      client_id: input.clientId,
      return_urls_json: encodeUrls(toRegister),
      joined_at: yield* nowIso,
    };
    // One transaction swaps the client and forgets the old one's accounts, so a sign-in that
    // commits around it is either forgotten with them or finds the new client and is refused.
    yield* changingClient
      .withPermits(1)(
        Effect.gen(function* () {
          const switched = yield* committed(
            "join J5 Connect",
            Effect.gen(function* () {
              yield* input.settle;
              const current = yield* readConnect;
              // Changing the J5 Connect is leaving the old one: whoever runs it no longer vouches
              // here. So is a new client at the same one: its refresh tokens were the old client's.
              // Joining from none also ends anything a leave that stopped part way left.
              const leaving =
                current === null ||
                current.issuer !== input.issuer ||
                current.client_id !== input.clientId;
              const lifted = leaving ? yield* forgetAccounts(input.keep) : 0;
              yield* sql`
          INSERT INTO j5_identity_connect (singleton, issuer, client_id, return_urls_json, joined_at)
          VALUES (1, ${row.issuer}, ${row.client_id}, ${row.return_urls_json}, ${row.joined_at})
          ON CONFLICT (singleton) DO UPDATE SET
            issuer = excluded.issuer,
            client_id = excluded.client_id,
            return_urls_json = excluded.return_urls_json,
            joined_at = excluded.joined_at,
            unanswered_passes = 0
        `;
              yield* sql`DELETE FROM j5_identity_join_refusal`;
              yield* sql`DELETE FROM j5_identity_policy_leave`;
              return { leaving, previous: current, lifted };
            }),
          );
          // Joining the same client again is no new join; another one leaves the one before.
          if (switched.leaving) {
            if (switched.previous !== null) {
              yield* recordAnalytics("j5.connect.left", {
                connect: connectKind(switched.previous.issuer),
              });
            }
            yield* recordAnalytics("j5.connect.joined", { connect: connectKind(input.issuer) });
          }
          yield* recordTimes("j5.connect.suspension_lifted", switched.lifted, { by: "left" });
          // The old client's devices end first, so a secret that can't be stored strands none; the
          // secret is stored even when some don't end, so the row and the secret name one client.
          const ended = switched.leaving ? yield* Effect.result(endSignIn({ every: true })) : null;
          // Only once the join holds, so a join refused at the last step leaves the old secret.
          yield* secrets.set(CLIENT_SECRET_NAME, new TextEncoder().encode(input.clientSecret));
          yield* peopleChanged;
          if (ended?._tag === "Failure") return yield* ended.failure;
        }),
      )
      .pipe(
        // A browser that goes away mid-switch must not leave the new client with the old secret.
        Effect.uninterruptible,
      );
    return toConnect(row);
  });

  const service = Identity.of({
    describe: Effect.fn("j5.identity.describe")(function* (origin) {
      const row = yield* readConnect;
      return {
        signIn:
          row === null
            ? null
            : {
                host: new URL(row.issuer).host,
                issuer: row.issuer,
                registered: registeredAt(row, origin),
              },
      };
    }),

    state: Effect.fn("j5.identity.state")(function* (sessionId) {
      const connect = yield* readConnect;
      const requests = yield* waitingRequests().pipe(
        Effect.mapError(storage("read the requests waiting")),
      );
      const [refusal] = yield* sql<{ readonly host: string; readonly account: string | null }>`
        SELECT host, account FROM j5_identity_join_refusal
      `.pipe(Effect.mapError(storage("read the last join refused")));
      const signedIn =
        sessionId === null
          ? []
          : yield* sql`
              SELECT 1 AS signed_in FROM j5_a2a_person_session
              WHERE session_id = ${sessionId} AND sign_in_account_id IS NOT NULL
            `.pipe(Effect.mapError(storage("read how this device got in")));
      return {
        connect: connect === null ? null : toConnect(connect),
        door: connect === null ? ("links" as const) : ("invitations" as const),
        requests,
        joinRefused:
          refusal === undefined ? null : { host: refusal.host, account: refusal.account },
        thisDeviceSignedIn: signedIn.length > 0,
        policy: j5ConnectPolicyOf(managedPolicy.document),
        leftByPolicy: yield* readLeftByPolicy,
        left: yield* readLeft,
      };
    }),

    returnUrls,

    join: Effect.fn("j5.identity.join")(function* (input) {
      return yield* joinClient({
        ...input,
        toRegister: yield* returnUrls(input.addresses),
        keep: null,
        settle: Effect.void,
      });
    }),

    startJoin: Effect.fn("j5.identity.startJoin")(function* (input) {
      yield* requireAllowed(input.issuer);
      if (input.returnAddress === null) return yield* new JoinNeedsAddressError({});
      const unreachable = (cause: unknown) =>
        new J5ConnectUnreachableError({ issuer: input.issuer, cause });
      yield* withHttp(Oidc.discover(input.issuer)).pipe(
        Effect.mapError((error): Oidc.OidcError | J5ConnectUnreachableError =>
          // A J5 Connect that isn't HTTPS answered, and is refused as such (AC5).
          error.status === "issuer is not https" || error.status === "endpoint is not https"
            ? error
            : unreachable(error),
        ),
      );
      const returnUrl = callbackUrl(new URL(input.returnAddress).origin);
      const toRegister = yield* returnUrls([input.returnAddress, ...input.addresses]);
      const state = Oidc.newSignIn().state;
      const name = Option.isSome(environment)
        ? (yield* environment.value.getDescriptor).label
        : "J5 server";
      const started = yield* withHttp(
        Registration.start({
          issuer: input.issuer,
          name,
          redirectUris: toRegister,
          returnUrl,
          state,
        }),
      ).pipe(Effect.mapError(unreachable));
      const now = yield* DateTime.now;
      const expiresAt = DateTime.add(now, { milliseconds: Duration.toMillis(SIGN_IN_LIFETIME) });
      yield* committed(
        "start joining J5 Connect",
        Effect.gen(function* () {
          yield* sql`DELETE FROM j5_identity_join_refusal`;
          yield* sql`DELETE FROM j5_identity_join WHERE expires_at <= ${DateTime.formatIso(now)}`;
          yield* sql`
            INSERT INTO j5_identity_join (
              state, issuer, registration_id, claim_token, return_url, return_urls_json, person_id,
              session_id, expires_at
            ) VALUES (
              ${state}, ${input.issuer}, ${started.id}, ${started.claimToken}, ${returnUrl},
              ${encodeUrls(toRegister)}, ${input.personId}, ${input.sessionId},
              ${DateTime.formatIso(expiresAt)}
            )
          `;
        }),
      );
      yield* peopleChanged;
      return started.authorizeUrl;
    }),

    completeJoin: Effect.fn("j5.identity.completeJoin")(function* (input) {
      // Only back at the address it started from.
      const which = sql`
        state = ${input.state} AND registration_id = ${input.registrationId}
        AND expires_at > ${yield* nowIso} AND return_url = ${callbackUrl(input.origin)}
      `;
      const [pending] = yield* sql<{
        readonly issuer: string;
        readonly claim_token: string;
        readonly return_url: string;
        readonly return_urls_json: string;
        readonly person_id: string | null;
        readonly session_id: AuthSessionId | null;
      }>`
        SELECT issuer, claim_token, return_url, return_urls_json, person_id, session_id
        FROM j5_identity_join WHERE ${which}
      `.pipe(Effect.mapError(storage("read a join on its way back")));
      if (pending === undefined) return yield* new SignInExpiredError({});
      // A restart under a new policy can come between the start and this return.
      yield* requireAllowed(pending.issuer);
      // J5 Connect hands a registration over once, so a replay claims nothing.
      const claimed = yield* withHttp(
        Registration.claim({
          issuer: pending.issuer,
          id: input.registrationId,
          claimToken: pending.claim_token,
        }),
      );
      // The join is taken, and its Owner checked, in the transaction that joins: a leave, or a
      // lowered Owner (AC1), before then leaves it nothing to finish.
      const settle = Effect.gen(function* () {
        const taken = yield* sql`DELETE FROM j5_identity_join WHERE ${which} RETURNING state`;
        if (taken.length === 0) return yield* new SignInExpiredError({});
        if (pending.person_id === null) return;
        const levels = yield* people
          .listLevels(ParticipantId.make(pending.person_id))
          .pipe(Effect.mapError(storage("read the joining Owner's level")));
        if (!levels.some((held) => held.level === "owner" && held.scope.kind === "server")) {
          return yield* new JoinerNotOwnerError({});
        }
      });
      if ("error" in claimed) {
        yield* committed("record a join refused", settle);
        yield* sql`
          INSERT INTO j5_identity_join_refusal (singleton, host, account, refused_at)
          VALUES (1, ${new URL(pending.issuer).host}, ${claimed.account}, ${yield* nowIso})
          ON CONFLICT (singleton) DO UPDATE SET
            host = excluded.host, account = excluded.account, refused_at = excluded.refused_at
        `.pipe(Effect.mapError(storage("record a join refused")));
        yield* peopleChanged;
        return { kind: "refused" as const };
      }
      yield* joinClient({
        issuer: pending.issuer,
        clientId: claimed.clientId,
        clientSecret: claimed.clientSecret,
        toRegister: Option.getOrElse(decodeUrls(pending.return_urls_json), () => []),
        keep: pending.session_id,
        settle,
      });
      if (pending.person_id === null) return { kind: "joined" as const };
      const url = yield* beginSignIn({
        origin: input.origin,
        appScheme: null,
        purpose: "join",
        personId: pending.person_id,
        joinSubject: claimed.subject,
      }).pipe(Effect.tapError(signInFailed("start")));
      return { kind: "sign-in" as const, url };
    }),

    leave,

    leaveAtStartup,

    startSignIn: Effect.fn("j5.identity.startSignIn")(function* ({ origin, appScheme }) {
      if (appScheme !== null && !isJ5AppLinkScheme(appScheme)) {
        return yield* new AppSchemeRefusedError({});
      }
      return yield* beginSignIn({ origin, appScheme, purpose: "pair", personId: null });
    }),

    startInvitationSignIn: Effect.fn("j5.identity.startInvitationSignIn")(function* (input) {
      const [found] = yield* sql<InvitationRow>`
        SELECT link_id, scope_kind, scope_id, level, use, offered_name, used_at, revoked_at,
          expires_at
        FROM j5_a2a_link WHERE token = ${input.token} AND kind = 'invite' AND sign_in = 1
      `.pipe(Effect.mapError(storage("read an invitation")));
      if (found === undefined) return yield* new InvitationEndedError({});
      const standing = yield* invitationStanding(found).pipe(
        Effect.mapError(storage("read an invitation")),
      );
      if (standing === "used") return yield* new InvitationUsedError({});
      if (standing === "ended") return yield* new InvitationEndedError({});
      return yield* beginSignIn({
        origin: input.origin,
        appScheme: null,
        purpose: "pair",
        personId: null,
        linkId: found.link_id,
      }).pipe(
        Effect.catchTags({
          IdentityNotJoinedError: () => Effect.fail(new InvitationEndedError({})),
        }),
      );
    }),

    startAddSignIn: Effect.fn("j5.identity.startAddSignIn")(function* (input) {
      const personId = yield* personOf(input.session);
      const [held] = yield* sql<{
        readonly display_name: string | null;
        readonly refresh_token: string | null;
      }>`
        SELECT person.display_name, account.refresh_token FROM j5_identity_account AS account
        JOIN j5_a2a_human_person AS person ON person.person_id = account.person_id
        WHERE account.person_id = ${personId}
      `.pipe(Effect.mapError(storage("read a person's sign-in")));
      // Their own account that needs a sign-in is added again, as Sign in again (AC187).
      if (held !== undefined && held.refresh_token !== null) {
        return yield* new PersonAlreadyBoundError({ personName: held.display_name });
      }
      return yield* beginSignIn({
        origin: new URL(input.returnAddress).origin,
        appScheme: null,
        purpose: "attach",
        personId,
      });
    }),

    signInStarted: Effect.fn("j5.identity.signInStarted")(function* (state) {
      const rows = yield* sql<{
        readonly purpose: string;
        readonly app_scheme: string | null;
        readonly link_id: string | null;
      }>`
        SELECT purpose, app_scheme, link_id FROM j5_identity_sign_in WHERE state = ${state}
      `.pipe(
        // Only for choosing where a failure goes; one that can't be read goes to the default.
        Effect.orElseSucceed(() => []),
      );
      const row = rows[0];
      return row === undefined
        ? null
        : {
            purpose: row.purpose,
            appScheme: isJ5AppLinkScheme(row.app_scheme) ? row.app_scheme : null,
            invitation: row.link_id !== null,
          };
    }),

    signInReturnedError: Effect.fn("j5.identity.signInReturnedError")(function* ({
      state,
      origin,
      error,
    }) {
      // Only at the address it started from, as finishing one is (`completeSignIn`).
      const ended = yield* sql`
        DELETE FROM j5_identity_sign_in
        WHERE state = ${state} AND expires_at > ${yield* nowIso}
          AND return_url = ${callbackUrl(origin)}
        RETURNING state
      `.pipe(
        // Only counted; one that can't be read is left to expire.
        Effect.orElseSucceed(() => []),
      );
      if (ended.length === 0) return;
      yield* recordAnalytics("j5.connect.sign_in_failed", {
        stage: "j5-connect" satisfies SignInStage,
        reason: callbackErrorReason(error),
      });
    }),

    completeSignIn: Effect.fn("j5.identity.completeSignIn")(function* (input) {
      // Read in the sign-in's transaction, and recorded only once it commits.
      let wasBound = false;
      let wasSuspended = false;
      let ranOut = false;
      const now = yield* nowIso;
      const arrivedAt = callbackUrl(input.origin);
      const started = yield* sql<{ readonly return_url: string }>`
        SELECT return_url FROM j5_identity_sign_in
        WHERE state = ${input.state} AND expires_at > ${now}
      `.pipe(Effect.mapError(storage("read a sign-in")));
      if (started[0] === undefined) return yield* new SignInExpiredError({});
      // Checked before the state is spent, so a wrong arrival leaves the sign-in to finish.
      if (started[0].return_url !== arrivedAt) return yield* new SignInElsewhereError({});
      // Taken once: a state replayed, or one older than ten minutes, is refused.
      const taken = yield* sql<{
        readonly nonce: string;
        readonly code_verifier: string;
        readonly app_scheme: string | null;
        readonly purpose: string;
        readonly person_id: string | null;
        readonly join_subject: string | null;
        readonly link_id: string | null;
      }>`
        DELETE FROM j5_identity_sign_in
        WHERE state = ${input.state} AND expires_at > ${now} AND return_url = ${arrivedAt}
        RETURNING nonce, code_verifier, app_scheme, purpose, person_id, join_subject, link_id
      `.pipe(Effect.mapError(storage("finish a sign-in")));
      const pending = taken[0];
      if (pending === undefined) return yield* new SignInExpiredError({});
      const appScheme = isJ5AppLinkScheme(pending.app_scheme) ? pending.app_scheme : null;
      const connect = yield* requireConnect;
      const secret = yield* clientSecret;
      const discovery = yield* withHttp(Oidc.discover(connect.issuer));
      const { identity, refreshToken } = yield* withHttp(
        Oidc.exchangeCode({
          discovery,
          clientId: connect.client_id,
          clientSecret: secret,
          code: input.code,
          returnUrl: arrivedAt,
          codeVerifier: pending.code_verifier,
          nonce: pending.nonce,
          nowMillis: yield* nowMillis,
        }),
      );
      // Refused before anything is recorded: no person is made, and nothing pairs (AC81).
      const name = accountName(identity);
      if (name === null) return yield* new AccountUnnamedError({});
      const outcome = yield* committed(
        "record a sign-in",
        Effect.gen(function* () {
          // A leave, or a switch to another J5 Connect or client, while J5 Connect answered:
          // this sign-in no longer counts.
          const current = yield* readConnect;
          if (
            current === null ||
            current.issuer !== identity.issuer ||
            current.client_id !== connect.client_id
          ) {
            return yield* new IdentityNotJoinedError({});
          }
          const at = yield* nowIso;
          yield* sql`
            INSERT INTO j5_identity_account (account_id, issuer, subject, email, name, username)
            VALUES (
              ${`account:${NodeCrypto.randomUUID()}`}, ${identity.issuer}, ${identity.subject},
              ${identity.email}, ${identity.name}, ${identity.username}
            )
            ON CONFLICT (issuer, subject) DO UPDATE SET
              email = excluded.email, name = excluded.name, username = excluded.username
          `;
          const [account] = yield* sql<AccountRow>`
            ${selectAccounts}
            WHERE account.issuer = ${identity.issuer} AND account.subject = ${identity.subject}
          `;
          if (account === undefined) return yield* Effect.die("account just written is missing");
          const standing = requestStanding(account, at);
          // J5 Connect keeps one refresh token per account and client, so this sign-in's has
          // replaced the one held here: a sign-in refused below still keeps it on the account,
          // and a bound account that needed a sign-in no longer does.
          if (account.refresh_token !== null || standing.kind === "bound") {
            yield* sql`
              UPDATE j5_identity_account SET refresh_token = ${refreshToken}
              WHERE account_id = ${account.account_id}
            `;
          }
          wasBound = standing.kind === "bound";
          wasSuspended = wasBound && account.suspended_at !== null;
          // A verified token names its account's person, whatever this sign-in was for, even one
          // that is then refused (People and access AC56).
          if (standing.kind === "bound") yield* nameFromAccount(account.person_id!, name);
          if (pending.purpose === "attach" && pending.person_id !== null) {
            return yield* attach({
              account,
              standing,
              personId: pending.person_id,
              name,
              refreshToken,
            });
          }
          if (pending.purpose === "join" && pending.person_id !== null) {
            // The joining owner signs in as the account J5 Connect approved from now on (AC3);
            // their device is already theirs, so nothing is paired. Another account, one that is
            // someone else's, or a second one for them is told as adding a sign-in tells it (AC20).
            if (identity.subject !== pending.join_subject) return { kind: "add-failed" as const };
            const attached = yield* attach({
              account,
              standing,
              personId: pending.person_id,
              name,
              refreshToken,
            });
            return attached.kind === "added" ? { kind: "joined" as const } : attached;
          }
          const pairBound = Effect.gen(function* () {
            yield* sql`
              UPDATE j5_identity_account
              SET refresh_token = ${refreshToken}, last_confirmed_at = ${at},
                suspended_at = NULL
              WHERE account_id = ${account.account_id}
            `;
            const credential = yield* mintFor(account);
            return {
              kind: "pair" as const,
              credential,
              appLink: appLinkFor(appScheme, input.origin, credential),
            };
          });
          if (pending.link_id !== null) {
            return yield* redeem({
              account,
              standing,
              linkId: pending.link_id,
              name,
              refreshToken,
              pair: pairBound,
            });
          }
          if (standing.kind === "bound") return yield* pairBound;
          const ticketFor = (requestedAt: string) =>
            issueTicket({ account, origin: input.origin, appScheme, requestedAt });
          if (standing.kind === "declined") {
            yield* sql`
              UPDATE j5_identity_account SET refresh_token = NULL, last_confirmed_at = NULL
              WHERE account_id = ${account.account_id}
            `;
            const ticket = yield* ticketFor(account.requested_at!);
            return { kind: "declined" as const, appScheme, ticket };
          }
          if (standing.kind === "ran-out") {
            ranOut = stillCounted(account);
            // Told once that it ran out; the next sign-in asks afresh.
            yield* sql`
              UPDATE j5_identity_account
              SET requested_at = NULL, refresh_token = NULL, last_confirmed_at = NULL
              WHERE account_id = ${account.account_id}
            `;
            const ticket = yield* ticketFor(standing.requestedAt);
            return { kind: "ran-out" as const, appScheme, ticket };
          }
          // Waiting, or asking afresh: the confirmed token is kept on the request, so a binding
          // is confirmed from the start.
          const requestedAt = standing.kind === "waiting" ? account.requested_at! : at;
          yield* sql`
            UPDATE j5_identity_account
            SET person_id = NULL, bound_at = NULL, refresh_token = ${refreshToken},
              last_confirmed_at = ${at}, suspended_at = NULL,
              requested_at = ${requestedAt}, declined_at = NULL
            WHERE account_id = ${account.account_id}
          `;
          const ticket = yield* ticketFor(requestedAt);
          return { kind: "waiting" as const, appScheme, ticket };
        }),
      );
      // Each moves what People or the Inbox shows: a request, an account, when it was confirmed,
      // or a suspension it lifts (J5 Connect AC52).
      if (!UNCHANGED_BY.has(outcome.kind)) yield* peopleChanged;
      // One that ends on a page saying it failed counts as failed, in its own bucket.
      const refused = REFUSED_OUTCOMES[outcome.kind];
      yield* refused === undefined
        ? recordAnalytics("j5.connect.sign_in_finished", {
            purpose: pending.purpose,
            invitation: pending.link_id !== null,
            outcome: outcome.kind,
          })
        : recordAnalytics("j5.connect.sign_in_failed", {
            stage: "finish" satisfies SignInStage,
            reason: refused,
          });
      // One already theirs, from a second tab, adds nothing.
      if (outcome.kind === "added" && !wasBound) {
        yield* recordAnalytics("j5.connect.sign_in_added", {});
      }
      if (pending.link_id !== null && outcome.kind === "pair") {
        yield* recordAnalytics("j5.connect.invitation_used", {});
      }
      if (ranOut) yield* recordAnalytics("j5.connect.request_ran_out", {});
      if (wasSuspended && LIFTED_BY.has(outcome.kind)) {
        yield* recordAnalytics("j5.connect.suspension_lifted", { by: "sign-in" });
      }
      return outcome;
    }),

    requestStatus: Effect.fn("j5.identity.requestStatus")(function* ({ ticket, wait }) {
      const ticketHash = hashTicket(ticket);
      if (wait && (yield* peekRequest(ticketHash)) === "waiting") {
        // Each change of people reads the request again; the first read follows the
        // subscription, so a decision made meanwhile is not missed.
        yield* readChanges.changes.pipe(
          Stream.map((revisions) => revisions.sharing),
          Stream.changes,
          Stream.mapEffect(() => peekRequest(ticketHash)),
          Stream.filter((kind) => kind !== "waiting"),
          Stream.runHead,
          Effect.timeoutOption(REQUEST_HOLD),
        );
      }
      const { status, ranOut } = yield* committed("read a request", answerRequest(ticketHash));
      if (ranOut) yield* recordAnalytics("j5.connect.request_ran_out", {});
      return status;
    }),

    ownSignIn: Effect.fn("j5.identity.ownSignIn")(function* (session) {
      const personId = yield* personOf(session);
      const connect = yield* readConnect;
      const [account] = yield* sql<{
        readonly email: string | null;
        readonly name: string | null;
        readonly username: string | null;
        readonly needs_sign_in: number;
        readonly confirmed_or_bound_at: string | null;
      }>`
        SELECT email, name, username,
          refresh_token IS NULL AND suspended_at IS NULL AS needs_sign_in,
          COALESCE(last_confirmed_at, bound_at) AS confirmed_or_bound_at
        FROM j5_identity_account WHERE person_id = ${personId}
      `.pipe(Effect.mapError(storage("read a person's sign-in")));
      return {
        connect:
          connect === null ? null : { host: new URL(connect.issuer).host, issuer: connect.issuer },
        account:
          account === undefined ? null : { email: account.email, name: accountName(account) },
        ...(account?.needs_sign_in === 1 && account.confirmed_or_bound_at !== null
          ? { signInNeededBy: accessEndsAt(account.confirmed_or_bound_at) }
          : {}),
        left: yield* readLeft,
      };
    }),

    grant: Effect.fn("j5.identity.grant")(function* (input) {
      yield* requireScope(sql, input.scope);
      const personId = yield* committed(
        "let an account in",
        Effect.gen(function* () {
          const account = yield* waitingRequest(input.accountId);
          // A request from before such accounts were refused at sign-in can still name no one.
          const name = accountName(account);
          if (name === null) return yield* new AccountUnnamedError({});
          const person = yield* people.createPerson({ displayName: name });
          yield* access.setLevel({
            personId: person.personId,
            scope: input.scope,
            level: input.level,
          });
          yield* sql`
            UPDATE j5_identity_account
            SET person_id = ${person.personId}, bound_at = ${yield* nowIso}, requested_at = NULL,
              declined_at = NULL, suspended_at = NULL
            WHERE account_id = ${input.accountId}
          `;
          return person.personId;
        }),
      );
      yield* peopleChanged;
      yield* recordAnalytics("j5.connect.request_let_in", {
        level: input.level,
        scope: input.scope.kind,
      });
      return personId;
    }),

    decline: Effect.fn("j5.identity.decline")(function* (accountId) {
      yield* committed(
        "decline a request",
        Effect.gen(function* () {
          yield* waitingRequest(accountId);
          yield* sql`
            UPDATE j5_identity_account
            SET declined_at = ${yield* nowIso}, refresh_token = NULL, last_confirmed_at = NULL
            WHERE account_id = ${accountId}
          `;
        }),
      );
      yield* peopleChanged;
      yield* recordAnalytics("j5.connect.request_declined", {});
    }),

    removeSignIn: Effect.fn("j5.identity.removeSignIn")(function* (personId) {
      // The account goes first, so nothing from it pairs or renews after it. Whether it was
      // suspended is read with it: removing a suspended person's sign-in lifts it (AC138).
      const { account, suspended } = yield* committed(
        "remove a sign-in",
        Effect.gen(function* () {
          // Someone already removed is gone, not lifted.
          const held = yield* sql`
            SELECT 1 AS found FROM j5_identity_account AS account
            JOIN j5_a2a_human_person AS person
              ON person.person_id = account.person_id AND person.removed_at IS NULL
            WHERE account.person_id = ${personId} AND account.suspended_at IS NOT NULL
          `;
          const removed = yield* sql<{ readonly account_id: string }>`
            UPDATE j5_identity_account
            SET person_id = NULL, bound_at = NULL, refresh_token = NULL, last_confirmed_at = NULL,
              requested_at = NULL, declined_at = NULL, suspended_at = NULL
            WHERE person_id = ${personId}
            RETURNING account_id
          `;
          return { account: removed[0], suspended: held.length > 0 };
        }),
      );
      if (account === undefined) return yield* new PersonNotBoundError({});
      if (suspended) {
        yield* recordAnalytics("j5.connect.suspension_lifted", { by: "sign-in-removed" });
      }
      yield* endSignIn({ accountId: account.account_id });
      yield* peopleChanged;
    }),

    confirmAll,

    suspended: Effect.gen(function* () {
      const connect = yield* readConnect;
      const rows = yield* sql<{
        readonly person_id: string;
        readonly person_name: string | null;
        readonly email: string | null;
        readonly last_confirmed_at: string | null;
      }>`
        SELECT account.person_id, person.display_name AS person_name, account.email,
          account.last_confirmed_at
        FROM j5_identity_account AS account
        JOIN j5_a2a_human_person AS person
          ON person.person_id = account.person_id AND person.removed_at IS NULL
        -- The first owner can't be removed (People and access AC51), so there is nothing to ask.
        WHERE account.suspended_at IS NOT NULL AND person.is_local_operator = 0
        ORDER BY account.suspended_at, person.display_name
      `.pipe(Effect.mapError(storage("read who is suspended")));
      return {
        host: connect === null ? null : new URL(connect.issuer).host,
        people: rows.map((row) => ({
          personId: row.person_id,
          personName: row.person_name,
          email: row.email,
          lastConfirmedAt: toDateTime(row.last_confirmed_at),
        })),
      };
    }).pipe(Effect.withSpan("j5.identity.suspended")),

    signInsNeeded: Effect.fn("j5.identity.signInsNeeded")(function* (input) {
      const connect = yield* readConnect;
      if (connect === null) return { host: null, issuer: null, you: null, people: [] };
      const rows = yield* sql<{
        readonly person_id: string;
        readonly person_name: string | null;
        readonly email: string | null;
        readonly name: string | null;
        readonly username: string | null;
        readonly confirmed_or_bound_at: string;
        readonly first_owner: number;
      }>`
        SELECT account.person_id, person.display_name AS person_name, account.email,
          account.name, account.username,
          COALESCE(account.last_confirmed_at, account.bound_at) AS confirmed_or_bound_at,
          person.is_local_operator AS first_owner
        FROM j5_identity_account AS account
        JOIN j5_a2a_human_person AS person
          ON person.person_id = account.person_id AND person.removed_at IS NULL
        WHERE account.refresh_token IS NULL AND account.suspended_at IS NULL
        ORDER BY confirmed_or_bound_at, person.display_name
      `.pipe(Effect.mapError(storage("read who needs to sign in again")));
      const own = rows.find((row) => row.person_id === input.personId);
      return {
        host: new URL(connect.issuer).host,
        issuer: connect.issuer,
        you:
          own === undefined
            ? null
            : {
                account: own.email ?? accountName(own),
                accessEndsAt: accessEndsAt(own.confirmed_or_bound_at),
                firstOwner: own.first_owner === 1,
              },
        people: input.owner
          ? rows
              .filter((row) => row.person_id !== input.personId)
              .map((row) => ({
                personId: row.person_id,
                personName: row.person_name,
                email: row.email,
                accessEndsAt: accessEndsAt(row.confirmed_or_bound_at),
              }))
          : [],
      };
    }),

    suspensionOf: Effect.fn("j5.identity.suspensionOf")(function* (session) {
      const suspension = yield* sessionSuspension(sql, session).pipe(
        Effect.mapError(storage("read whether a device is suspended")),
      );
      if (suspension === null) return null;
      const connect = yield* readConnect;
      return {
        host: connect === null ? null : new URL(connect.issuer).host,
        email: suspension.email,
        lastConfirmedAt: toDateTime(suspension.lastConfirmedAt),
      };
    }),

    leaveWarning: Effect.gen(function* () {
      const connect = yield* readConnect;
      if (connect === null) return { warning: null };
      const now = yield* nowIso;
      const signedOut = yield* sql<{ readonly name: string | null; readonly email: string | null }>`
        SELECT person.display_name AS name, account.email
        FROM j5_identity_account AS account
        JOIN j5_a2a_human_person AS person ON person.person_id = account.person_id
        WHERE person.removed_at IS NULL
        ORDER BY person.display_name IS NULL, person.display_name, account.email
      `.pipe(Effect.mapError(storage("read who signs in")));
      const [invitations] = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM j5_a2a_link
        WHERE sign_in = 1 AND revoked_at IS NULL AND expires_at > ${now}
          AND (use = 'many' OR used_at IS NULL)
      `.pipe(Effect.mapError(storage("count the open invitations")));
      const waiting = yield* waitingRequests().pipe(
        Effect.mapError(storage("read the requests waiting")),
      );
      return {
        warning: {
          host: new URL(connect.issuer).host,
          issuer: connect.issuer,
          clientId: connect.client_id,
          signedOut: signedOut.map((row) => ({ name: row.name, email: row.email })),
          waiting: waiting.length,
          invitations: invitations?.count ?? 0,
        },
      };
    }).pipe(Effect.withSpan("j5.identity.leaveWarning")),

    leftOf: Effect.fn("j5.identity.leftOf")(function* (sessionId) {
      const [row] = yield* sql<{ readonly host: string }>`
        SELECT host FROM j5_identity_left_session WHERE session_id = ${sessionId}
      `.pipe(Effect.mapError(storage("read whether leaving signed a device out")));
      return row === undefined ? null : { host: row.host };
    }),
  });

  // A sign-in that fails is counted where it starts and where it finishes (AC53). Untraced: each
  // method it wraps has its own span.
  return Identity.of({
    ...service,
    startSignIn: Effect.fnUntraced(
      function* (input) {
        return yield* service.startSignIn(input);
      },
      Effect.tapError(signInFailed("start")),
    ),
    startInvitationSignIn: Effect.fnUntraced(
      function* (input) {
        return yield* service.startInvitationSignIn(input);
      },
      Effect.tapError(signInFailed("start")),
    ),
    startAddSignIn: Effect.fnUntraced(
      function* (input) {
        return yield* service.startAddSignIn(input);
      },
      Effect.tapError(signInFailed("start")),
    ),
    completeSignIn: Effect.fnUntraced(
      function* (input) {
        return yield* service.completeSignIn(input);
      },
      Effect.tapError(signInFailed("finish")),
    ),
  });
});

// `ReadChanges.layer` is the one the rest of the server provides, so it is the same instance
// (see `a2a/runtimeLayer.ts`).
export const layer = Layer.effect(Identity, make).pipe(Layer.provide(ReadChanges.layer));

/**
 * The hourly confirmation, started with the server and stopped with it. A J5 Connect the policy
 * no longer allows is left first, so no refresh token goes to it; a failed leave stops startup.
 */
export const confirmationLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const identity = yield* Identity;
    yield* identity.leaveAtStartup;
    yield* identity.confirmAll.pipe(
      Effect.catchCause((cause) => Effect.logWarning("J5 Connect confirmation failed", { cause })),
      Effect.repeat(Schedule.spaced(CONFIRMATION_INTERVAL)),
      Effect.forkScoped,
    );
  }),
);
