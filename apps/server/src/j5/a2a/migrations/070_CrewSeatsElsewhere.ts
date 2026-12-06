import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A Crew seat can live on another J5 machine, its host. The Captain's server keeps the member row
// as a pointer to the host (null host for a seat here). The host keeps a seat record for each seat
// whose Captain is elsewhere, which its seat rules and the seat's briefing read.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_environment_id TEXT`;
  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_project_id TEXT`;
  // The name a seat on another machine launched under there, which its rosters here show.
  yield* sql`ALTER TABLE j5_agent_crew_member ADD COLUMN host_agent_display_name TEXT`;

  yield* sql`
    CREATE TABLE j5_crew_host_seat (
      thread_id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL UNIQUE,
      crew_instance_id TEXT NOT NULL,
      crew_display_name TEXT NOT NULL,
      seat_name TEXT NOT NULL,
      captain_environment_id TEXT NOT NULL,
      captain_participant_id TEXT NOT NULL,
      captain_thread_id TEXT NOT NULL,
      roster_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      retired_at TEXT
    )
  `;
  yield* sql`CREATE INDEX j5_crew_host_seat_captain_idx ON j5_crew_host_seat(captain_environment_id)`;
});
