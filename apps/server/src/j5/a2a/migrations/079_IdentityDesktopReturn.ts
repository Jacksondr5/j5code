import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A sign-in the desktop app started returns to a page that opens the app and shows the pairing
// link, rather than straight to the app's link, which a browser may refuse to open.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE j5_identity_sign_in ADD COLUMN desktop INTEGER NOT NULL DEFAULT 0`;
});
