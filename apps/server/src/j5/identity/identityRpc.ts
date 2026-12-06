import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts";
import {
  type AccountIdRequest,
  type GrantAccountRequest,
  J5_IDENTITY_WS_METHODS,
  type RemoveSignInRequest,
  type StartAddSignInRequest,
  type StartJoinRequest,
  type J5PeopleRefusalCode,
} from "@t3tools/contracts/j5";
import * as Effect from "effect/Effect";

import { failAsJ5ActionError } from "../rpcActionError.ts";
import { type PersonAccess, reachPersonId, type SessionIdentity } from "../sharing/PersonAccess.ts";
import type { Identity } from "./Identity.ts";

/**
 * Reading who signed in needs upstream's permission to see who has access; joining, leaving and
 * deciding who an account is need its Manage access, which only an Owner's devices hold. A person
 * reads and adds their own sign-in with what every device holds, the only two the access gate
 * lets a narrowed connection reach.
 */
export const IDENTITY_RPC_SCOPES = {
  [J5_IDENTITY_WS_METHODS.getIdentity]: AuthAccessReadScope,
  [J5_IDENTITY_WS_METHODS.startJoin]: AuthAccessWriteScope,
  [J5_IDENTITY_WS_METHODS.leave]: AuthAccessWriteScope,
  [J5_IDENTITY_WS_METHODS.grant]: AuthAccessWriteScope,
  [J5_IDENTITY_WS_METHODS.decline]: AuthAccessWriteScope,
  [J5_IDENTITY_WS_METHODS.removeSignIn]: AuthAccessWriteScope,
  [J5_IDENTITY_WS_METHODS.getOwnSignIn]: AuthOrchestrationReadScope,
  [J5_IDENTITY_WS_METHODS.startAddSignIn]: AuthOrchestrationReadScope,
} as const;

const refused = failAsJ5ActionError({
  refusals: [
    "J5ConnectPolicyRefusedError",
    "OidcError",
    "JoinNeedsAddressError",
    "J5ConnectUnreachableError",
    "AccountNotFoundError",
    "PersonAlreadyBoundError",
    "PersonNotBoundError",
    "NoPersonError",
    "IdentityNotJoinedError",
    "AddressNotRegisteredError",
    "SignInSessionsLiveError",
    "PersonNameError",
    "PersonNameTakenError",
    "OwnerOutsideServerError",
    "ScopeNotFoundError",
    "AccessRenewalError",
  ] satisfies ReadonlyArray<J5PeopleRefusalCode>,
  failed: "Sign-in could not be read or changed.",
});

export const makeIdentityRpcHandlers = (input: {
  readonly identity: Identity["Service"];
  readonly people: PersonAccess["Service"];
  readonly session: SessionIdentity;
}) => {
  const { identity, people, session } = input;
  return {
    [J5_IDENTITY_WS_METHODS.getIdentity]: () =>
      identity.state(session.sessionId).pipe(Effect.catch(refused)),
    [J5_IDENTITY_WS_METHODS.startJoin]: Effect.fn("j5.identity.rpc.startJoin")(function* (
      request: StartJoinRequest,
    ) {
      // The Owner joining, whose account becomes their sign-in.
      const personId = reachPersonId(yield* people.sessionReach(session));
      const authorizationUrl = yield* identity.startJoin({
        issuer: request.issuer,
        returnAddress: request.returnAddress,
        addresses: request.addresses ?? [],
        personId,
        sessionId: session.sessionId,
      });
      return { authorizationUrl };
    }, Effect.catch(refused)),
    [J5_IDENTITY_WS_METHODS.leave]: () =>
      identity.leave(session.sessionId).pipe(Effect.as({}), Effect.catch(refused)),
    [J5_IDENTITY_WS_METHODS.grant]: (request: GrantAccountRequest) =>
      identity.grant(request).pipe(
        Effect.map((personId) => ({ personId })),
        Effect.catch(refused),
      ),
    [J5_IDENTITY_WS_METHODS.decline]: (request: AccountIdRequest) =>
      identity.decline(request.accountId).pipe(Effect.as({}), Effect.catch(refused)),
    [J5_IDENTITY_WS_METHODS.removeSignIn]: (request: RemoveSignInRequest) =>
      identity.removeSignIn(request.personId).pipe(Effect.as({}), Effect.catch(refused)),
    [J5_IDENTITY_WS_METHODS.getOwnSignIn]: () =>
      identity.ownSignIn(session).pipe(Effect.catch(refused)),
    [J5_IDENTITY_WS_METHODS.startAddSignIn]: (request: StartAddSignInRequest) =>
      identity.startAddSignIn({ session, returnAddress: request.returnAddress }).pipe(
        Effect.map((authorizationUrl) => ({ authorizationUrl })),
        Effect.catch(refused),
      ),
  };
};
