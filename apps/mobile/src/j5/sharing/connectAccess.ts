import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  executeAtomQuery,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  type AccessRequest,
  J5_IDENTITY_WS_METHODS,
  J5_PEOPLE_WS_METHODS,
} from "@t3tools/contracts/j5";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { j5Environment } from "../state";
import { ownedEnvironmentIdsAtom } from "./guestAccess";

/**
 * What an Owner decides from the phone's Inbox about J5 Connect (admin design, "Surfaces →
 * Mobile"): who is waiting to be let in, and removing someone suspended. Joining, leaving,
 * inviting and sign-ins stay on web and desktop, which have the People page.
 */
export const connectAccess = {
  identity: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "mobile-j5-identity:get",
    tag: J5_IDENTITY_WS_METHODS.getIdentity,
    staleTimeMs: 0,
    // A sign-in, a request or a decision moves the same revision as a change of people.
    refreshTrigger: j5Environment.rereadOn("sharing"),
  }),
  grant: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: `mobile-j5:${J5_IDENTITY_WS_METHODS.grant}`,
    tag: J5_IDENTITY_WS_METHODS.grant,
  }),
  decline: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: `mobile-j5:${J5_IDENTITY_WS_METHODS.decline}`,
    tag: J5_IDENTITY_WS_METHODS.decline,
  }),
  removePerson: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: `mobile-j5:${J5_PEOPLE_WS_METHODS.removePerson}`,
    tag: J5_PEOPLE_WS_METHODS.removePerson,
  }),
};

const identityQuery = (environmentId: EnvironmentId) =>
  connectAccess.identity({ environmentId, input: {} });

export interface ScopedAccessRequests {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly connected: boolean;
  /** The J5 Connect's issuer; `null` once the server has left it. */
  readonly issuer: string | null;
  readonly requests: ReadonlyArray<AccessRequest>;
}

/**
 * The servers this person owns with accounts waiting to be let in (J5 Connect AC15, Inbox AC26).
 * Only an owned, enabled server is asked; one that has not answered counts as having none, and
 * `incomplete` says a connected one is still being asked.
 */
export const ownedAccessRequestsAtom = Atom.make((get) => {
  const waiting: Array<ScopedAccessRequests> = [];
  let incomplete = false;
  const entries = get(environmentCatalog.catalogValueAtom).entries;
  const connected = get(connectedEnvironmentIdsAtom);
  for (const environmentId of get(ownedEnvironmentIdsAtom)) {
    if (entries.get(environmentId)?.enabled !== true) continue;
    const result = get(identityQuery(environmentId));
    if (result._tag === "Initial" && connected.includes(environmentId)) incomplete = true;
    const identity = AsyncResult.getOrElse(result, () => null);
    if (identity !== null && identity.requests.length > 0) {
      waiting.push({
        environmentId,
        // Named by its label, never "this server" (admin design, Words).
        environmentLabel: entries.get(environmentId)?.target.label ?? "…",
        connected: connected.includes(environmentId),
        issuer: identity.connect?.issuer ?? null,
        requests: identity.requests,
      });
    }
  }
  return { waiting, incomplete };
}).pipe(Atom.withLabel("mobile-j5:identity:owned-access-requests"));

/** The owned servers that are switched on; a switched-off server is not asked. */
const askableOwnedIds = (): ReadonlyArray<EnvironmentId> => {
  const entries = appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries;
  return [...appAtomRegistry.get(ownedEnvironmentIdsAtom)].filter(
    (id) => entries.get(id)?.enabled === true,
  );
};

/** Reads the waiting requests again: one server's, or every owned, switched-on server's. */
export function refreshOwnedIdentities(environmentId?: EnvironmentId) {
  for (const id of environmentId === undefined ? askableOwnedIds() : [environmentId]) {
    appAtomRegistry.refresh(identityQuery(id));
  }
}

/** Reads every owned, switched-on server's waiting requests again, and settles when all answer. */
export const readOwnedIdentities = () =>
  Promise.all(
    askableOwnedIds().map((id) =>
      executeAtomQuery(appAtomRegistry, identityQuery(id), {
        refresh: true,
        reportFailure: false,
        reportDefect: false,
      }),
    ),
  );
