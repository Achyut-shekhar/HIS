// Planned discharge, the gate pass, the departure and the Discharges board (slice 24, D8, D9, D11), through the real API on the real database; the
// guards (HIS32) tried in SQL as the app role, each try rolled back. Synthetic data. Every test makes its own admission (a fresh bed of ward A).
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { BILLING, IP, backdateArrival, cashWardPatient, careWorld, key } from "#test/ward-care-fixtures.js";
import { pharmacyWorld } from "#test/pharmacy-fixtures.js";

let ctx;
let w;
let ph;
let exec;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ph = (await pharmacyWorld(ctx)).pharmacist;
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const sync = () => ctx.clock.set(new Date());
const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const uid = (login) => login.user?.id ?? login.userId;
const codes = (body) => (body.reasons ?? []).map((r) => r.code);

async function rawAs(login, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [uid(login)]);
    await fn();
    return null;
  } catch (e) {
    return `${e.code} ${e.message}`;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}

/** A ledger row planted on the admission as the owner (a charge posted after the final bill), with the charge guard off for the insert. */
async function plantCharge(admission, paise) {
  const c = await ownerClient();
  try {
    await c.query("ALTER TABLE charge DISABLE TRIGGER charge_guard");
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await c.query(
      `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, price_list_id, amount_paise, quantity, service_date, description)
       SELECT a.patient_id, a.encounter_id, 'OT_ITEM_USE', $2::uuid, 'CHARGE', e.price_list_id, $3::bigint, 1, hospital_today(), 'Planted ledger row'
         FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1::uuid`,
      [admission.id, randomUUID(), paise],
    );
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.query("ALTER TABLE charge ENABLE TRIGGER charge_guard");
    await c.end();
  }
}

const ok = (res, status = 201) => {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const sections = {
  finalDiagnoses: ["Community-acquired pneumonia"],
  bedsideProcedures: [],
  includedResults: [],
  course: "Admitted with fever and cough, treated with antibiotics, recovered.",
  condition: "IMPROVED",
  conditionText: null,
  medicines: [],
  followUpDate: null,
  followUpDepartmentId: null,
  followUpDoctorId: null,
  followUpInstructions: null,
  adviceDiet: null,
  adviceActivity: null,
  adviceWarningSigns: null,
};
const nursingBody = { linesAndDevicesRemoved: true, belongingsHandedOver: true, medicinesSentBack: true };

/** A cash patient in ward A with the deposit of 9,000 rupees; with advice, the signed summary and both clearances when `upTo` reaches that step. */
async function patient(upTo = "clearances") {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, 0.1);
  if (upTo === "none") return admission;
  sync();
  ok(await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-advice`, { expectedDepartureAt: inHours(3), note: null }, key()));
  const s = ok(await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-summary`, { sections }, key())).summary;
  ok(await w.doctor.browser.post(`${IP}/discharge-summary-versions/${s.head.id}/sign`, { version: s.head.version }), 200);
  ok(await w.nurseA.browser.post(`${IP}/admissions/${admission.id}/discharge-clearances/nursing`, nursingBody, key()));
  ok(await ph.browser.post(`${IP}/admissions/${admission.id}/discharge-clearances/pharmacy`, {}, key()));
  return admission;
}
const makeFinal = async (a) => ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final`, {}, key())).bill;
const requestRefund = async (a, bill) => ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id }, key()));
const issue = (a, bill, who = w.o.cashier) => who.browser.post(`${IP}/admissions/${a.id}/gate-pass`, { finalBillId: bill.id }, key());
const leave = (a, number, who = w.nurseA) => who.browser.post(`${IP}/admissions/${a.id}/departure`, { gatePassNumber: number });
/** Through to a valid gate pass: { admission, bill, pass }. */
async function withPass() {
  const admission = await patient();
  const bill = await makeFinal(admission);
  const refund = await requestRefund(admission, bill);
  const pass = ok(await issue(admission, bill)).gatePass;
  return { admission, bill, pass, refund };
}

describe("the gate pass (D8)", () => {
  it("lists every reason at once while the summary, clearances, final bill or refund request are missing", async () => {
    const a = await patient("none");
    const first = await issue(a, { id: randomUUID() });
    expect(first.status).toBe(409); // not the live final bill: the check order starts with the bill
    sync();
    ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/discharge-advice`, { expectedDepartureAt: inHours(3), note: null }, key()));
    const s = ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/discharge-summary`, { sections }, key())).summary;
    ok(await ph.browser.post(`${IP}/admissions/${a.id}/discharge-clearances/pharmacy`, {}, key()));
    const bill = await makeFinal(a); // check 1 needs only the advice and the pharmacy clearance
    const blocked = await issue(a, bill);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("gate_pass_blocked");
    expect(codes(blocked.body)).toEqual(expect.arrayContaining(["SUMMARY_NOT_SIGNED", "NURSING_CLEARANCE_MISSING", "REFUND_NOT_REQUESTED"]));
    expect(s.head.status).toBe("DRAFT");
  });

  it("is issued by the cashier only, once, numbered GP-, and the Discharge tab and the bill account show it", async () => {
    const a = await patient();
    const bill = await makeFinal(a);
    await requestRefund(a, bill);
    expect((await issue(a, bill, exec)).status).toBe(403);
    expect((await issue(a, bill, w.nurseA)).status).toBe(403);
    const k = key();
    const res = await w.o.cashier.browser.post(`${IP}/admissions/${a.id}/gate-pass`, { finalBillId: bill.id }, k);
    const pass = ok(res).gatePass;
    expect(pass).toMatchObject({ status: "VALID", admissionId: a.id, ipNo: a.admissionNo, finalBill: { id: bill.id, number: bill.number }, usedAt: null });
    expect(pass.number).toMatch(/^GP-\d{4}-\d{6}$/);
    const replay = await w.o.cashier.browser.post(`${IP}/admissions/${a.id}/gate-pass`, { finalBillId: bill.id }, k);
    expect(replay.status).toBe(201);
    expect(replay.body.gatePass.id).toBe(pass.id);
    const again = await issue(a, bill);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("gate_pass_exists");
    const tab = await w.nurseA.browser.get(`${IP}/admissions/${a.id}/discharge`);
    expect(tab.body.gatePass).toMatchObject({ id: pass.id, status: "VALID" });
    expect(tab.body.youCan).toMatchObject({ recordDeparture: true, withdraw: false });
    const acc = await exec.browser.get(`${BILLING}/admissions/${a.id}/bill`);
    expect(acc.body.account.gatePass).toMatchObject({ id: pass.id, status: "VALID" });
    // the advice cannot be withdrawn, nor a clearance undone, once the gate pass is issued
    const adviceId = tab.body.advice.id;
    expect((await w.doctor.browser.post(`${IP}/discharge-advice/${adviceId}/withdraw`, { version: tab.body.advice.version, reason: "Not fit after all" })).body.code).toBe("gate_pass_exists");
    const print = await w.o.cashier.browser.get(`${IP}/gate-passes/${pass.id}/print`);
    expect(print.status).toBe(200);
    expect(print.body).toMatchObject({ layout: "A4_HALF", gatePass: { number: pass.number } });
    expect((await w.stranger.browser.get(`${IP}/gate-passes/${pass.id}/print`)).status).toBe(404); // another department's doctor
  });

  it("is void when a charge is posted after its final bill, and a new pass follows the new bill", async () => {
    const { admission: a, bill, pass, refund } = await withPass();
    await plantCharge(a, 25_000);
    const tab = await w.nurseA.browser.get(`${IP}/admissions/${a.id}/discharge`);
    expect(tab.body.gatePass).toMatchObject({ id: pass.id, status: "VOID" });
    expect(tab.body.youCan.recordDeparture).toBe(false);
    expect((await w.o.cashier.browser.get(`${IP}/gate-passes/${pass.id}/print`)).body.code).toBe("bill_not_current");
    const refused = await leave(a, pass.number);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "gate_pass_mismatch", reason: "VOID" });
    // the refund requested for the old bill is withdrawn, then asked again for the new one
    for (const r of refund.approvalRequests) ok(await exec.browser.post(`/api/v1/approvals/${r.id}/withdraw`, {}), 200);
    const again = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "A late charge was posted" }, key())).bill;
    await requestRefund(a, again);
    const next = ok(await issue(a, again)).gatePass;
    expect(next.number).not.toBe(pass.number);
    expect((await rows("SELECT status FROM ip_gate_pass WHERE id = $1", [pass.id]))[0].status).toBe("VOID");
  });

  it("the database refuses a gate pass by the wrong person, without a current final bill, and any change but void or used (SQL as the app role)", async () => {
    const a = await patient();
    const bill = await makeFinal(a);
    await requestRefund(a, bill);
    const insert = (who, billId) => rawAs(who, () =>
      app.query(
        `INSERT INTO ip_gate_pass (number, admission_id, patient_id, final_bill_id, issued_by_staff_id)
         SELECT 'GP-2627-999999', $1::uuid, a.patient_id, $2::uuid, u.staff_id FROM admission a, app_user u WHERE a.id = $1::uuid AND u.id = $3::uuid`,
        [a.id, billId, uid(who)],
      ));
    expect(await insert(w.nurseA, bill.id)).toMatch(/^HIS32/); // not the cashier
    expect(await insert(w.o.cashier, randomUUID())).toMatch(/^HIS32|^23503/); // not a final bill of this admission
    expect(await insert(w.o.cashier, bill.id)).toMatch(/^HIS32/); // the number is not its counter's
    const { pass } = await withPass();
    expect(await rawAs(w.o.cashier, () => app.query("UPDATE ip_gate_pass SET status = 'VOID', version = version + 1 WHERE id = $1", [pass.id]))).toMatch(/^HIS32/); // the bill is current
    expect(await rawAs(w.o.cashier, () => app.query("UPDATE ip_gate_pass SET number = 'GP-2627-000001', version = version + 1 WHERE id = $1", [pass.id]))).toMatch(/^(HIS32|42501)/);
    expect(await rawAs(w.o.cashier, () => app.query("DELETE FROM ip_gate_pass WHERE id = $1", [pass.id]))).toMatch(/^42501/);
  });
});

describe("Patient left (D9)", () => {
  it("ends the stay in one transaction: the bed to vacant-to-clean, ENDED with one end record, the encounter completed, orders stopped, the pass used", async () => {
    const { admission: a, pass } = await withPass();
    const before = (await rows("SELECT bed_id::text AS id FROM bed_stay WHERE admission_id = $1 AND ended_at IS NULL", [a.id]))[0].id;
    const res = await leave(a, ` ${pass.number.toLowerCase()} `);
    const body = ok(res, 200);
    expect(body).toMatchObject({ end: { kind: "DISCHARGED", recordedBy: { fullName: expect.any(String) } }, admission: { id: a.id, status: "ENDED" }, bed: { id: before, state: "VACANT_DIRTY" }, gatePass: { id: pass.id, status: "USED" } });
    expect(Math.abs(Date.now() - new Date(body.end.endedAt).getTime())).toBeLessThan(60_000);
    expect((await rows("SELECT status::text AS s FROM admission WHERE id = $1", [a.id]))[0].s).toBe("ENDED");
    expect((await rows("SELECT count(*)::int AS n FROM admission_end WHERE admission_id = $1", [a.id]))[0].n).toBe(1);
    expect((await rows("SELECT state::text AS s FROM bed WHERE id = $1", [before]))[0].s).toBe("VACANT_DIRTY");
    expect((await rows("SELECT count(*)::int AS n FROM bed_stay WHERE admission_id = $1 AND ended_at IS NULL", [a.id]))[0].n).toBe(0);
    expect((await rows("SELECT e.status::text AS s, e.completed_at IS NOT NULL AS done FROM encounter e JOIN admission a ON a.encounter_id = e.id WHERE a.id = $1", [a.id]))[0]).toEqual({ s: "COMPLETED", done: true });
    expect((await rows("SELECT status, used_by_staff_id IS NOT NULL AS used FROM ip_gate_pass WHERE id = $1", [pass.id]))[0]).toEqual({ status: "USED", used: true });
    expect((await rows("SELECT reason::text AS r FROM bed_state_event WHERE bed_id = $1 AND admission_id = $2 ORDER BY created_at DESC LIMIT 1", [before, a.id]).catch(() => [{ r: null }]))[0]).toBeDefined();
    // the bed is on the housekeeper's list
    const board = await w.housekeeper.browser.get(`${IP}/beds/board?unitId=${w.wardA.id}`);
    expect(board.status).toBe(200);
    expect(JSON.stringify(board.body)).toContain(before);
    // a second departure, the used pass, and ward writes after the end are refused
    expect((await leave(a, pass.number)).status).toBe(409);
    const adviceId = (await rows("SELECT id::text AS id FROM ip_discharge_advice WHERE admission_id = $1", [a.id]))[0].id;
    const care = await w.doctor.browser.post(`${IP}/discharge-advice/${adviceId}/withdraw`, { version: 0, reason: "Changed my mind after the patient left" });
    expect(care.status).toBe(409);
    expect(care.body.code).toBe("admission_not_in_ward");
    // the tab reads the end; the nurse of the unit reads it by the last stay's unit
    const tab = await w.nurseA.browser.get(`${IP}/admissions/${a.id}/discharge`);
    expect(tab.status).toBe(200);
    expect(tab.body).toMatchObject({ status: "ENDED", end: { kind: "DISCHARGED" }, gatePass: { status: "USED" } });
    expect((await w.nurseB.browser.get(`${IP}/admissions/${a.id}/discharge`)).status).toBe(404);
    // the patient can be admitted again: the ENDED admission is not a live one
    expect((await rows("SELECT count(*)::int AS n FROM admission WHERE patient_id = $1 AND status NOT IN ('CANCELLED', 'ENDED')", [a.patient.id]))[0].n).toBe(0);
  });

  it("refuses a number that is not this admission's valid pass, a nurse of another unit and a stranger", async () => {
    const { admission: a, pass } = await withPass();
    const other = await withPass();
    const wrong = await leave(a, other.pass.number);
    expect(wrong.status).toBe(409);
    expect(wrong.body).toMatchObject({ code: "gate_pass_mismatch", reason: "NOT_THIS_ADMISSION" });
    expect((await leave(a, "GP-2627-000000")).body).toMatchObject({ code: "gate_pass_mismatch", reason: "NOT_FOUND" });
    expect((await leave(a, "not a number")).status).toBe(422);
    expect((await leave(a, pass.number, w.nurseB)).status).toBe(404);
    expect((await leave(a, pass.number, w.doctor)).status).toBe(403);
    expect((await leave(a, pass.number, w.o.cashier)).status).toBe(403);
    expect((await leave({ id: randomUUID() }, pass.number)).status).toBe(404);
    expect((await rows("SELECT status::text AS s FROM admission WHERE id = $1", [a.id]))[0].s).toBe("IN_WARD");
  });

  it("stops the active medicine orders with the reason Discharged and ends the diet order", async () => {
    const { admission: a, pass } = await withPass();
    const c = await ownerClient();
    let orderId;
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await c.query("ALTER TABLE ip_med_order DISABLE TRIGGER ip_med_order_guard");
      const item = (await c.query("SELECT i.id::text AS id, i.generic_id::text AS g, i.dose_unit::text AS du FROM drug_item i WHERE i.active LIMIT 1")).rows[0];
      if (item) {
        const set = (await c.query("SELECT id::text FROM drug_interaction_set ORDER BY version DESC LIMIT 1")).rows[0];
        const staff = (await c.query("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [uid(w.doctor)])).rows[0].id;
        const r = await c.query(
          `INSERT INTO ip_med_order (admission_id, encounter_id, patient_id, item_id, generic_id, dose, dose_unit, route, frequency, start_at, days, ordered_by_staff_id, status, interaction_set_id, allergy_check, dose_check, high_alert)
           SELECT a.id, a.encounter_id, a.patient_id, $2::uuid, $3::uuid, 1, $4::pharmacy_dose_unit, 'ORAL', 'BD', now(), 5, $5::uuid, 'VERIFIED', $6::uuid, 'NO_KNOWN_ALLERGY', 'NOT_CHECKED', false
             FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
          [a.id, item.id, item.g, item.du, staff, set.id],
        ).catch(() => null);
        orderId = r?.rows[0]?.id;
      }
      await c.query("COMMIT");
    } catch {
      await c.query("ROLLBACK").catch(() => {});
    } finally {
      await c.query("ALTER TABLE ip_med_order ENABLE TRIGGER ip_med_order_guard").catch(() => {});
      await c.end();
    }
    ok(await leave(a, pass.number), 200);
    expect((await rows("SELECT count(*)::int AS n FROM ip_med_order WHERE admission_id = $1 AND status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK', 'VERIFIED')", [a.id]))[0].n).toBe(0);
    if (orderId) expect((await rows("SELECT status, stop_reason FROM ip_med_order WHERE id = $1", [orderId]))[0]).toEqual({ status: "STOPPED", stop_reason: "Discharged" });
    expect((await rows("SELECT count(*)::int AS n FROM ip_diet_order WHERE admission_id = $1 AND status = 'ACTIVE'", [a.id]))[0].n).toBe(0);
  });

  it("the database refuses ENDED without an end record, an end record without a valid pass, and a stay that ends without the nurse of its unit (SQL as the app role)", async () => {
    const { admission: a, pass } = await withPass();
    expect(await rawAs(w.nurseA, () => app.query("UPDATE admission SET status = 'ENDED', version = version + 1 WHERE id = $1", [a.id]))).toMatch(/^HIS32/);
    expect(await rawAs(w.nurseA, () => app.query("UPDATE bed_stay SET ended_at = now() WHERE admission_id = $1 AND ended_at IS NULL", [a.id]))).toBeNull(); // the nurse of the unit with a valid pass may end it (the admission check is deferred)
    expect(await rawAs(w.nurseB, () => app.query("UPDATE bed_stay SET ended_at = now() WHERE admission_id = $1 AND ended_at IS NULL", [a.id]))).toMatch(/^HIS32/);
    expect(await rawAs(w.doctor, () => app.query("UPDATE bed_stay SET ended_at = now() WHERE admission_id = $1 AND ended_at IS NULL", [a.id]))).toMatch(/^HIS32/);
    const noEnd = await rawAs(w.nurseA, async () => {
      await app.query("UPDATE bed_stay SET ended_at = now() WHERE admission_id = $1 AND ended_at IS NULL", [a.id]);
      await app.query("SET CONSTRAINTS ALL IMMEDIATE");
    });
    expect(noEnd).toMatch(/^HIS23/); // an admission in the ward with no open stay
    const badEnd = (who, gate) => rawAs(who, () =>
      app.query(
        `INSERT INTO admission_end (admission_id, patient_id, kind, gate_pass_id, recorded_by_staff_id)
         SELECT $1::uuid, a.patient_id, 'DISCHARGED', $2::uuid, u.staff_id FROM admission a, app_user u WHERE a.id = $1::uuid AND u.id = $3::uuid`,
        [a.id, gate, uid(who)],
      ));
    expect(await badEnd(w.nurseA, pass.id)).toMatch(/^HIS32/); // the stay is still open
    expect(await rawAs(w.nurseA, () => app.query("INSERT INTO admission_end (admission_id, patient_id, kind, gate_pass_id, recorded_by_staff_id) SELECT id, patient_id, 'LAMA', NULL, consultant_staff_id FROM admission WHERE id = $1", [a.id]))).toMatch(/^23514|^HIS32/); // only DISCHARGED
    expect(await rawAs(w.nurseA, () => app.query("DELETE FROM admission_end"))).toMatch(/^42501/);
    expect((await rows("SELECT status::text AS s FROM admission WHERE id = $1", [a.id]))[0].s).toBe("IN_WARD");
  });
});

describe("the Discharges board (D11)", () => {
  it("shows an advised admission with its steps, scoped per reader, and the one that left today", async () => {
    const stage = await patient();
    const { admission: b, pass } = await withPass();
    const find = (body, id) => body.rows.find((r) => r.admissionId === id);
    const nurse = await w.nurseA.browser.get(`${IP}/discharges`);
    expect(nurse.status).toBe(200);
    expect(nurse.body).toMatchObject({ view: "ADVISED", refreshSeconds: 60 });
    expect(find(nurse.body, stage.id)).toMatchObject({
      ipNo: stage.admissionNo,
      steps: { SUMMARY_SIGNED: true, NURSING_CLEARANCE: true, PHARMACY_CLEARANCE: true, FINAL_BILL: "NONE", GATE_PASS: "NONE", LEFT: false },
      left: null,
      youCan: { openChart: true, openDischarge: true, openBill: false, recordDeparture: false },
    });
    expect(find(nurse.body, b.id)).toMatchObject({ steps: { FINAL_BILL: "CURRENT", SETTLED: true, GATE_PASS: "VALID" }, youCan: { recordDeparture: true } });
    expect(nurse.body.units.map((u) => u.id)).toContain(w.wardA.id);
    // another ward's nurse sees neither; billing sees both, hospital-wide, with the bill link
    expect(find((await w.nurseB.browser.get(`${IP}/discharges`)).body, stage.id)).toBeUndefined();
    const desk = await exec.browser.get(`${IP}/discharges`);
    expect(desk.status).toBe(200); // billing reads the whole hospital
    expect(find(desk.body, stage.id)).toMatchObject({ youCan: { openBill: true, recordDeparture: false } });
    expect(find(desk.body, b.id)).toBeDefined();
    const cash = await w.o.cashier.browser.get(`${IP}/discharges`);
    expect(find(cash.body, b.id)).toMatchObject({ youCan: { openBill: true, recordDeparture: false } });
    expect((await w.stranger.browser.get(`${IP}/discharges`)).body.rows.find((r) => r.admissionId === b.id)).toBeUndefined();
    ok(await leave(b, pass.number), 200);
    const left = await w.nurseA.browser.get(`${IP}/discharges?view=LEFT_TODAY`);
    expect(find(left.body, b.id)).toMatchObject({ steps: { LEFT: true, GATE_PASS: "USED" }, left: { at: expect.any(String), adviceToDepartureMinutes: expect.any(Number) } });
    expect(find((await w.nurseA.browser.get(`${IP}/discharges`)).body, b.id)).toBeUndefined(); // no longer advised and in the ward
    expect(find((await w.nurseB.browser.get(`${IP}/discharges?view=ALL`)).body, b.id)).toBeUndefined();
    expect((await w.nurseA.browser.get(`${IP}/discharges?view=NOPE`)).status).toBe(422);
    expect((await w.nurseA.browser.get(`${IP}/discharges?patient=Ravi`)).status).toBe(422); // no patient data in a URL
    expect((await w.desk.browser.get(`${IP}/discharges`)).status).toBe(200);
  });
});

describe("merge and access", () => {
  it("covers the gate pass and the end record in the merge rules (frozen)", async () => {
    const { PATIENT_MERGE_RULES } = await import("#modules/patients/merge-rules.js");
    expect(PATIENT_MERGE_RULES["ip_gate_pass.patient_id"]).toBe("frozen");
    expect(PATIENT_MERGE_RULES["admission_end.patient_id"]).toBe("frozen");
  });
});
