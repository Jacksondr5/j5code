import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { type AccessRequest, J5_IDENTITY_WS_METHODS } from "@t3tools/contracts/j5";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { j5Environment } from "../state";
import { ownedEnvironmentIdsAtom } from "./access";

const command = <Tag extends Parameters<typeof createEnvironmentRpcCommand>[1]["tag"]>(tag: Tag) =>
  createEnvironmentRpcCommand(connectionAtomRuntime, { label: `environment-data:${tag}`, tag });

/**
 * Sign-in through J5 Connect on one server: for its Owners, the J5 Connect it joined and who is
 * waiting to be let in; for anyone, their own sign-in. Owners' changes need upstream's "Manage
 * access"; adding a sign-in to yourself needs what every device holds.
 */
export const identityManage = {
  identity: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:j5-identity:get",
    tag: J5_IDENTITY_WS_METHODS.getIdentity,
    staleTimeMs: 0,
    // A sign-in, a request or a decision moves the same revision as a change of people.
    refreshTrigger: j5Environment.rereadOn("sharing"),
  }),
  ownSignIn: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:j5-identity:own",
    tag: J5_IDENTITY_WS_METHODS.getOwnSignIn,
    staleTimeMs: 0,
    refreshTrigger: j5Environment.rereadOn("sharing"),
  }),
  startJoin: command(J5_IDENTITY_WS_METHODS.startJoin),
  leave: command(J5_IDENTITY_WS_METHODS.leave),
  grant: command(J5_IDENTITY_WS_METHODS.grant),
  decline: command(J5_IDENTITY_WS_METHODS.decline),
  removeSignIn: command(J5_IDENTITY_WS_METHODS.removeSignIn),
  startAddSignIn: command(J5_IDENTITY_WS_METHODS.startAddSignIn),
};

export const identityQuery = (environmentId: EnvironmentId) =>
  identityManage.identity({ environmentId, input: {} });

export const ownSignInQuery = (environmentId: EnvironmentId) =>
  identityManage.ownSignIn({ environmentId, input: {} });

export function refreshIdentity(environmentId: EnvironmentId) {
  appAtomRegistry.refresh(identityQuery(environmentId));
  appAtomRegistry.refresh(ownSignInQuery(environmentId));
}

/** Reads again the requests the Inbox lists: one server's, or every owned server's. */
export function refreshOwnedIdentities(environmentId?: EnvironmentId) {
  const owned = appAtomRegistry.get(ownedEnvironmentIdsAtom);
  for (const id of environmentId === undefined ? owned : [environmentId]) {
    appAtomRegistry.refresh(identityQuery(id));
  }
}

/**
 * The servers this person owns with accounts waiting to be let in, for the Inbox (J5 Connect
 * AC15). A server that has not answered counts as having none.
 */
export const ownedAccessRequestsAtom = Atom.make((get) => {
  const waiting: Array<{
    readonly environmentId: EnvironmentId;
    readonly requests: ReadonlyArray<AccessRequest>;
  }> = [];
  for (const environmentId of get(ownedEnvironmentIdsAtom)) {
    const identity = AsyncResult.getOrElse(get(identityQuery(environmentId)), () => null);
    if (identity !== null && identity.requests.length > 0) {
      waiting.push({ environmentId, requests: identity.requests });
    }
  }
  return waiting;
}).pipe(Atom.withLabel("j5:identity:owned-access-requests"));

/**
 * Whether an owned server's requests aren't known yet, while its first read is in flight: the bell
 * and the Inbox then don't claim nothing is waiting. A read refused for good counts as none.
 */
export const ownedAccessRequestsIncompleteAtom = Atom.make((get) =>
  [...get(ownedEnvironmentIdsAtom)].some((environmentId) =>
    AsyncResult.isInitial(get(identityQuery(environmentId))),
  ),
).pipe(Atom.withLabel("j5:identity:owned-access-requests-incomplete"));
