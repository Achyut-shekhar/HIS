// Fixtures for the red-flag signals and daily-number measures of slice 36 (billing, opd, patients, emergency, inpatient, lab, radiology): moving a record to an exact
// instant or date as the owner, which the database refuses the application (it stamps every record with its own clock). Test databases only.
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { ownerClient } from "./helpers.js";

/**
 * Runs fn(client) as the owner, as the system user, in one transaction with every user trigger of `tables` off (guards, stamps and audit), then puts them back on
 * (a failed run rolls the DDL back too). Resolves to fn's result.
 */
export async function withTriggersOff(tables, fn) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    for (const t of tables) await c.query(`ALTER TABLE ${t} DISABLE TRIGGER USER`);
    const out = await fn(c);
    for (const t of tables) await c.query(`ALTER TABLE ${t} ENABLE TRIGGER USER`);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

/** One statement as the owner with the triggers of `tables` off: { rows, rowCount }. */
export const ownerSql = (tables, sql, params = []) => withTriggersOff(tables, (c) => c.query(sql, params));

/** The instant `hh:mm:ss` on hospital date `date` (Asia/Kolkata), as an ISO string: stamp("2026-12-20", "23:59:59"). */
export const stamp = (date, hhmmss) => new Date(`${date}T${hhmmss}+05:30`).toISOString();
