import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import { FIRST_OWNER_SUBJECTS, type SessionIdentity } from "../sharing/PersonAccess.ts";

/**
 * Sessions the first owner paired on the server's own machine, which a suspension never refuses
 * (J5 Connect AC56): the startup link and the desktop app. A bare `j5 auth pairing create` link's
 * device is exempt by its binding's `paired_on_machine` instead.
 */
const NEVER_SUSPENDED_SUBJECTS: ReadonlySet<string> = new Set([
  "administrative-bootstrap",
  "desktop-bootstrap",
]);

/** Why the gate refuses a suspended person's device, read by J5's renewal route and the logs. */
export const SUSPENDED_DIAGNOSTIC =
  "This person is suspended: J5 Connect has not confirmed their account.";

export interface Suspension {
  readonly personId: string;
  readonly email: string | null;
  readonly lastConfirmedAt: string | null;
  readonly suspendedAt: string;
}

/**
 * The suspension of a device's person, or `null`: the person its session is bound to, or the
 * first owner for a session that is theirs by how it was issued. Read on every request.
 */
export const sessionSuspension = Effect.fn("j5.identity.sessionSuspension")(function* (
  sql: SqlClient.SqlClient,
  session: SessionIdentity,
) {
  if (NEVER_SUSPENDED_SUBJECTS.has(session.subject)) return null;
  const firstOwnerBySubject = FIRST_OWNER_SUBJECTS.has(session.subject);
  const rows = yield* sql<{
    readonly person_id: string;
    readonly email: string | null;
    readonly last_confirmed_at: string | null;
    readonly suspended_at: string;
  }>`
    SELECT account.person_id, account.email, account.last_confirmed_at, account.suspended_at
    FROM j5_identity_account AS account
    WHERE account.suspended_at IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM j5_a2a_person_session
        WHERE session_id = ${session.sessionId} AND paired_on_machine = 1
      )
      AND account.person_id = COALESCE(
        (SELECT person_id FROM j5_a2a_person_session WHERE session_id = ${session.sessionId}),
        CASE WHEN ${firstOwnerBySubject ? 1 : 0} = 1 THEN (
          SELECT person_id FROM j5_a2a_human_person WHERE is_local_operator = 1
        ) END
      )
  `;
  const row = rows[0];
  return row === undefined ? null : toSuspension(row);
});

/** Whether an MCP client's approver is suspended; their approval stays (J5 Connect AC31). */
export const mcpClientSuspended = Effect.fn("j5.identity.mcpClientSuspended")(function* (
  sql: SqlClient.SqlClient,
  sessionId: string,
) {
  const rows = yield* sql`
    SELECT 1 AS suspended
    FROM j5_a2a_mcp_client_approver AS approver
    JOIN j5_identity_account AS account ON account.person_id = approver.person_id
    WHERE approver.session_id = ${sessionId} AND account.suspended_at IS NOT NULL
  `;
  return rows.length > 0;
});

const toSuspension = (row: {
  readonly person_id: string;
  readonly email: string | null;
  readonly last_confirmed_at: string | null;
  readonly suspended_at: string;
}): Suspension => ({
  personId: row.person_id,
  email: row.email,
  lastConfirmedAt: row.last_confirmed_at,
  suspendedAt: row.suspended_at,
});
