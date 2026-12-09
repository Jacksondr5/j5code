import * as Schema from "effect/Schema";

/**
 * A J5 client action the server refused or could not finish. `code` is the refusal's stable name
 * (`CrewProposalNotOpenError`, `peer_unreachable`, ...) and `message` is what the person reads.
 */
export class J5ActionError extends Schema.TaggedError<J5ActionError>()("J5ActionError", {
  code: Schema.String,
  message: Schema.String,
}) {}

/**
 * The `code` of a failure that is the server's own rather than a refusal: the server logged its
 * cause, and the client says in its own words that the server ran into a problem.
 */
export const J5_ACTION_FAILED = "J5ActionFailedError";

/**
 * What the server says when it refuses something because it isn't shared with the connection's
 * person, as upstream's `EnvironmentAuthorizationError` or a J5 refusal. Clients match it to say so
 * in the person's language, naming the server.
 */
export const J5_NOT_SHARED_MESSAGE = "This is not shared with you on this server.";

/**
 * The refusals of J5 Connect, people and links that each client words itself, in the person's
 * language and naming the server by its label. The server's `message` stays for the CLI and logs.
 */
export type J5PeopleRefusalCode =
  | "IdentityNotJoinedError"
  | "J5ConnectPolicyRefusedError"
  | "OidcError"
  | "J5ConnectUnreachableError"
  | "JoinNeedsAddressError"
  | "AccountNotFoundError"
  | "AccountUnnamedError"
  | "PersonAlreadyBoundError"
  | "PersonNotBoundError"
  | "NoPersonError"
  | "AddressNotRegisteredError"
  | "SignInSessionsLiveError"
  | "PersonNotFoundError"
  | "PersonNameError"
  | "PersonNamedByAccountError"
  | "FirstOwnerFixedError"
  | "NotYoursToLeaveError"
  | "NotTheFirstOwnerError"
  | "OwnerOutsideServerError"
  | "ScopeNotFoundError"
  | "ScopeNotSharedError"
  | "DeviceNotAPersonsError"
  | "NotAPersonError"
  | "LinkForManyIsViewerError"
  | "LinkNotFoundError"
  | "OwnerNameNeededError"
  | "SharingNeedsJ5ConnectError"
  | "AccessRenewalError"
  | "AccessRenewalUnchangedError"
  | "AccessRenewalSavedError"
  | "PersonNotRemovedError";
