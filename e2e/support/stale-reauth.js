// TEST SETUP, never the app: makes a user's login sessions look as if they last
// proved who they are more than five minutes ago, so that a sensitive action
// (approving a discount or a refund) must ask "Confirm it is you". A fresh login
// always counts as recent, and the app role cannot move the time back, so it is
// done through the owner connection, as seed-yesterday.js does. The auth cache
// (30 seconds) is cleared with the NOTIFY the app itself listens to.
import pg from "pg";
import { SYSTEM_USER_ID } from "../../backend/src/platform/db/tx.js";
import { databaseUrls } from "./database.js";

export async function makeReauthStale(username) {
  const c = new pg.Client({ connectionString: databaseUrls().owner });
  await c.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    const { rows } = await c.query("SELECT id::text AS id FROM app_user WHERE username = $1", [username]);
    if (rows.length !== 1) throw new Error("makeReauthStale: no such login");
    const done = await c.query("UPDATE session SET reauth_at = now() - interval '10 minutes' WHERE user_id = $1::uuid AND revoked_at IS NULL", [rows[0].id]);
    if (done.rowCount < 1) throw new Error("makeReauthStale: the login has no open session");
    await c.query("SELECT pg_notify('his_auth', $1)", [`u:${rows[0].id}`]);
    await c.query("COMMIT");
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    throw new Error(`makeReauthStale: ${String(err.message).replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")}`, { cause: err });
  } finally {
    await c.end();
  }
}
