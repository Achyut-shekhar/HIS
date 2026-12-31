// Emergency fixtures (slice 14): the seeded EMERGENCY department and ED unit, CONS-EMERG priced on cash, the desk, a triage
// nurse and two emergency doctors logged in, on top of an OPD world (its cashier, its department for referrals and admissions).
import { randomUUID } from "node:crypto";
import { approvedTariffs, createService, loginAs, ownerExec } from "./helpers.js";
import { doctorIn, openSession, opdWorld, signVisitNote } from "./opd-fixtures.js";

export const E = "/api/v1/ed";
export const key = () => ({ "Idempotency-Key": randomUUID() });
export const CONS_EMERG_PAISE = 100_000;

/**
 * { o (the OPD world), department, unit, desk, nurse, doctor, doctor2, cashier, consEmergPaise }. The consultation CONS-EMERG is
 * created in the emergency department once per database and priced Rs 1000.00 on cash.
 */
export async function edWorld(ctx) {
  const o = await opdWorld(ctx);
  const [dept] = (await ownerExec("SELECT id::text AS id FROM department WHERE code = 'EMERGENCY'")).rows;
  const [unit] = (await ownerExec("SELECT id::text AS id FROM unit WHERE kind = 'EMERGENCY' ORDER BY code LIMIT 1")).rows;
  const have = (await ownerExec("SELECT id::text AS id FROM billable_service WHERE code = 'CONS-EMERG'")).rows;
  if (have.length === 0) {
    const svc = await createService(ctx.prisma, { code: "CONS-EMERG", category: "CONSULTATION", departmentId: dept.id, name: "Emergency consultation" });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: svc.code, amountPaise: CONS_EMERG_PAISE }]);
  }
  const login = (roles, over = {}) => loginAs(ctx, { roles, ...over });
  const doctor = async () => {
    const d = await doctorIn(ctx, dept.id, { roles: ["emergency_doctor"] });
    return d;
  };
  expectSession(await openSession(o.cashier.browser));
  return {
    o,
    department: dept,
    unit,
    desk: await login(["emergency_desk"]),
    nurse: await login(["emergency_nurse"]),
    doctor: await doctor(),
    doctor2: await doctor(),
    cashier: o.cashier,
    consEmergPaise: CONS_EMERG_PAISE,
  };
}

function expectSession(res) {
  if (res.status !== 201) throw new Error(`edWorld: cashier session -> ${res.status}`);
}

/** POST /ed/cases as the desk (throws unless 201): the short case { encounterId, visitNo, version, patient, state }. */
export async function arrive(w, patient = { kind: "UNKNOWN", sex: "MALE", ageYears: 35 }, over = {}) {
  const res = await w.desk.browser.post(`${E}/cases`, { patient, arrivalMode: "WALK_IN", ...over }, key());
  if (res.status !== 201) throw new Error(`arrive -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.case;
}

export const caseOf = async (browser, id) => (await browser.get(`${E}/cases/${id}`)).body.case;

/** Triage by the nurse with the case's current version. */
export async function triageCase(w, c, category = "YELLOW", over = {}) {
  const now = await caseOf(w.nurse.browser, c.encounterId);
  const res = await w.nurse.browser.post(`${E}/cases/${c.encounterId}/triage`, { version: now.version, category, chiefComplaint: "Chest pain", vitals: null, ...over }, key());
  if (res.status !== 201) throw new Error(`triageCase -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.case;
}

/** The doctor takes the case (a take-over with a reason when another doctor has it). */
export async function takeCase(browser, c, reason = null) {
  const now = await caseOf(browser, c.encounterId);
  const res = await browser.post(`${E}/cases/${c.encounterId}/take`, { version: now.version, reason }, {});
  if (res.status !== 200) throw new Error(`takeCase -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.case;
}

/** A signed consultation note by the case's current doctor. */
export async function signNote(browser, c) {
  const patientId = c.patient.id;
  return signVisitNote(browser, { id: c.encounterId, patientId });
}

/** An unknown patient's case, triaged, taken by `w.doctor` with the allergy review and a signed note: the case as the doctor reads it. */
export async function takenCase(w, patient, category = "YELLOW") {
  const c = await arrive(w, patient);
  await triageCase(w, c, category);
  const taken = await takeCase(w.doctor.browser, c);
  await signNote(w.doctor.browser, taken);
  return caseOf(w.doctor.browser, c.encounterId);
}
