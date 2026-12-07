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
  | "InvitationNeedsJ5ConnectError"
  | "AccessRenewalError"
  | "AccessRenewalUnchangedError"
  | "AccessRenewalSavedError"
  | "PersonNotRemovedError";
