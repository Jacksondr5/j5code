import { type KnownConnectionAccess, sharingAllowsStart } from "@t3tools/client-runtime/j5/sharing";

/**
 * Whether upstream's "Add project" is shown: withheld only once every server has said this
 * person's level adds no project there. A server that runs T3 Code, has not answered yet, or
 * holds a session that is no person's withholds nothing, and neither does having no server.
 */
export const addProjectOffered = (accesses: ReadonlyArray<KnownConnectionAccess>): boolean =>
  accesses.length === 0 || accesses.some((access) => sharingAllowsStart(access, null));
