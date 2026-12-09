import type { EnvironmentId } from "@t3tools/contracts";

import { appAtomRegistry } from "../state/atom-registry";
import { environmentPresentations } from "../state/presentation";

/** The name this device shows for a server, for words that name it; `null` before it is known. */
export const serverLabel = (environmentId: EnvironmentId | null): string | null =>
  environmentId === null
    ? null
    : (appAtomRegistry.get(environmentPresentations.presentationAtom(environmentId))?.entry.target
        .label ?? null);
