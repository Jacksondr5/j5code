import { sharingAllowsServerRead } from "@t3tools/client-runtime/j5/sharing";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { environmentSession, sessionHasScope } from "../../state/session";
import { j5Sharing } from "../state";

export const linkedThreadAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      sharingAllowsServerRead(get(j5Sharing.connectionAccess(environmentId)), "linkedThreads") &&
      sessionHasScope(
        get(environmentSession.sessionStateAtom(environmentId)),
        AuthOrchestrationReadScope,
      ),
  ).pipe(Atom.withLabel(`j5:links:thread-access:${environmentId}`)),
);
