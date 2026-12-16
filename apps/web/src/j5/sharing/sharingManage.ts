import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { J5_ACCESS_WS_METHODS, J5_PEOPLE_WS_METHODS } from "@t3tools/contracts/j5";
import {
  CHANGE_SAVED_TITLE,
  changeSaved,
  changeSavedWords,
  isOwnerAccess,
  refusalWords,
} from "@t3tools/client-runtime/j5/sharing";
import { msg } from "gt-react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { readEnvironment } from "../../state/environments";
import { m, type MessageResolver } from "../../i18n/messages";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { j5Environment, j5Sharing } from "../state";

const command = <Tag extends Parameters<typeof createEnvironmentRpcCommand>[1]["tag"]>(tag: Tag) =>
  createEnvironmentRpcCommand(connectionAtomRuntime, { label: `environment-data:${tag}`, tag });

/**
 * What a person does about people and access on one server (People and access). Each command's
 * `permissionAtom` says whether this device holds what the request needs there: an Owner's
 * changes need upstream's "Manage access", which only an Owner's devices hold, and a person's
 * own requests need only what every device holds. The server checks again when each runs.
 */
export const sharingManage = {
  /** Everyone on the server, for an Owner. */
  people: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:j5-people:list",
    tag: J5_PEOPLE_WS_METHODS.listPeople,
    staleTimeMs: 0,
    // The server moves this when a person, level, device or link changes, here or on another
    // client; a link that expires by time does not move it.
    refreshTrigger: j5Environment.rereadOn("sharing"),
  }),
  links: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:j5-people:links",
    tag: J5_PEOPLE_WS_METHODS.listLinks,
    staleTimeMs: 0,
    refreshTrigger: j5Environment.rereadOn("sharing"),
  }),
  /** Who reaches one thread or project, for anyone who reaches it (AC26). */
  scopePeople: j5Sharing.scopePeople,
  scopePeopleChanges: j5Sharing.scopePeopleChanges,
  setLevel: command(J5_PEOPLE_WS_METHODS.setLevel),
  removeLevel: command(J5_PEOPLE_WS_METHODS.removeLevel),
  removePerson: command(J5_PEOPLE_WS_METHODS.removePerson),
  renamePerson: command(J5_PEOPLE_WS_METHODS.renamePerson),
  renameSelf: command(J5_PEOPLE_WS_METHODS.renameSelf),
  revokeDevice: command(J5_PEOPLE_WS_METHODS.revokeDevice),
  createLink: command(J5_PEOPLE_WS_METHODS.createLink),
  revokeLink: command(J5_PEOPLE_WS_METHODS.revokeLink),
  setFirstOwnerName: command(J5_ACCESS_WS_METHODS.setFirstOwnerName),
  leave: command(J5_ACCESS_WS_METHODS.leave),
  markRetiredLinksSeen: command(J5_ACCESS_WS_METHODS.markRetiredLinksSeen),
};

export const peopleQuery = (environmentId: EnvironmentId) =>
  sharingManage.people({ environmentId, input: {} });
export const linksQuery = (environmentId: EnvironmentId) =>
  sharingManage.links({ environmentId, input: {} });

/** Reads the server's people, links and this connection's own access again after a change here. */
export function refreshSharing(environmentId: EnvironmentId) {
  appAtomRegistry.refresh(peopleQuery(environmentId));
  appAtomRegistry.refresh(linksQuery(environmentId));
  j5Sharing.refreshConnectionAccess(appAtomRegistry, environmentId);
}

/**
 * Why the server refused, in words: this client's own for a refusal it knows, naming the server
 * by its label, or else what the server said.
 */
export function refusalMessage(
  result: Parameters<typeof squashAtomCommandFailure>[0],
  environmentId: EnvironmentId,
): string {
  const error = squashAtomCommandFailure(result);
  const known = refusalWords(error, readEnvironment(environmentId)?.label ?? null, m);
  if (known !== null) return known;
  return error instanceof Error && error.message.trim() !== ""
    ? error.message
    : m(msg("The server did not say why."));
}

/**
 * The toast for a change that failed, under `title`; or, when it saved and only a device is left
 * to sign out, under a title that says it saved.
 */
export function failureToast(
  result: Parameters<typeof squashAtomCommandFailure>[0],
  environmentId: EnvironmentId,
  title: string,
) {
  const server = readEnvironment(environmentId)?.label ?? null;
  return changeSaved(squashAtomCommandFailure(result)) && server !== null
    ? {
        type: "warning" as const,
        title: m(CHANGE_SAVED_TITLE),
        description: m(
          changeSavedWords(
            server,
            isOwnerAccess(appAtomRegistry.get(j5Sharing.connectionAccess(environmentId))),
          ),
        ),
      }
    : { type: "error" as const, title, description: refusalMessage(result, environmentId) };
}

/** A read's failure in words, as `refusalMessage` words an action's; `null` while it hasn't failed. */
export function readFailureMessage(
  view: { readonly error: string | null; readonly failure: unknown },
  environmentId: EnvironmentId | null,
  resolve: MessageResolver,
): string | null {
  if (view.error === null) return null;
  const server = environmentId === null ? null : (readEnvironment(environmentId)?.label ?? null);
  return refusalWords(view.failure, server, resolve) ?? view.error;
}
