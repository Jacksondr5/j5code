import type { EnvironmentId } from "@t3tools/contracts";

import { readEnvironment } from "../state/environments";

/** The name this client shows for a server, for words that name it; `null` before it is known. */
export const serverLabel = (environmentId: EnvironmentId | null): string | null =>
  environmentId === null ? null : (readEnvironment(environmentId)?.label ?? null);
