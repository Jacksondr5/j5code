import { type KnownConnectionAccess, sharingAllowsStart } from "@t3tools/client-runtime/j5/sharing";

/**
 * Whether upstream's "Add project" is shown: withheld only once every server has said this
 * person's level adds no project there. A server that runs T3 Code, has not answered yet, or
 * holds a session that is no person's withholds nothing, and neither does having no server.
 */
export const addProjectOffered = (accesses: ReadonlyArray<KnownConnectionAccess>): boolean =>
  accesses.length === 0 || accesses.some((access) => sharingAllowsStart(access, null));

/**
 * The server whose workflows the Workflows page is asked for and this person is kept from, or
 * `null`: the one the address names, or with none named, the first when they are kept from all.
 * `narrow` holds only servers known to share less than the whole server with this person.
 */
export function workflowsWithheldOn<Id>(input: {
  readonly asked: Id | null;
  readonly connected: ReadonlyArray<Id>;
  readonly narrow: ReadonlySet<Id>;
}): Id | null {
  const { asked, connected, narrow } = input;
  if (asked !== null) return narrow.has(asked) ? asked : null;
  return connected.length > 0 && connected.every((id) => narrow.has(id)) ? connected[0]! : null;
}
