// TEST SETUP, never the app or the demo seed: work dated the hospital's
// yesterday (data.js YESTERDAY). The database stamps times with its own clock,
// so the app role cannot make yesterday's work; the way the backend's unit
// tests do it (opd-db.test.js, day-close.test.js), the work is made today
// through the real API, as the people who would make it, and then moved one
// day back as the owner, with the two guards that forbid it off for that one
// transaction (they are switched on again straight after).
//
// - kavita.rawat registers the patients and makes a panel visit that nobody
//   sees (waiting, with a token); its date and its charge's date move back.
// - kavita.rawat makes three cash-list visits; rohit.bisht opens a session,
//   takes each fee (cash, card with a slip number, UPI with a transaction
//   number), closes the session counting exactly what it expected; the
//   session's business date moves back, so the day has one closed session.
// - kavita.rawat also makes a cash visit whose fee nobody pays; it moves back with the first.
import pg from "pg";
import { addDays, hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID } from "../../backend/src/platform/db/tx.js";
import { OPD, USERS, YESTERDAY } from "./data.js";
import { ApiSession, created } from "./seed-api.js";

/** One statement (or several) as the owner in one transaction as the system user, the named triggers off meanwhile. */
async function ownerMove(ownerUrl, triggers, statements) {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    for (const [table, trigger] of triggers) await c.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
    for (const [sql, params] of statements) await c.query(sql, params);
    await c.query("COMMIT");
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    throw new Error(`Seeding yesterday: ${String(err.message).replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")}`, { cause: err });
  } finally {
    // Pending trigger events forbid ALTER TABLE inside the first transaction: the triggers come back in their own.
    try {
      for (const [table, trigger] of triggers) await c.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
    } finally {
      await c.end();
    }
  }
}

export async function seedYesterday(apiUrl, ownerUrl, password) {
  const yesterday = addDays(hospitalDate(), -1);
  const clerk = await new ApiSession(apiUrl).login(USERS.clerk.username, password);
  const register = async (p, what) => {
    const out = await clerk.expect(201, `patient ${what}`, "POST", "/api/v1/patients", { patient: p }, created());
    return (out.patient ?? out).id;
  };
  const { departments } = await clerk.expect(200, "the departments", "GET", "/api/v1/opd/departments");
  const department = departments.find((d) => d.code === OPD.departmentCode);
  const options = await clerk.expect(200, "the department's options", "GET", `/api/v1/opd/departments/${department.id}/options`);
  const doctor = options.doctors.find((d) => d.fullName === USERS.doctor.displayName);
  const consultation = options.services.find((s) => s.code === OPD.services.newVisit.code);
  const panel = options.panels.find((p) => p.code === OPD.panel.code);
  if (!doctor || !consultation || !panel) throw new Error("Seeding yesterday: the doctor, consultation or panel is missing");
  const visitBody = (payer) => ({ departmentId: department.id, doctorStaffId: doctor.staffId, serviceId: consultation.id, visitType: "NEW", payer });
  const makeVisit = async (patientId, payer, what) => (await clerk.expect(201, `the visit of ${what}`, "POST", `/api/v1/opd/patients/${patientId}/visits`, visitBody(payer), created())).visit;

  // 1. A visit nobody saw.
  const leftOpenId = await register(YESTERDAY.leftOpen, "left open");
  const left = await makeVisit(leftOpenId, { kind: "PANEL", priceListId: panel.id, reference: YESTERDAY.leftOpenReference }, "the left-open patient");
  if (left.status !== "WAITING") throw new Error("Seeding yesterday: the panel visit should be waiting");

  // 1b. A cash visit whose fee was never paid (REGISTERED, no token).
  const unpaidPatientId = await register(YESTERDAY.unpaid, "unpaid");
  const unpaid = await makeVisit(unpaidPatientId, { kind: "CASH" }, "the unpaid patient");
  if (unpaid.status !== "REGISTERED") throw new Error("Seeding yesterday: the cash visit should be registered (fee due)");

  // 2. Three fees taken in one session.
  const visits = [];
  for (const [i, t] of YESTERDAY.takers.entries()) {
    const patientId = await register(t.patient, `taker ${i + 1}`);
    visits.push({ visit: await makeVisit(patientId, { kind: "CASH" }, `taker ${i + 1}`), taker: t });
  }
  await clerk.logout();

  const cashier = await new ApiSession(apiUrl).login(USERS.cashier.username, password);
  const open = await cashier.expect(201, "the cashier's session", "POST", "/api/v1/billing/cashier-sessions", { counterName: YESTERDAY.counter, openingFloatPaise: YESTERDAY.openingFloatPaise }, created());
  for (const { visit, taker } of visits) {
    await cashier.expect(201, `the ${taker.mode} fee`, "POST", `/api/v1/opd/visits/${visit.id}/payment`, { mode: taker.mode, reference: taker.reference, expectedAmountPaise: OPD.services.newVisit.cashPaise }, created());
  }
  const session = (await cashier.expect(200, "the session", "GET", "/api/v1/billing/cashier-sessions/current")).session;
  const counted = session.expectedCashPaise;
  if (counted !== YESTERDAY.openingFloatPaise + OPD.services.newVisit.cashPaise) throw new Error("Seeding yesterday: the session's expected cash is not the float plus one cash fee");
  await cashier.expect(200, "closing the session", "POST", `/api/v1/billing/cashier-sessions/${open.session.id}/close`, { countedCashPaise: counted, differenceReason: null, version: session.version });
  await cashier.logout();

  // 3. Move yesterday's work a day back (the owner, the guards off for this transaction only).
  await ownerMove(ownerUrl, [["cashier_session", "cashier_session_guard"]], [["UPDATE cashier_session SET business_date = $2::date WHERE id = $1", [open.session.id, yesterday]]]);
  await ownerMove(
    ownerUrl,
    [
      ["encounter", "encounter_guard"],
      ["charge", "charge_guard"],
    ],
    [
      ["UPDATE encounter SET service_date = $2::date WHERE id = ANY($1::uuid[])", [[left.id, unpaid.id], yesterday]],
      ["UPDATE charge SET service_date = $2::date WHERE encounter_id = ANY($1::uuid[])", [[left.id, unpaid.id], yesterday]],
    ],
  );
  return { date: yesterday, takings: visits.length, leftOpen: 2 };
}
