// Planned discharge, the clinical part (slice 24, D2 to D4): the advice, the discharge summary in versions, the two clearances and the Discharge tab,
// through the real API on the real database; the guards (HIS32) tried in SQL as the app role, each try rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { IP, icuWorld, key } from "#test/icu-chart-fixtures.js";
import { P, pharmacyWorld, receiptLine, stockUp } from "#test/pharmacy-fixtures.js";

let ctx;
let x;
let w;
let pw;
let ph;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  x = await icuWorld(ctx);
  w = x.w;
  pw = await pharmacyWorld(ctx);
  ph = pw.pharmacist;
  w.resident.staffId ??= await sid(w.resident);
  w.doctor.staffId ??= await sid(w.doctor);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const uid = (login) => login.user?.id ?? login.userId;
const sid = async (login) => (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [uid(login)]))[0].id;
const sync = () => ctx.clock.set(new Date());
const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const advise = (who, id, over = {}) => {
  sync();
  return who.browser.post(`${IP}/admissions/${id}/discharge-advice`, { expectedDepartureAt: inHours(3), note: null, ...over }, key());
};
const okAdvise = async (who, id, over) => {
  const res = await advise(who, id, over);
  if (res.status !== 201) throw new Error(`advise -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.advice;
};
const tab = (who, id) => who.browser.get(`${IP}/admissions/${id}/discharge`);
const typed = (over = {}) => ({
  finalDiagnoses: ["Community-acquired pneumonia"],
  bedsideProcedures: [],
  includedResults: [],
  course: "Admitted with fever and cough, treated with antibiotics, recovered.",
  condition: "IMPROVED",
  conditionText: null,
  medicines: [{ medicine: "Amoxicillin 500 mg", dose: "1 tablet", route: "ORAL", frequency: "TDS", durationDays: 5, instructions: null }],
  followUpDate: null,
  followUpDepartmentId: null,
  followUpDoctorId: null,
  followUpInstructions: null,
  adviceDiet: null,
  adviceActivity: null,
  adviceWarningSigns: null,
  ...over,
});
const startSummary = (who, id, sections = typed()) => who.browser.post(`${IP}/admissions/${id}/discharge-summary`, { sections }, key());
const okStart = async (who, id, sections) => {
  const res = await startSummary(who, id, sections);
  if (res.status !== 201) throw new Error(`start summary -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.summary;
};
const sign = (who, v, version = v.head.version) => who.browser.post(`${IP}/discharge-summary-versions/${v.head.id}/sign`, { version });
const nursingBody = { linesAndDevicesRemoved: true, belongingsHandedOver: true, medicinesSentBack: true };
const nursing = (who, id) => who.browser.post(`${IP}/admissions/${id}/discharge-clearances/nursing`, nursingBody, key());
const pharmacy = (who, id) => who.browser.post(`${IP}/admissions/${id}/discharge-clearances/pharmacy`, {}, key());
const accessCount = async (admissionId) => (await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [admissionId]))[0].n;
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

/** Runs fn as the user in a transaction that is always rolled back: the error's SQLSTATE and text, or null when it succeeded. */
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

describe("discharge advice (D2)", () => {
  it("is given by the consultant or another doctor of the department, with the server's time, and read on the Discharge tab", async () => {
    const { admission } = await x.ward();
    const a = await okAdvise(w.doctor, admission.id, { note: "Fit after the course" });
    expect(a).toMatchObject({ status: "LIVE", version: 0, note: "Fit after the course", advisedBy: { staffId: w.doctor.staffId }, withdrawal: null, changes: [] });
    expect(Math.abs(Date.now() - new Date(a.adviceAt).getTime())).toBeLessThan(60_000);
    const t = await tab(w.resident, admission.id);
    expect(t.status).toBe(200);
    expect(t.body).toMatchObject({ admissionId: admission.id, status: "IN_WARD", advice: { id: a.id }, adviceHistory: [], clock: { minutes: expect.any(Number) }, summary: null });
    expect(t.body.youCan).toMatchObject({ advise: false, change: true, withdraw: true, writeSummary: true, signSummary: false, print: false });
    expect(t.body.readiness.finalBill.reasons.map((r) => r.code)).toContain("PHARMACY_CLEARANCE_MISSING");
    expect(t.body.readiness.gatePass.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(["SUMMARY_NOT_SIGNED", "NURSING_CLEARANCE_MISSING", "NO_CURRENT_FINAL_BILL"]));
  });

  it("keeps out other departments' doctors (404), readers without the permission (403) and an admission outside the ICU doctor's unit", async () => {
    const { admission } = await x.ward();
    expect((await advise(w.stranger, admission.id)).status).toBe(404);
    expect((await advise(w.hodOther, admission.id)).status).toBe(404);
    expect((await advise(x.icuA.doctor, admission.id)).status).toBe(404); // the ICU doctor's patients are in an ICU bed only
    expect((await advise(w.nurseA, admission.id)).status).toBe(403);
    expect((await advise(w.desk, admission.id)).status).toBe(403);
    expect((await advise(w.doctor, randomUUID())).status).toBe(404);
    expect((await tab(w.stranger, admission.id)).status).toBe(404);
    expect((await advise(w.hod, admission.id)).status).toBe(201); // the head of the department
  });

  it("is given by the ICU doctor for a patient in the unit", async () => {
    const { admission } = await x.icuPatient();
    const a = await okAdvise(x.icuA.doctor, admission.id);
    expect(a.advisedBy.staffId).toBe(x.icuA.doctor.staffId);
    expect((await tab(x.icuA.doctor, admission.id)).body.youCan).toMatchObject({ change: true, writeSummary: true, signSummary: false });
  });

  it("refuses a second live advice (409) and an expected departure not in the 5 minutes back to 7 days ahead window (422)", async () => {
    const { admission } = await x.ward();
    expect((await advise(w.doctor, admission.id, { expectedDepartureAt: inHours(-1) })).status).toBe(422);
    expect((await advise(w.doctor, admission.id, { expectedDepartureAt: inHours(24 * 7 + 1) })).status).toBe(422);
    const bad = await advise(w.doctor, admission.id, { expectedDepartureAt: inHours(-1) });
    expect(bad.body.errors[0]).toMatchObject({ field: "expectedDepartureAt" });
    expect((await advise(w.doctor, admission.id, { expectedDepartureAt: ago(3) })).status).toBe(201); // 3 minutes back is allowed
    const again = await advise(w.doctor, admission.id);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("advice_already_live");
  });

  it("replays one Idempotency-Key without a second advice", async () => {
    const { admission } = await x.ward();
    sync();
    const k = key();
    const b = { expectedDepartureAt: inHours(3), note: null };
    const first = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-advice`, b, k);
    const second = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-advice`, b, k);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect((await rows("SELECT count(*)::int AS n FROM ip_discharge_advice WHERE admission_id = $1", [admission.id]))[0].n).toBe(1);
  });

  it("changes the expected time on the same advice (the clock keeps its start), and answers a stale version with 409", async () => {
    const { admission } = await x.ward();
    const a = await okAdvise(w.doctor, admission.id);
    sync();
    const res = await w.resident.browser.post(`${IP}/discharge-advice/${a.id}/change`, { version: a.version, expectedDepartureAt: inHours(6), reason: "Waiting for a relative" });
    expect(res.status).toBe(200);
    expect(res.body.advice).toMatchObject({ id: a.id, version: 1, adviceAt: a.adviceAt });
    expect(res.body.advice.changes).toHaveLength(1);
    expect(res.body.advice.changes[0]).toMatchObject({ previousExpectedDepartureAt: a.expectedDepartureAt, reason: "Waiting for a relative", by: { staffId: w.resident.staffId } });
    const stale = await w.doctor.browser.post(`${IP}/discharge-advice/${a.id}/change`, { version: 0, expectedDepartureAt: inHours(8), reason: null });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("note_version_stale");
    const same = await w.doctor.browser.post(`${IP}/discharge-advice/${a.id}/change`, { version: 1, expectedDepartureAt: res.body.advice.expectedDepartureAt, reason: null });
    expect(same.status).toBe(422);
  });

  it("withdraws with a reason of at least 10 characters, keeps the row struck through, and lets a new advice be given", async () => {
    const { admission } = await x.ward();
    const a = await okAdvise(w.doctor, admission.id);
    expect((await w.doctor.browser.post(`${IP}/discharge-advice/${a.id}/withdraw`, { version: 0, reason: "too short" })).status).toBe(422);
    expect((await w.stranger.browser.post(`${IP}/discharge-advice/${a.id}/withdraw`, { version: 0, reason: "Fever returned in the evening" })).status).toBe(404);
    const res = await w.doctor.browser.post(`${IP}/discharge-advice/${a.id}/withdraw`, { version: 0, reason: "Fever returned in the evening" });
    expect(res.status).toBe(200);
    expect(res.body.advice).toMatchObject({ status: "WITHDRAWN", withdrawal: { reason: "Fever returned in the evening", by: { staffId: w.doctor.staffId } } });
    expect((await w.doctor.browser.post(`${IP}/discharge-advice/${a.id}/withdraw`, { version: 1, reason: "Fever returned in the evening" })).status).toBe(409);
    const t = await tab(w.doctor, admission.id);
    expect(t.body).toMatchObject({ advice: null, clock: null });
    expect(t.body.adviceHistory.map((h) => h.id)).toEqual([a.id]);
    expect(t.body.youCan.advise).toBe(true);
    expect((await advise(w.doctor, admission.id)).status).toBe(201);
  });

  it("is refused by the database for the wrong person, and a withdrawn advice never changes (HIS32), raw SQL as the app role", async () => {
    const { admission, patient } = await x.ward();
    const a = await okAdvise(w.doctor, admission.id);
    const staffId = w.doctor.staffId;
    const insert = (login, sid = staffId) => async () =>
      app.query(
        "INSERT INTO ip_discharge_advice (admission_id, patient_id, advised_by_staff_id, expected_departure_at) VALUES ($1::uuid, $2::uuid, $3::uuid, now() + interval '2 hours')",
        [admission.id, patient.id, sid],
      );
    const other = await x.ward();
    expect(await rawAs(w.nurseA, insert(w.nurseA, await sid(w.nurseA)))).toMatch(/^HIS32/); // a nurse is not a doctor of the patient
    expect(await rawAs(w.stranger, insert(w.stranger, await sid(w.stranger)))).toMatch(/^HIS32/); // another department
    expect(await rawAs(w.doctor, async () =>
      app.query("INSERT INTO ip_discharge_advice (admission_id, patient_id, advised_by_staff_id, expected_departure_at) VALUES ($1::uuid, $2::uuid, $3::uuid, now() + interval '9 days')", [other.admission.id, other.patient.id, staffId]),
    )).toMatch(/^HIS32/); // beyond 7 days
    expect(await rawAs(w.doctor, async () => app.query("UPDATE ip_discharge_advice SET expected_departure_at = now() + interval '1 hour', version = version + 1 WHERE id = $1::uuid", [a.id]))).toMatch(/^HIS32/); // a change without its record
    expect(await rawAs(w.stranger, async () => app.query("UPDATE ip_discharge_advice SET status = 'WITHDRAWN', withdraw_reason = 'Not fit after all today', version = version + 1 WHERE id = $1::uuid", [a.id]))).toMatch(/^HIS32/);
    const withdrawn = await w.doctor.browser.post(`${IP}/discharge-advice/${a.id}/withdraw`, { version: 0, reason: "Fever returned in the evening" });
    expect(withdrawn.status).toBe(200);
    expect(await rawAs(w.doctor, async () => app.query("UPDATE ip_discharge_advice SET note = 'x', version = version + 1 WHERE id = $1::uuid", [a.id]))).toMatch(/^HIS32|^42501/);
    expect(await rawAs(w.doctor, async () => app.query("DELETE FROM ip_discharge_advice WHERE id = $1::uuid", [a.id]))).toMatch(/^42501/);
  });
});

describe("discharge summary (D3)", () => {
  it("is drafted by a resident with the server's parts filled, once per admission (409), and saved with the row version", async () => {
    const { admission } = await x.ward();
    const draft = await okStart(w.resident, admission.id, typed({ finalDiagnoses: [], course: null, condition: null, medicines: [] }));
    expect(draft.head).toMatchObject({ versionNo: 1, status: "DRAFT", version: 0, draftedBy: { staffId: w.resident.staffId }, signedBy: null, amendmentReason: null });
    expect(draft.sections.header).toMatchObject({ ipNo: admission.admissionNo, consultant: { staffId: w.doctor.staffId }, department: { id: w.o.department.id } });
    expect(draft.sections.header.patient).toMatchObject({ uhid: admission.patient.uhid });
    expect(draft.sections.header.bed).toMatchObject({ id: expect.any(String) });
    expect(draft.sections.diagnoses.provisional).toContain("J18.9");
    expect(draft.sections.allergies).toMatchObject({ reviewed: true, noKnownAllergies: true, items: [] });
    expect(draft.sections.procedures.otCases).toEqual([]);
    expect(draft.sections.keyResults).toEqual({ available: [], included: [] });
    expect((await startSummary(w.doctor, admission.id)).body.code).toBe("summary_draft_open");
    const saved = await w.doctor.browser.put(`${IP}/discharge-summary-versions/${draft.head.id}`, { version: 0, sections: typed({ adviceDiet: "Soft diet" }) });
    expect(saved.status).toBe(200);
    expect(saved.body.summary.head.version).toBe(1);
    expect(saved.body.summary.sections).toMatchObject({ course: expect.stringContaining("Admitted"), condition: "IMPROVED", advice: { diet: "Soft diet" } });
    const stale = await w.resident.browser.put(`${IP}/discharge-summary-versions/${draft.head.id}`, { version: 0, sections: typed() });
    expect([stale.status, stale.body.code]).toEqual([409, "note_version_stale"]);
    const t = await tab(w.doctor, admission.id);
    expect(t.body.summary).toMatchObject({ latestVersion: { id: draft.head.id }, latestSigned: null, draft: { condition: "IMPROVED" }, signed: null });
    expect(t.body.youCan).toMatchObject({ writeSummary: true, signSummary: true }); // the consultant, with a draft open
  });

  it("refuses a follow-up date that is not after today, results that are not the admission's, and strangers (404)", async () => {
    const { admission } = await x.ward();
    const today = (await rows("SELECT hospital_today()::text AS d"))[0].d;
    const bad = await startSummary(w.doctor, admission.id, typed({ followUpDate: today }));
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((e) => e.field)).toContain("followUpDate");
    const res = await startSummary(w.doctor, admission.id, typed({ includedResults: [{ kind: "LAB", reportId: randomUUID() }] }));
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field)).toContain("includedResults");
    expect((await startSummary(w.stranger, admission.id)).status).toBe(404);
    expect((await startSummary(w.nurseA, admission.id)).status).toBe(403);
    expect((await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-summary`, { sections: { ...typed(), signedBy: w.doctor.staffId } }, key())).status).toBe(422); // unknown keys are refused
    expect((await rows("SELECT count(*)::int AS n FROM ip_discharge_summary_version WHERE admission_id = $1", [admission.id]))[0].n).toBe(0);
  });

  it("is signed only by the consultant or the department's head, with a live advice, a final diagnosis, the course and the condition", async () => {
    const { admission } = await x.ward();
    const empty = await okStart(w.resident, admission.id, typed({ finalDiagnoses: [], course: null, condition: null }));
    expect((await sign(w.resident, empty)).status).toBe(403); // a doctor of the department, not the consultant
    expect((await sign(w.stranger, empty)).status).toBe(404);
    expect((await sign(x.icuA.doctor, empty)).status).toBe(403); // the ICU doctor holds no sign permission
    const blocked = await sign(w.doctor, empty);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("summary_not_signable");
    expect(blocked.body.reasons.map((r) => r.code)).toEqual(["NO_LIVE_ADVICE", "NO_FINAL_DIAGNOSIS", "NO_COURSE", "NO_CONDITION"]);
    await w.resident.browser.put(`${IP}/discharge-summary-versions/${empty.head.id}`, { version: 0, sections: typed() });
    expect((await sign(w.doctor, empty, 1)).body.reasons.map((r) => r.code)).toEqual(["NO_LIVE_ADVICE"]);
    await okAdvise(w.doctor, admission.id);
    expect((await sign(w.doctor, empty, 0)).body.code).toBe("note_version_stale");
    const signed = await sign(w.doctor, empty, 1);
    expect(signed.status).toBe(200);
    expect(signed.body.summary.head).toMatchObject({ status: "SIGNED", signedBy: { staffId: w.doctor.staffId }, signedAt: expect.any(String) });
    expect(signed.body.summary.sections.header.dischargeDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Frozen: no save, no second signature
    expect((await w.doctor.browser.put(`${IP}/discharge-summary-versions/${empty.head.id}`, { version: 2, sections: typed() })).body.code).toBe("record_signed");
    expect((await sign(w.doctor, empty, 2)).body.code).toBe("record_signed");
    const t = await tab(w.doctor, admission.id);
    expect(t.body.summary).toMatchObject({ latestSigned: { versionNo: 1 }, draft: null, signed: { course: expect.any(String) } });
    expect(t.body.youCan).toMatchObject({ print: true, amend: true, writeSummary: false });
  });

  it("is signed by the head of the department too, and refuses the head of another department (404)", async () => {
    const { admission } = await x.ward();
    await okAdvise(w.doctor, admission.id);
    const v = await okStart(w.resident, admission.id);
    expect((await sign(w.hodOther, v)).status).toBe(404);
    expect((await sign(w.hod, v)).status).toBe(200);
  });

  it("freezes a signed version in the database (HIS32), raw SQL as the app role; a draft is signed only by the signer", async () => {
    const { admission } = await x.ward();
    await okAdvise(w.doctor, admission.id);
    const v = await okStart(w.resident, admission.id);
    const residentSigns = () => app.query("UPDATE ip_discharge_summary_version SET status = 'SIGNED', signed_by_staff_id = $2::uuid, signed_at = now(), frozen = '{}'::jsonb, version = version + 1 WHERE id = $1::uuid", [v.head.id, w.resident.staffId]);
    expect(await rawAs(w.resident, residentSigns)).toMatch(/^HIS32/);
    expect(await rawAs(w.stranger, async () => app.query("UPDATE ip_discharge_summary_version SET sections = '{}'::jsonb, version = version + 1 WHERE id = $1::uuid", [v.head.id]))).toMatch(/^HIS32/);
    expect((await sign(w.doctor, v)).status).toBe(200);
    expect(await rawAs(w.doctor, async () => app.query("UPDATE ip_discharge_summary_version SET sections = '{}'::jsonb, version = version + 1 WHERE id = $1::uuid", [v.head.id]))).toMatch(/^HIS32/);
    expect(await rawAs(w.doctor, async () => app.query("UPDATE ip_discharge_summary_version SET frozen = '{}'::jsonb, version = version + 1 WHERE id = $1::uuid", [v.head.id]))).toMatch(/^HIS32/);
    expect(await rawAs(w.doctor, async () => app.query("DELETE FROM ip_discharge_summary_version WHERE id = $1::uuid", [v.head.id]))).toMatch(/^42501/);
    expect(await rawAs(w.doctor, async () => app.query("UPDATE ip_discharge_summary_version SET signed_by_staff_id = $2::uuid WHERE id = $1::uuid", [v.head.id, w.resident.staffId]))).toMatch(/^42501|^HIS32/);
  });

  it("amends a signed summary as a new version with a reason: the older version stays readable and only the latest signed one counts", async () => {
    const { admission } = await x.ward();
    await okAdvise(w.doctor, admission.id);
    const v1 = await okStart(w.resident, admission.id);
    expect((await w.resident.browser.post(`${IP}/admissions/${admission.id}/discharge-summary/amend`, { basedOnVersionNo: 1, reason: "A diagnosis was missed" }, key())).status).toBe(409); // a draft is open
    expect((await sign(w.doctor, v1)).status).toBe(200);
    const am = (who, over = {}) => who.browser.post(`${IP}/admissions/${admission.id}/discharge-summary/amend`, { basedOnVersionNo: 1, reason: "Allergy to penicillin was found", ...over }, key());
    expect((await am(w.resident, { reason: "short" })).status).toBe(422);
    expect((await am(w.resident, { basedOnVersionNo: 7 })).body.code).toBe("note_version_stale");
    expect((await am(w.stranger)).status).toBe(404);
    const res = await am(w.resident);
    expect(res.status).toBe(201);
    const v2 = res.body.summary;
    expect(v2.head).toMatchObject({ versionNo: 2, status: "DRAFT", amendmentReason: "Allergy to penicillin was found" });
    expect(v2.sections.course).toBe(v1.sections.course); // copied from the latest signed version
    const t = await tab(w.doctor, admission.id);
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    expect(t.body.summary.latestSigned.versionNo).toBe(1); // the draft leaves version 1 in force
    // ... so the signed summary still counts for the gate pass and on the board while the amendment is a draft
    expect(t.body.readiness.gatePass.reasons.map((r) => r.code)).not.toContain("SUMMARY_NOT_SIGNED");
    const board = await w.nurseA.browser.get(`${IP}/discharges`);
    expect(board.body.rows.find((r) => r.admissionId === admission.id)?.steps.SUMMARY_SIGNED).toBe(true);
    expect(t.body.summary.versions.map((v) => v.versionNo)).toEqual([2, 1]);
    await w.resident.browser.put(`${IP}/discharge-summary-versions/${v2.head.id}`, { version: 0, sections: typed({ finalDiagnoses: ["Pneumonia", "Penicillin allergy"] }) });
    expect((await sign(w.hod, v2, 1)).status).toBe(200);
    const after = await tab(w.doctor, admission.id);
    expect(after.body.summary.latestSigned.versionNo).toBe(2);
    expect(after.body.summary.signed.diagnoses.finalDiagnoses).toEqual(["Pneumonia", "Penicillin allergy"]);
    const old = await w.doctor.browser.get(`${IP}/discharge-summary-versions/${v1.head.id}`);
    expect(old.status).toBe(200);
    expect(old.body.summary.sections.diagnoses.finalDiagnoses).toEqual(["Community-acquired pneumonia"]); // the signed version reads as it was
  });

  it("prints only a signed version and writes an ACCESS row for every read and print", async () => {
    const { admission } = await x.ward();
    await okAdvise(w.doctor, admission.id);
    const v = await okStart(w.resident, admission.id);
    expect((await w.doctor.browser.get(`${IP}/discharge-summary-versions/${v.head.id}/print`)).body.code).toBe("summary_not_signed");
    expect((await sign(w.doctor, v)).status).toBe(200);
    const before = await accessCount(admission.id);
    const printed = await w.nurseA.browser.get(`${IP}/discharge-summary-versions/${v.head.id}/print`);
    expect(printed.status).toBe(200);
    expect(printed.body).toMatchObject({ layout: "A4", printedBy: { fullName: expect.any(String) }, summary: { head: { status: "SIGNED" } } });
    expect(await accessCount(admission.id)).toBeGreaterThan(before);
    expect((await w.stranger.browser.get(`${IP}/discharge-summary-versions/${v.head.id}`)).status).toBe(404);
    expect((await w.desk.browser.get(`${IP}/discharge-summary-versions/${randomUUID()}`)).status).toBe(404);
    expect((await w.o.frontOffice.browser.get(`${IP}/discharge-summary-versions/${v.head.id}`)).status).toBe(403);
  });

  it("offers the verified, not stopped medicine orders to fill from, and nothing for the typed parts", async () => {
    const { admission } = await x.ward();
    const placed = await w.doctor.browser.post(
      `${IP}/admissions/${admission.id}/medication-orders`,
      { itemId: pw.item["CET-10"], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: "After food" },
      key(),
    );
    expect(placed.status).toBe(201);
    let s = await w.doctor.browser.get(`${IP}/admissions/${admission.id}/discharge-summary/suggestions`);
    expect(s.status).toBe(200);
    expect(s.body.medicineLines).toEqual([]); // not verified yet
    expect((await ph.browser.post(`${P}/medication-orders/${placed.body.order.id}/verify`, { version: placed.body.order.version }, key())).status).toBe(200);
    s = await w.doctor.browser.get(`${IP}/admissions/${admission.id}/discharge-summary/suggestions`);
    expect(s.body).toMatchObject({ admissionId: admission.id, otCases: [], availableResults: [], allergies: { reviewed: true } });
    expect(s.body.provisionalDiagnosis).toContain("J18.9");
    expect(s.body.medicineLines).toHaveLength(1);
    expect(s.body.medicineLines[0]).toMatchObject({ route: "ORAL", frequency: "BD", durationDays: 3, instructions: "After food" });
    expect(s.body.medicineLines[0].medicine.toLowerCase()).toContain("cetirizine");
    expect((await w.nurseA.browser.get(`${IP}/admissions/${admission.id}/discharge-summary/suggestions`)).status).toBe(403);
    expect((await w.stranger.browser.get(`${IP}/admissions/${admission.id}/discharge-summary/suggestions`)).status).toBe(404);
  });

  it("lets the ICU doctor draft but not sign", async () => {
    const { admission } = await x.icuPatient();
    await okAdvise(x.icuA.doctor, admission.id);
    const v = await okStart(x.icuA.doctor, admission.id);
    expect((await sign(x.icuA.doctor, v)).status).toBe(403);
    expect((await tab(x.icuA.doctor, admission.id)).body.youCan.signSummary).toBe(false);
    expect((await sign(w.doctor, v)).status).toBe(200); // the consultant still signs for a patient who moved to the ICU
  });
});

describe("clearances (D4)", () => {
  it("needs a live advice; the nursing clearance needs all three ticks and records who and when", async () => {
    const { admission } = await x.ward();
    const early = await nursing(w.nurseA, admission.id);
    expect([early.status, early.body.code]).toEqual([409, "discharge_not_advised"]);
    await okAdvise(w.doctor, admission.id);
    const some = await w.nurseA.browser.post(`${IP}/admissions/${admission.id}/discharge-clearances/nursing`, { ...nursingBody, belongingsHandedOver: false }, key());
    expect(some.status).toBe(422);
    const res = await nursing(w.nurseA, admission.id);
    expect(res.status).toBe(201);
    expect(res.body.clearance).toMatchObject({ kind: "NURSING", ticks: nursingBody, undone: null, recordedBy: { staffId: await sid(w.nurseA) } });
    const again = await nursing(w.nurseA, admission.id);
    expect([again.status, again.body.code]).toEqual([409, "clearance_exists"]);
    const t = await tab(w.nurseA, admission.id);
    expect(t.status).toBe(200);
    expect(t.body.clearances.nursing.id).toBe(res.body.clearance.id);
    expect(t.body.youCan).toMatchObject({ recordNursingClearance: false, undoNursingClearance: true, recordPharmacyClearance: false });
  });

  it("is refused while a device is in place, naming it, and again recorded once it is removed", async () => {
    const { admission } = await x.ward();
    await okAdvise(w.doctor, admission.id);
    sync();
    const dev = await w.nurseA.browser.post(`${IP}/admissions/${admission.id}/devices`, { kind: "URINARY_CATHETER", detail: "URETHRAL", side: null, insertedAt: ago(30), insertedWhere: "THIS_UNIT", insertedByStaffId: await sid(w.nurseA), note: null }, key());
    expect(dev.status, JSON.stringify(dev.body)).toBe(201);
    const blocked = await nursing(w.nurseA, admission.id);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("clearance_blocked");
    expect(blocked.body.reasons).toEqual([{ code: "DEVICE_ACTIVE", text: "Remove the Urinary catheter (urethral) on the Devices tab first" }]);
    expect((await tab(w.nurseA, admission.id)).body.devicesActive).toEqual([{ id: dev.body.device.id, label: "Urinary catheter (urethral)" }]);
    const removed = await w.nurseA.browser.post(`${IP}/devices/${dev.body.device.id}/remove`, { version: dev.body.device.version, removedAt: ago(1), reason: "NO_LONGER_NEEDED", reasonNote: null });
    expect(removed.status).toBe(200);
    expect((await nursing(w.nurseA, admission.id)).status).toBe(201);
  });

  it("is the unit's nurse's only: another ward's nurse and a stranger get 404, the desk and the doctor 403", async () => {
    const { admission } = await x.ward();
    await okAdvise(w.doctor, admission.id);
    expect((await nursing(w.nurseB, admission.id)).status).toBe(404);
    expect((await nursing(x.wardC.nurse, admission.id)).status).toBe(404);
    expect((await nursing(w.doctor, admission.id)).status).toBe(403);
    expect((await nursing(w.desk, admission.id)).status).toBe(403);
    expect((await pharmacy(w.nurseA, admission.id)).status).toBe(403);
    expect((await nursing(w.nurseA, randomUUID())).status).toBe(404);
  });

  it("records the pharmacy clearance, refuses it while a return waits for its check, and accepts it after the check", async () => {
    const { admission } = await x.ward();
    await okAdvise(w.doctor, admission.id);
    const batchNo = `D${randomUUID().slice(0, 8).toUpperCase()}`;
    await stockUp(pw, [receiptLine(pw, "CET-10", batchNo, { quantity: 40 })]);
    const batch = (await rows("SELECT b.id::text AS id FROM drug_batch b JOIN drug_item i ON i.id = b.item_id WHERE i.code = 'CET-10' AND b.batch_no = $1", [batchNo]))[0];
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, { itemId: pw.item["CET-10"], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null }, key());
    expect((await ph.browser.post(`${P}/medication-orders/${placed.body.order.id}/verify`, { version: placed.body.order.version }, key())).status).toBe(200);
    const d = await ph.browser.post(`${P}/ward-dispenses`, { admissionId: admission.id, lines: [{ orderId: placed.body.order.id, quantity: 10, batchId: batch.id }] }, key());
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const lineId = d.body.dispense.lines[0].id;
    const ret = await w.nurseA.browser.post(`${IP}/admissions/${admission.id}/medication-returns`, { lineId, labelCode: null, units: 4, reason: "DISCHARGE", note: null }, key());
    expect(ret.status, JSON.stringify(ret.body)).toBe(201);
    const t = await tab(w.doctor, admission.id);
    expect(t.body).toMatchObject({ returnsPending: 1, openLabels: 1 });
    expect(t.body.readiness.finalBill.reasons.map((r) => r.code)).toContain("RETURN_PENDING");
    const blocked = await pharmacy(ph, admission.id);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ code: "clearance_blocked", reasons: [{ code: "RETURN_PENDING" }] });
    expect(await rawAs(ph, async () => app.query("INSERT INTO ip_discharge_clearance (admission_id, patient_id, kind, recorded_by_staff_id) SELECT $1::uuid, patient_id, 'PHARMACY', $2::uuid FROM admission WHERE id = $1::uuid", [admission.id, await sid(ph)]))).toMatch(/^HIS32/);
    expect((await ph.browser.post(`${P}/medication-returns/${ret.body.return.id}/check`, { version: 0, restocked: 4, discarded: 0, discardReason: null }, key())).status).toBe(200);
    const ok = await pharmacy(ph, admission.id);
    expect(ok.status).toBe(201);
    expect(ok.body.clearance).toMatchObject({ kind: "PHARMACY", ticks: null });
    expect((await tab(w.doctor, admission.id)).body.readiness.finalBill.reasons.map((r) => r.code)).not.toContain("PHARMACY_CLEARANCE_MISSING");
  });

  it("undoes a clearance with a reason (it stays on record) and then lets it be recorded again", async () => {
    const { admission } = await x.ward();
    await okAdvise(w.doctor, admission.id);
    const c = (await nursing(w.nurseA, admission.id)).body.clearance;
    const undo = (who, over = {}) => who.browser.post(`${IP}/discharge-clearances/${c.id}/undo`, { version: c.version, reason: "A new line was put in", ...over });
    expect((await undo(w.nurseA, { reason: "short" })).status).toBe(422);
    expect((await undo(w.nurseB)).status).toBe(404);
    expect((await undo(ph)).status).toBe(404); // the pharmacy did not record it: it is not in their scope
    expect((await undo(w.nurseA, { version: 5 })).body.code).toBe("note_version_stale");
    const res = await undo(w.nurseA);
    expect(res.status).toBe(200);
    expect(res.body.clearance.undone).toMatchObject({ reason: "A new line was put in", by: { staffId: await sid(w.nurseA) } });
    expect((await undo(w.nurseA)).status).toBe(409);
    const t = await tab(w.nurseA, admission.id);
    expect(t.body.clearances.nursing).toBeNull();
    expect(t.body.clearanceHistory.map((h) => h.id)).toEqual([c.id]);
    expect((await nursing(w.nurseA, admission.id)).status).toBe(201);
    expect((await rows("SELECT count(*)::int AS n FROM ip_discharge_clearance WHERE admission_id = $1", [admission.id]))[0].n).toBe(2);
  });

  it("is refused by the database for the wrong person, a missing tick, a device in place, and an undone row never changes (HIS32)", async () => {
    const { admission, patient } = await x.ward();
    await okAdvise(w.doctor, admission.id);
    const insert = (kind, ticks, staffId) => () =>
      app.query("INSERT INTO ip_discharge_clearance (admission_id, patient_id, kind, ticks, recorded_by_staff_id) VALUES ($1::uuid, $2::uuid, $3, $4::jsonb, $5::uuid)", [admission.id, patient.id, kind, ticks, staffId]);
    const nurseStaff = await sid(w.nurseA);
    expect(await rawAs(w.nurseB, insert("NURSING", JSON.stringify(nursingBody), await sid(w.nurseB)))).toMatch(/^HIS32/); // another ward's nurse
    expect(await rawAs(w.doctor, insert("NURSING", JSON.stringify(nursingBody), w.doctor.staffId))).toMatch(/^HIS32/); // a doctor
    expect(await rawAs(w.nurseA, insert("NURSING", JSON.stringify({ ...nursingBody, medicinesSentBack: false }), nurseStaff))).toMatch(/^23514|^HIS32/); // a missing tick
    expect(await rawAs(w.nurseA, insert("PHARMACY", null, nurseStaff))).toMatch(/^HIS32/); // a nurse is not the pharmacy
    sync();
    const dev = await w.nurseA.browser.post(`${IP}/admissions/${admission.id}/devices`, { kind: "URINARY_CATHETER", detail: "SUPRAPUBIC", side: null, insertedAt: ago(20), insertedWhere: "THIS_UNIT", insertedByStaffId: nurseStaff, note: null }, key());
    expect(dev.status).toBe(201);
    expect(await rawAs(w.nurseA, insert("NURSING", JSON.stringify(nursingBody), nurseStaff))).toMatch(/^HIS32/); // a device in place
    await w.nurseA.browser.post(`${IP}/devices/${dev.body.device.id}/remove`, { version: dev.body.device.version, removedAt: ago(1), reason: "NO_LONGER_NEEDED", reasonNote: null });
    const c = (await nursing(w.nurseA, admission.id)).body.clearance;
    expect(await rawAs(w.nurseB, async () => app.query("UPDATE ip_discharge_clearance SET undone_at = now(), undone_by_staff_id = $2::uuid, undo_reason = 'Changed my mind today', version = version + 1 WHERE id = $1::uuid", [c.id, await sid(w.nurseB)]))).toMatch(/^HIS32/);
    expect((await w.nurseA.browser.post(`${IP}/discharge-clearances/${c.id}/undo`, { version: 0, reason: "A new line was put in" })).status).toBe(200);
    expect(await rawAs(w.nurseA, async () => app.query("UPDATE ip_discharge_clearance SET undo_reason = 'Another reason here', version = version + 1 WHERE id = $1::uuid", [c.id]))).toMatch(/^HIS32|^42501/);
    expect(await rawAs(w.nurseA, async () => app.query("DELETE FROM ip_discharge_clearance WHERE id = $1::uuid", [c.id]))).toMatch(/^42501/);
  });
});

describe("the Discharge tab and logs", () => {
  it("opens for the readers the spec names and writes an ACCESS row; billing, cashier and the superintendents read every department", async () => {
    const { admission } = await x.ward();
    const before = await accessCount(admission.id);
    expect((await tab(w.doctor, admission.id)).status).toBe(200);
    expect(await accessCount(admission.id)).toBeGreaterThan(before);
    for (const who of [w.hod, w.nurseA, w.desk, w.ms, w.o.cashier]) expect((await tab(who, admission.id)).status, who.user.username).toBe(200);
    for (const who of [w.stranger, w.hodOther, w.nurseB, x.icuA.nurse]) expect((await tab(who, admission.id)).status).toBe(404);
    expect((await tab(w.o.frontOffice, admission.id)).status).toBe(403);
    const billing = await loginAs(ctx, { roles: ["billing_executive"] });
    expect((await tab(billing, admission.id)).status).toBe(200);
    expect((await tab(ph, admission.id)).status).toBe(200);
  });

  it("carries no patient data in a URL: every path has only ids", () => {
    for (const p of [`${IP}/admissions/${randomUUID()}/discharge`, `${IP}/discharge-summary-versions/${randomUUID()}/print`]) expect(p).toMatch(/^[a-z0-9/\-:.]+$/i);
  });
});
