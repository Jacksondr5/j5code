/**
 * J5 Connect's usage events (J5 Connect AC53). Every property is a closed set of words or a count:
 * no name, email, issuer URL or account id (AC55).
 */
import { PUBLIC_J5_CONNECT_HOST } from "@t3tools/contracts/j5";

export type ConnectKind = "public" | "company";

/** Whether `issuer` is the public J5 Connect or a company's; the issuer itself is never sent. */
export const connectKind = (issuer: string): ConnectKind =>
  new URL(issuer).host === PUBLIC_J5_CONNECT_HOST ? "public" : "company";

/** Where a sign-in failed: starting it, J5 Connect sending the person back, or finishing it. */
export type SignInStage = "start" | "j5-connect" | "finish";

/**
 * The sign-ins that finish on a page telling the person it failed, with their bucket. Every other
 * outcome finished: paired, waiting, told of a decline or a request that ran out, added, joined.
 */
export const REFUSED_OUTCOMES: Readonly<Record<string, string>> = {
  "add-failed": "add-failed",
  taken: "account-taken",
  "invitation-used": "invitation",
  "invitation-ended": "invitation",
};

/**
 * The bucket for the OAuth `error` J5 Connect sends a browser back with. `access_denied` is the
 * person cancelling there; any other is J5 Connect failing or refusing the request.
 */
export const callbackErrorReason = (error: string) =>
  error === "access_denied" ? "cancelled" : "j5-connect";

/** A sign-in failure in broad buckets, from the error's tag alone. */
export const failureReason = (error: unknown): string => {
  const tag =
    typeof error === "object" && error !== null && "_tag" in error ? String(error._tag) : "";
  switch (tag) {
    case "SignInExpiredError":
      return "expired";
    case "SignInElsewhereError":
    case "AddressNotRegisteredError":
      return "address";
    case "IdentityNotJoinedError":
      return "not-joined";
    case "OidcError":
    case "J5ConnectUnreachableError":
      return "j5-connect";
    case "AccountUnnamedError":
      return "unnamed";
    case "InvitationUsedError":
    case "InvitationEndedError":
      return "invitation";
    case "PersonAlreadyBoundError":
      return "already-signed-in";
    case "AppSchemeRefusedError":
      return "app";
    default:
      return "server";
  }
};
