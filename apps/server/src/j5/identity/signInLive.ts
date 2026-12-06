import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Whether a J5 Connect account still vouches for its person: bound to them. Read inside the write
 * transaction that pairs or renews a session from it, so an unbind or leave that commits first
 * refuses the session, and one that commits after finds the session to end. A suspension doesn't
 * end it: the gate refuses a suspended person's sessions, which stay for when it lifts.
 */
export const signInLive = Effect.fn("j5.identity.signInLive")(function* (
  sql: SqlClient.SqlClient,
  accountId: string,
  personId: string,
) {
  const rows = yield* sql`
    SELECT 1 AS live FROM j5_identity_account
    WHERE account_id = ${accountId} AND person_id = ${personId}
  `;
  return rows.length > 0;
});
