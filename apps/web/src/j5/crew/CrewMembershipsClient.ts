import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { replaceCrewMemberships } from "@t3tools/client-runtime/j5/crew-memberships";
import { createScopedThreadReadStore } from "@t3tools/client-runtime/j5/scopedThreadReadStore";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import type { CrewMembershipEntry, ThreadCrewMembership } from "@t3tools/contracts/j5";
import * as Cause from "effect/Cause";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { m, type MessageResolver } from "~/i18n/messages";

import { j5Environment } from "../state";
import { runJ5Command } from "../runCommand";

export type { CrewMembershipEntry, ThreadCrewMembership } from "@t3tools/contracts/j5";

/**
 * Sidebar identity for a Crew relation: a member's chip names its Crew and seat; a Captain gets
 * the anchor mark, with the live Crews it commands in the tooltip.
 */
export function presentCrewMembership(
  membership: ThreadCrewMembership | undefined,
  resolve: MessageResolver = m,
):
  | { readonly kind: "seat"; readonly label: string; readonly title: string }
  | { readonly kind: "captain"; readonly title: string }
  | null {
  if (membership === undefined) return null;
  if (membership.kind === "member")
    return {
      kind: "seat",
      label: `${membership.crew.crewName} · ${membership.seat}`,
      title: resolve(
        msg("Seat {seat} of crew {crewName}", {
          seat: membership.seat,
          crewName: membership.crew.crewName,
        }),
      ),
    };
  if (membership.crews.length === 0) return null;
  return {
    kind: "captain",
    title: resolve(
      msg("Commands {crews}", { crews: membership.crews.map((crew) => crew.crewName).join(", ") }),
    ),
  };
}

const store = createScopedThreadReadStore<ThreadCrewMembership, CrewMembershipEntry>({
  load: async (environmentId, threadIds) => {
    const result = await runJ5Command(j5Environment.listCrewMemberships, {
      environmentId,
      input: { threadIds },
    });
    if (result._tag === "Failure") throw Cause.squash(result.cause);
    return result.value.entries;
  },
  replace: replaceCrewMemberships,
});

/**
 * Called by `useThreadRowReads` whenever the row set changes; incremental, so a shells or
 * connection change reads only the rows not yet answered for (an empty answer counts). A thread
 * can gain or lose a Crew at any time: a Crew change re-reads the rows the roster names as
 * involved (`createFleetRowRefresher`).
 */
export const requestCrewMemberships = (
  refs: ReadonlyArray<ScopedThreadRef>,
  connections: ReadonlyMap<EnvironmentId, PreparedConnection | null>,
  force = false,
) => {
  store.setConnections(connections);
  store.request(refs, force);
};

/**
 * The re-read a Crew change causes: the rows the roster says sit in or command a Crew, plus every row
 * still showing a chip, so a Captain whose last Crew retired (here or on another device) is
 * re-read once more and its chip clears rather than staying until reload.
 */
export const refreshCrewMembershipRows = (refs: ReadonlyArray<ScopedThreadRef>) =>
  store.refreshRows(refs, { held: true });

export function useCrewMembership(
  ref: ScopedThreadRef | undefined,
): ThreadCrewMembership | undefined {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return ref === undefined ? undefined : snapshot.get(scopedThreadKey(ref));
}
