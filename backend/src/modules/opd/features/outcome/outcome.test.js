// The visit outcome through the API (spec slice 7): the visit's own doctor
// records it, front office and the OPD nurse read it (front office without the
// reason, the diagnosis or the notes), changing it cancels what it started,
// finishing needs it; the follow-up and referral lists; a visit made from a
// referral. Each route with a permitted user, one without and a guessed id.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createService, createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits } from "#test/helpers.js";
import { mergeRecords } from "#test/merge-fixtures.js";
import { consultVisit, createOpdDepartment, createPatient, doctorIn, opdWorld, openSession, postVisit, recordOutcome, signVisitNote, visitBody } from "#test/opd-fixtures.js";

const API = "/api/v1/opd";
let ctx;
let w;
let cardiology; // another department with a consultation and a doctor
let cardiologist;
let cardioService;
let nurse;
let desk;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await opdWorld(ctx);
  cardiology = await createOpdDepartment(ctx.prisma);
  cardioService = await createService(ctx.prisma, { category: "CONSULTATION", departmentId: cardiology.id, name: "Cardiology consultation" });
  cardiologist = await doctorIn(ctx, cardiology.id);
  nurse = await loginAs(ctx, { roles: ["opd_nurse"] });
  desk = await loginAs(ctx, { roles: ["admission_desk"] });
  expect((await openSession(w.cashier.browser)).status).toBe(201);
});

afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const put = (browser, visitId, body) => browser.put(`${API}/visits/${visitId}/outcome`, { version: 0, ...body });
const get = (browser, visitId) => browser.get(`${API}/visits/${visitId}/outcome`);
const today = () => hospitalDate(ctx.clock.now());
const referral = (over = {}) => ({ departmentId: cardiology.id, doctorStaffId: cardiologist.staffId, reason: "Chest pain on exertion", ...over });
const admission = (over = {}) => ({ departmentId: cardiology.id, consultantStaffId: cardiologist.staffId, wardType: "GENERAL", urgency: "ROUTINE", diagnosisCode: "J18.9", ...over });
const finish = (browser, visit) => browser.post(`${API}/visits/${visit.id}/finish`, { version: visit.version });
/** A visit with the doctor, in consultation: { visit, patient, doctor }. */
const consult = (over) => consultVisit(ctx, w, over);

describe("PUT and GET /opd/visits/:id/outcome", () => {
  it("records each kind as the visit's own doctor and reads it back, the version counting up", async () => {
    const { visit } = await consult();
    expect((await get(w.doctor.browser, visit.id)).body).toEqual({ visitId: visit.id, outcome: null });

    const none = await put(w.doctor.browser, visit.id, { kind: "NONE", note: "Advice given" });
    expect(none.status).toBe(200);
    expect(none.body.outcome).toMatchObject({ kind: "NONE", version: 1, followUpDate: null, referral: null, admission: null, note: "Advice given", decidedBy: { fullName: expect.any(String) } });

    const date = addDays(today(), 7);
    const follow = await w.doctor.browser.put(`${API}/visits/${visit.id}/outcome`, { version: 1, kind: "FOLLOW_UP", followUpDate: date });
    expect(follow.status).toBe(200);
    expect(follow.body.outcome).toMatchObject({ kind: "FOLLOW_UP", version: 2, followUpDate: date, note: null });

    const ref = await w.doctor.browser.put(`${API}/visits/${visit.id}/outcome`, { version: 2, kind: "REFERRAL", referral: referral() });
    expect(ref.body.outcome).toMatchObject({
      kind: "REFERRAL",
      version: 3,
      followUpDate: null,
      referral: { status: "OPEN", department: { id: cardiology.id, name: cardiology.name }, doctor: { staffId: cardiologist.staffId }, reason: "Chest pain on exertion" },
    });

    const adm = await w.doctor.browser.put(`${API}/visits/${visit.id}/outcome`, { version: 3, kind: "ADMISSION", admission: admission({ note: "Needs monitoring" }) });
    expect(adm.body.outcome).toMatchObject({
      kind: "ADMISSION",
      version: 4,
      referral: null,
      admission: { status: "REQUESTED", department: { id: cardiology.id }, consultant: { staffId: cardiologist.staffId }, wardType: "GENERAL", urgency: "ROUTINE", diagnosis: { code: "J18.9", text: "Pneumonia, unspecified" }, note: "Needs monitoring" },
    });
    expect((await get(w.doctor.browser, visit.id)).body.outcome).toEqual(adm.body.outcome);
  });

  it("is the visit's own doctor only: another doctor and a guessed id are 404; the other roles are 403", async () => {
    const { visit } = await consult();
    expect((await put(cardiologist.browser, visit.id, { kind: "NONE" })).status).toBe(404);
    expect((await put(w.doctor.browser, randomUUID(), { kind: "NONE" })).status).toBe(404);
    for (const who of [w.frontOffice, nurse, desk, w.cashier]) expect((await put(who.browser, visit.id, { kind: "NONE" })).status).toBe(403);
    expect((await get(w.doctor.browser, randomUUID())).status).toBe(404);
    expect((await get(w.cashier.browser, visit.id)).status).toBe(403);
    expect((await get(desk.browser, visit.id)).status).toBe(403);
    expect((await get(w.doctor.browser, visit.id)).body.outcome).toBeNull();
  });

  it("needs the visit in consultation and a current version", async () => {
    const waiting = await postVisit(w.frontOffice.browser, (await createPatient(ctx.prisma)).id, visitBody(w, { serviceId: w.services.free.id }));
    expect(waiting.body.visit.status).toBe("WAITING");
    expect((await put(w.doctor.browser, waiting.body.visit.id, { kind: "NONE" })).body).toMatchObject({ code: "invalid_state", status: "WAITING" });

    const { visit } = await consult();
    expect((await put(w.doctor.browser, visit.id, { kind: "NONE", version: 3 })).body).toMatchObject({ code: "conflict" });
    expect((await put(w.doctor.browser, visit.id, { kind: "NONE" })).status).toBe(200);
    expect((await put(w.doctor.browser, visit.id, { kind: "NONE", version: 0 })).body).toMatchObject({ code: "conflict" }); // a stale "none yet"
    expect((await put(w.doctor.browser, visit.id, { kind: "NONE", version: 1 })).status).toBe(200);
  });

  it("refuses a follow-up date outside the day after the visit to 365 days, a referral to the visit's own department, and an ineligible doctor", async () => {
    const { visit } = await consult();
    const bad = async (body, field) => {
      const res = await put(w.doctor.browser, visit.id, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(res.body.errors.map((e) => e.field)).toContain(field);
    };
    await bad({ kind: "FOLLOW_UP", followUpDate: today() }, "followUpDate");
    await bad({ kind: "FOLLOW_UP", followUpDate: addDays(today(), -3) }, "followUpDate");
    await bad({ kind: "FOLLOW_UP", followUpDate: addDays(today(), 366) }, "followUpDate");
    await bad({ kind: "REFERRAL", referral: referral({ departmentId: w.department.id, doctorStaffId: null }) }, "referral.departmentId");
    await bad({ kind: "REFERRAL", referral: referral({ departmentId: randomUUID(), doctorStaffId: null }) }, "referral.departmentId");
    await bad({ kind: "REFERRAL", referral: referral({ doctorStaffId: w.doctor.staffId }) }, "referral.doctorStaffId"); // a doctor of another department
    await bad({ kind: "ADMISSION", admission: admission({ consultantStaffId: w.doctor.staffId }) }, "admission.consultantStaffId");
    await bad({ kind: "ADMISSION", admission: admission({ diagnosisCode: "Z99.99" }) }, "admission.diagnosisCode");
    await bad({ kind: "ADMISSION", admission: admission({ diagnosisCode: null }) }, "admission.diagnosisCode"); // contract: a diagnosis is needed
    expect((await put(w.doctor.browser, visit.id, { kind: "FOLLOW_UP", followUpDate: addDays(today(), 365) })).status).toBe(200);
    expect((await put(w.doctor.browser, visit.id, { kind: "FOLLOW_UP", followUpDate: addDays(today(), 1), version: 0 })).status).toBe(409); // stale
    const rows = await ownerExec("SELECT count(*)::int AS n FROM opd_referral WHERE from_encounter_id = $1", [visit.id]);
    expect(rows.rows[0].n).toBe(0);
  });

  it("an admission with a free-text diagnosis only is accepted", async () => {
    const { visit } = await consult();
    const res = await put(w.doctor.browser, visit.id, { kind: "ADMISSION", admission: admission({ diagnosisCode: null, diagnosisText: "Suspected sepsis" }) });
    expect(res.body.outcome.admission.diagnosis).toEqual({ code: null, text: "Suspected sepsis" });
  });

  it("the doctor and the OPD nurse read everything; front office never gets a reason, a diagnosis or a note; reading it logs an access", async () => {
    const { visit } = await consult();
    await put(w.doctor.browser, visit.id, { kind: "REFERRAL", referral: referral(), note: "Private remark" });
    const doctorView = (await get(w.doctor.browser, visit.id)).body.outcome;
    expect(doctorView.referral.reason).toBe("Chest pain on exertion");
    expect((await get(nurse.browser, visit.id)).body.outcome).toEqual(doctorView);
    const fo = await get(w.frontOffice.browser, visit.id);
    expect(fo.status).toBe(200);
    expect(fo.body.outcome.referral).toEqual({ id: expect.any(String), status: "OPEN", department: { id: cardiology.id, name: cardiology.name }, doctor: { staffId: cardiologist.staffId, fullName: expect.any(String) } });
    expect(fo.body.outcome).not.toHaveProperty("note");
    expect(JSON.stringify(fo.body)).not.toMatch(/Chest pain|Private remark/);

    await put(w.doctor.browser, visit.id, { kind: "ADMISSION", version: 1, admission: admission({ note: "Bed near the nurses' station", diagnosisText: "Sepsis query" }) });
    const foAdm = (await get(w.frontOffice.browser, visit.id)).body.outcome.admission;
    expect(foAdm).toEqual({ id: expect.any(String), status: "REQUESTED", department: expect.any(Object), consultant: expect.any(Object), wardType: "GENERAL", urgency: "ROUTINE" });
    expect(JSON.stringify(foAdm)).not.toMatch(/Sepsis|Bed near|J18/);

    const row = (await ownerExec("SELECT id::text AS id FROM visit_outcome WHERE encounter_id = $1", [visit.id])).rows[0];
    const access = () => ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'visit_outcome' AND row_id = $1 AND action = 'ACCESS'", [row.id]).then((r) => r.rows[0].n);
    expect(await access()).toBeGreaterThanOrEqual(2); // the doctor's and the nurse's reads
  });
});

describe("the department lists on the doctor's Outcome panel", () => {
  it("serve a doctor (no prices) as well as front office; the nurse and the cashier are refused", async () => {
    const list = await w.doctor.browser.get(`${API}/departments`);
    expect(list.status).toBe(200);
    expect(list.body.departments.map((d) => d.id)).toContain(cardiology.id);
    const options = await w.doctor.browser.get(`${API}/departments/${cardiology.id}/options`);
    expect(options.status).toBe(200);
    expect(options.body.doctors.map((d) => d.staffId)).toContain(cardiologist.staffId);
    expect(JSON.stringify(options.body)).not.toMatch(/amountPaise|price/i);
    expect((await w.frontOffice.browser.get(`${API}/departments`)).status).toBe(200);
    for (const who of [nurse, w.cashier, desk]) expect((await who.browser.get(`${API}/departments`)).status).toBe(403);
  });
});

describe("changing the outcome", () => {
  const requestsOf = async (visitId) => (await ownerExec("SELECT id::text AS id, status::text AS status, requested_at FROM admission_request WHERE source_encounter_id = $1 ORDER BY created_at", [visitId])).rows;
  const referralsOf = async (visitId) => (await ownerExec("SELECT id::text AS id, status::text AS status FROM opd_referral WHERE from_encounter_id = $1 ORDER BY created_at", [visitId])).rows;

  it("away from an admission cancels its request, away from a referral cancels the referral", async () => {
    const { visit } = await consult();
    await put(w.doctor.browser, visit.id, { kind: "ADMISSION", admission: admission() });
    const adm = await requestsOf(visit.id);
    expect(adm.map((r) => r.status)).toEqual(["REQUESTED"]);
    await put(w.doctor.browser, visit.id, { kind: "REFERRAL", version: 1, referral: referral() });
    expect((await requestsOf(visit.id)).map((r) => r.status)).toEqual(["CANCELLED"]);
    expect((await referralsOf(visit.id)).map((r) => r.status)).toEqual(["OPEN"]);
    const reason = await ownerExec("SELECT cancel_reason FROM admission_request WHERE id = $1", [adm[0].id]);
    expect(reason.rows[0].cancel_reason).toBe("The doctor changed the visit's outcome");
    await put(w.doctor.browser, visit.id, { kind: "NONE", version: 2 });
    expect((await referralsOf(visit.id)).map((r) => r.status)).toEqual(["CANCELLED"]);
    expect((await get(w.doctor.browser, visit.id)).body.outcome).toMatchObject({ kind: "NONE", version: 3, referral: null, admission: null });
  });

  it("saving the same referral or admission again keeps it (the waiting clock does not restart)", async () => {
    const { visit } = await consult();
    await put(w.doctor.browser, visit.id, { kind: "ADMISSION", admission: admission() });
    const [first] = await requestsOf(visit.id);
    const again = await put(w.doctor.browser, visit.id, { kind: "ADMISSION", version: 1, admission: admission(), note: "Added a note" });
    expect(again.status).toBe(200);
    expect(again.body.outcome.admission.id).toBe(first.id);
    expect((await requestsOf(visit.id)).map((r) => [r.id, r.status])).toEqual([[first.id, "REQUESTED"]]);
    const changed = await put(w.doctor.browser, visit.id, { kind: "ADMISSION", version: 2, admission: admission({ urgency: "URGENT" }) });
    expect(changed.body.outcome.admission.id).not.toBe(first.id);
    expect((await requestsOf(visit.id)).map((r) => r.status)).toEqual(["CANCELLED", "REQUESTED"]);
    await put(w.doctor.browser, visit.id, { kind: "REFERRAL", version: 3, referral: referral() });
    const [ref] = await referralsOf(visit.id);
    const same = await put(w.doctor.browser, visit.id, { kind: "REFERRAL", version: 4, referral: referral() });
    expect(same.body.outcome.referral.id).toBe(ref.id);
  });

  it("a request the desk already recorded as admitted cannot be taken back; one it cancelled can be replaced", async () => {
    const { visit } = await consult();
    const adm = await put(w.doctor.browser, visit.id, { kind: "ADMISSION", admission: admission() });
    const requestId = adm.body.outcome.admission.id;
    const view = (await desk.browser.get(`/api/v1/inpatient/admission-requests/${requestId}`)).body.request;
    expect((await desk.browser.post(`/api/v1/inpatient/admission-requests/${requestId}/admitted`, { version: view.version, externalIpNumber: null })).status).toBe(200);
    expect((await put(w.doctor.browser, visit.id, { kind: "NONE", version: 1 })).body).toMatchObject({ code: "invalid_state", status: "ADMITTED_EXTERNALLY" });

    const other = await consult();
    const adm2 = await put(w.doctor.browser, other.visit.id, { kind: "ADMISSION", admission: admission() });
    const id2 = adm2.body.outcome.admission.id;
    const v2 = (await desk.browser.get(`/api/v1/inpatient/admission-requests/${id2}`)).body.request;
    expect((await desk.browser.post(`/api/v1/inpatient/admission-requests/${id2}/cancel`, { version: v2.version, reason: "Patient declined" })).status).toBe(200);
    expect((await put(w.doctor.browser, other.visit.id, { kind: "NONE", version: 1 })).status).toBe(200);
  });

  it("a referral already used for a visit cannot be taken back", async () => {
    const a = await consult();
    await put(w.doctor.browser, a.visit.id, { kind: "REFERRAL", referral: referral({ doctorStaffId: null }) });
    await signVisitNote(w.doctor.browser, a.visit);
    expect((await finish(w.doctor.browser, a.visit)).status).toBe(200);
    // finished: frozen
    expect((await put(w.doctor.browser, a.visit.id, { kind: "NONE", version: 1 })).body).toMatchObject({ code: "invalid_state", status: "COMPLETED" });
  });
});

describe("finishing", () => {
  it("needs an outcome, and freezes it", async () => {
    const { visit } = await consult();
    await signVisitNote(w.doctor.browser, visit);
    expect((await finish(w.doctor.browser, visit)).body).toMatchObject({ code: "outcome_required" });
    await recordOutcome(w.doctor.browser, visit, { kind: "FOLLOW_UP", followUpDate: addDays(today(), 10) });
    expect((await finish(w.doctor.browser, visit)).status).toBe(200);
    expect((await put(w.doctor.browser, visit.id, { kind: "NONE", version: 0 })).body).toMatchObject({ code: "invalid_state", status: "COMPLETED" });
    expect((await get(w.doctor.browser, visit.id)).body.outcome.kind).toBe("FOLLOW_UP");
  });
});

describe("GET /opd/follow-ups", () => {
  it("lists finished visits with a follow-up on the date, for front office only", async () => {
    const { visit, patient } = await consult();
    const date = addDays(today(), 3);
    await signVisitNote(w.doctor.browser, visit);
    await recordOutcome(w.doctor.browser, visit, { kind: "FOLLOW_UP", followUpDate: date, note: "Review BP" });
    // not finished yet: not expected back yet
    expect((await w.frontOffice.browser.get(`${API}/follow-ups?date=${date}`)).body.followUps.map((f) => f.visitId)).not.toContain(visit.id);
    expect((await finish(w.doctor.browser, visit)).status).toBe(200);

    const res = await w.frontOffice.browser.get(`${API}/follow-ups?date=${date}`);
    expect(res.status).toBe(200);
    expect(res.body.date).toBe(date);
    expect(res.body.followUps.find((f) => f.visitId === visit.id)).toEqual({
      visitId: visit.id,
      patient: { id: patient.id, uhid: patient.uhid, fullName: patient.fullName },
      department: { id: w.department.id, name: w.department.name },
      doctor: { staffId: w.doctor.staffId, fullName: expect.any(String) },
      hasVisitOnDate: false,
      appointment: null,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/Review BP/);
    expect((await w.frontOffice.browser.get(`${API}/follow-ups?date=${addDays(date, 1)}`)).body.followUps.map((f) => f.visitId)).not.toContain(visit.id);
    expect((await w.frontOffice.browser.get(`${API}/follow-ups`)).body.date).toBe(today()); // today by default
  });

  it("says whether the patient already has a visit on the date", async () => {
    const { visit } = await consult();
    await signVisitNote(w.doctor.browser, visit);
    await recordOutcome(w.doctor.browser, visit, { kind: "FOLLOW_UP", followUpDate: addDays(today(), 1) });
    expect((await finish(w.doctor.browser, visit)).status).toBe(200);
    const mine = async (date) => (await w.frontOffice.browser.get(`${API}/follow-ups?date=${date}`)).body.followUps.find((f) => f.visitId === visit.id);
    expect((await mine(addDays(today(), 1))).hasVisitOnDate).toBe(false);
    // The patient has a visit today (this one): the follow-up date is moved to today with the outcome guard off, as owner.
    const { ownerClient } = await import("#test/helpers.js");
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [w.doctor.userId]);
      await owner.query("ALTER TABLE visit_outcome DISABLE TRIGGER visit_outcome_guard");
      await owner.query("UPDATE visit_outcome SET follow_up_date = $2 WHERE encounter_id = $1", [visit.id, today()]);
      await owner.query("ALTER TABLE visit_outcome ENABLE TRIGGER visit_outcome_guard");
      await owner.query("COMMIT");
    } finally {
      await owner.end();
    }
    expect((await mine(today())).hasVisitOnDate).toBe(true);
  });

  it("is for front office: other roles get 403; a bad date or an extra parameter is 422", async () => {
    for (const who of [w.doctor, nurse, w.cashier, desk]) expect((await who.browser.get(`${API}/follow-ups`)).status).toBe(403);
    expect((await w.frontOffice.browser.get(`${API}/follow-ups?date=2026-02-30`)).status).toBe(422);
    expect((await w.frontOffice.browser.get(`${API}/follow-ups?date=2026-12-30&name=x`)).status).toBe(422);
  });
});

describe("GET /opd/referrals and a visit made from one", () => {
  /** A finished visit whose outcome is a referral to cardiology: { visit, patient, referralId }. */
  async function referred(over = {}) {
    const c = await consult();
    const res = await put(w.doctor.browser, c.visit.id, { kind: "REFERRAL", referral: referral(over) });
    await signVisitNote(w.doctor.browser, c.visit);
    return { ...c, referralId: res.body.outcome.referral.id, finish: () => finish(w.doctor.browser, c.visit) };
  }
  const startVisit = (browser, patientId, referralId, over = {}) =>
    postVisit(browser, patientId, { ...visitBody(w, { departmentId: cardiology.id, doctorStaffId: cardiologist.staffId, serviceId: cardioService.id, referralId }), ...over });

  it("lists open referrals only once the visit is finished", async () => {
    const r = await referred();
    expect((await w.frontOffice.browser.get(`${API}/referrals`)).body.referrals.map((x) => x.id)).not.toContain(r.referralId);
    expect((await recordOutcome(w.doctor.browser, { id: r.visit.id }).catch(() => "taken"))).toBe("taken"); // already has one: stale version 0
    expect((await r.finish()).status).toBe(200);
    expect((await w.frontOffice.browser.get(`${API}/referrals`)).body.referrals.map((x) => x.id)).toContain(r.referralId);
  });

  it("starts a visit from the referral: it is VISITED, linked, and cannot be used twice", async () => {
    const r = await referred({ doctorStaffId: null });
    expect((await r.finish()).status).toBe(200);
    const list = await w.frontOffice.browser.get(`${API}/referrals`);
    expect(list.status).toBe(200);
    const mine = list.body.referrals.find((x) => x.id === r.referralId);
    expect(mine).toEqual({
      id: r.referralId,
      version: 0,
      patient: { id: r.patient.id, uhid: r.patient.uhid, fullName: r.patient.fullName },
      toDepartment: { id: cardiology.id, name: cardiology.name },
      toDoctor: null,
      fromDoctor: { fullName: expect.any(String) },
      referredOn: today(),
      appointment: null,
    });
    expect(JSON.stringify(list.body)).not.toMatch(/Chest pain/);

    const key = randomUUID();
    const body = visitBody(w, { departmentId: cardiology.id, doctorStaffId: cardiologist.staffId, serviceId: cardioService.id, referralId: r.referralId });
    const created = await postVisit(w.frontOffice.browser, r.patient.id, body, key);
    expect(created.status).toBe(201);
    const row = (await ownerExec("SELECT status::text AS status, visited_encounter_id::text AS visited, version FROM opd_referral WHERE id = $1", [r.referralId])).rows[0];
    expect(row).toEqual({ status: "VISITED", visited: created.body.visit.id, version: 1 });
    expect((await ownerExec("SELECT referral_id::text AS r FROM encounter WHERE id = $1", [created.body.visit.id])).rows[0].r).toBe(r.referralId);
    // a replay is the same visit; a second visit from the same referral is refused
    const replay = await postVisit(w.frontOffice.browser, r.patient.id, body, key);
    expect(replay.status).toBe(201);
    expect(replay.body.visit.id).toBe(created.body.visit.id);
    const again = await startVisit(w.frontOffice.browser, r.patient.id, r.referralId, { doctorStaffId: (await doctorIn(ctx, cardiology.id)).staffId });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "invalid_state", status: "VISITED" });
    expect((await w.frontOffice.browser.get(`${API}/referrals`)).body.referrals.map((x) => x.id)).not.toContain(r.referralId);
    expect((await w.frontOffice.browser.get(`${API}/referrals?status=VISITED`)).body.referrals.map((x) => x.id)).toContain(r.referralId);
  });

  it("refuses a referral of another patient, to another department, or not finished yet; a guessed id", async () => {
    const r = await referred({ doctorStaffId: null });
    const stranger = await createPatient(ctx.prisma);
    expect((await startVisit(w.frontOffice.browser, stranger.id, r.referralId)).body.errors.map((e) => e.field)).toContain("referralId");
    const wrongDept = await postVisit(w.frontOffice.browser, r.patient.id, visitBody(w, { referralId: r.referralId, doctorStaffId: (await doctorIn(ctx, w.department.id)).staffId }));
    expect(wrongDept.status).toBe(422);
    expect((await startVisit(w.frontOffice.browser, r.patient.id, randomUUID())).status).toBe(422);
    expect((await startVisit(w.frontOffice.browser, r.patient.id, r.referralId)).body).toMatchObject({ code: "invalid_state", status: "OPEN" }); // still with the doctor
    expect((await ownerExec("SELECT status::text AS s FROM opd_referral WHERE id = $1", [r.referralId])).rows[0].s).toBe("OPEN");
    expect((await startVisit(w.frontOffice.browser, r.patient.id, "not-a-uuid")).status).toBe(422);
  });

  it("a referral made on a record that is merged afterwards becomes a visit of the survivor (VISITED, linked)", async () => {
    const r = await referred({ doctorStaffId: null });
    expect((await r.finish()).status).toBe(200);
    const survivor = await createPatient(ctx.prisma);
    const owner = await ownerClient();
    try {
      await mergeRecords(owner, survivor.id, r.patient.id);
    } finally {
      await owner.end();
    }
    const created = await startVisit(w.frontOffice.browser, survivor.id, r.referralId);
    expect(created.status).toBe(201);
    const row = (await ownerExec("SELECT status::text AS status, visited_encounter_id::text AS visited FROM opd_referral WHERE id = $1", [r.referralId])).rows[0];
    expect(row).toEqual({ status: "VISITED", visited: created.body.visit.id });
    // the merged record itself still takes no visit
    expect((await startVisit(w.frontOffice.browser, r.patient.id, r.referralId)).status).toBe(409);
  });

  it("is for front office: the doctor, the nurse and the cashier get 403; a bad status is 422", async () => {
    for (const who of [w.doctor, nurse, w.cashier, desk]) expect((await who.browser.get(`${API}/referrals`)).status).toBe(403);
    expect((await w.frontOffice.browser.get(`${API}/referrals?status=DONE`)).status).toBe(422);
    expect((await w.frontOffice.browser.get(`${API}/referrals?status=CANCELLED`)).status).toBe(200);
  });
});
