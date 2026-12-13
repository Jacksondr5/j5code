import { useAtomValue } from "@effect/atom-react";
import { sharingAllowsServerRead } from "@t3tools/client-runtime/j5/sharing";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";

import { serverEnvironment } from "../../state/server";
import { environmentSession, sessionHasScope } from "../../state/session";
import { j5Sharing } from "./guestAccess";

const linkedThreadAccess = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get) => {
    if (environmentId === null) return false;
    const config = get(serverEnvironment.configValueAtom(environmentId));
    if (config === null) return null;
    if (!offersLinkedEnvironments(config)) return false;
    const access = get(j5Sharing.connectionAccess(environmentId));
    if (access === null) return null;
    return (
      sharingAllowsServerRead(access, "linkedThreads") &&
      sessionHasScope(
        get(environmentSession.sessionStateAtom(environmentId)),
        AuthOrchestrationReadScope,
      )
    );
  }).pipe(Atom.withLabel(`mobile-j5:access:linked-threads:${environmentId}`)),
);

export function useLinkedThreadAccess(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const allowed = useAtomValue(linkedThreadAccess(environmentId));
  return {
    allowed: allowed === true,
    get error() {
      return allowed === false
        ? new Error(
            gt("You need Owner access and Linked environments turned on to read through a link."),
          )
        : null;
    },
  };
}
