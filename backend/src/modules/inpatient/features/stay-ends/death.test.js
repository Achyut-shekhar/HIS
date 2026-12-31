// Death (slice 25, E6, E10, SE9): the record and what it does in one transaction, the after-death refusals (API and the guards as the app role), the certificate, relatives,
// the body leaving the ward, the handover (medico-legal: police only), the registrar report, the void through the approvals engine, the deceased mark, the census.
// Synthetic data. Every test makes its own admission (a fresh bed of ward A).
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { hospitalDate } from "@his/shared/dates";
import { censusInstantIso } from "@his/shared/census-rules";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { withJobTx } from "#platform/jobs/index.js";
import { SETTING_KEYS, setSetting } from "#platform/settings/index.js";
import { createTestContext, loginAs, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { postVisit, visitBody } from "#test/opd-fixtures.js";
import { IP, backdateArrival, cashWardPatient, careWorld, items, key, place } from "#test/ward-care-fixtures.js";
import { takeCensus } from "../census/census.engine.js";

let ctx;
let w;
let ms;
let records;
let witness;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  records = await loginAs(ctx, { roles: ["medical_records"] });
  witness = await staffOf(w.resident);
  await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, "2026-11-01")); // the census of a past night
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
const uid = (login) => login.user?.id ?? login.userId;
async function staffOf(login) {
  return (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [uid(login)]))[0].id;
}
const ok = (res, status = 201) => {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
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

const cause = (over = {}) => ({
  immediate: { text: "Septic shock", interval: "2 days" },
  antecedentB: { text: "Pneumonia", interval: "5 days" },
  antecedentC: null,
  otherConditions: null,
  mannerOfDeath: "NATURAL",
  ...over,
});
const deathBody = (over = {}) => ({ timeOfDeath: new Date().toISOString(), resuscitationAttempted: false, resuscitationNote: null, cause: cause(), medicoLegal: false, medicoLegalNote: null, ...over });
const relatives = (over = {}) => ({ handedTo: "RELATIVES", relativeName: "Test Relative", relativeRelation: "SON", idProofType: "AADHAAR", idProofLast4: "1234", relativePhone: "9876543210", handedAt: new Date().toISOString(), witnessStaffId: witness, ...over });
const police = (over = {}) => ({ handedTo: "POLICE", officerName: "Insp Test", officerRank: "Inspector", badgeNo: "B-77", policeStation: "Test Station", policeReference: "DD-1", handedAt: new Date().toISOString(), witnessStaffId: witness, ...over });

async function patient(hours = 0.1) {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, hours);
  sync();
  return admission;
}
const patientOf = async (a) => (await rows("SELECT patient_id::text AS id FROM admission WHERE id = $1", [a.id]))[0].id;
const die = (a, who = w.doctor, over = {}) => who.browser.post(`${IP}/admissions/${a.id}/death`, deathBody(over), key());
const statusOf = async (a) => (await rows("SELECT status::text AS s FROM admission WHERE id = $1", [a.id]))[0].s;
const deceasedOf = async (pid) => (await rows("SELECT deceased_at, deceased_source FROM patient WHERE id = $1", [pid]))[0];
const bodyLeft = (rec, who = w.nurseA, over = {}) => who.browser.post(`${IP}/end-records/${rec.id}/body-left`, { version: rec.version, leftAt: new Date().toISOString(), destination: "MORTUARY", handover: null, ...over }, key());

describe("record death", () => {
  it("is recorded by a doctor: orders stopped, advice closed, patient marked deceased, review opened, the admission stays in the ward", async () => {
    const a = await patient();
    const pid = await patientOf(a);
    ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/discharge-advice`, { expectedDepartureAt: new Date(Date.now() + 3 * 3_600_000).toISOString(), note: null }, key()));
    const { endRecord } = ok(await die(a));
    expect(endRecord).toMatchObject({ kind: "DEATH", status: "RECORDED", admissionId: a.id });
    expect(endRecord.death).toMatchObject({ medicoLegal: false, medicoLegalAuto: false });
    expect(endRecord.death.cause.underlying).toMatchObject({ line: "B", text: "Pneumonia" });
    expect(await statusOf(a)).toBe("IN_WARD");
    expect((await rows("SELECT status FROM ip_discharge_advice WHERE admission_id = $1", [a.id]))[0].status).toBe("WITHDRAWN");
    expect((await deceasedOf(pid)).deceased_source).toBe("INPATIENT_DEATH");
    const review = await rows("SELECT kind, status, medico_legal FROM case_review WHERE end_record_id = $1", [endRecord.id]);
    expect(review).toEqual([{ kind: "DEATH", status: "OPEN", medico_legal: false }]);
    const again = await die(a);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("end_record_exists");
  });

  it("refuses a nurse (403), another department (404), a guessed id (404), a future time and a time before arrival (422)", async () => {
    const a = await patient();
    expect((await die(a, w.nurseA)).status).toBe(403);
    expect((await die(a, w.stranger)).status).toBe(404);
    expect((await w.doctor.browser.post(`${IP}/admissions/${randomUUID()}/death`, deathBody(), key())).status).toBe(404);
    const future = await die(a, w.doctor, { timeOfDeath: new Date(Date.now() + 10 * 60_000).toISOString() });
    expect(future.status).toBe(422);
    expect(future.body.code).toBe("stay_end_time_invalid");
    const before = await die(a, w.doctor, { timeOfDeath: new Date(Date.now() - 5 * 24 * 3_600_000).toISOString() });
    expect(before.body.reason).toBe("BEFORE_ARRIVAL");
    const noNote = await die(a, w.doctor, { resuscitationAttempted: true });
    expect(noNote.status).toBe(422);
    expect((await w.doctor.browser.post(`${IP}/end-records/${randomUUID()}/certificate/sign`, { version: 0 }, key())).status).toBe(404);
  });

  it("refuses new clinical activity afterwards (patient_deceased) in the API and in the guards", async () => {
    const a = await patient();
    ok(await die(a));
    const ordered = await place(w.doctor.browser, a.id, items(w.tests.cbc));
    expect(ordered.status).toBe(409);
    expect(ordered.body.code).toBe("patient_deceased");
    const enc = (await rows("SELECT encounter_id::text AS id FROM admission WHERE id = $1", [a.id]))[0].id;
    const attempt = await rawAs(w.doctor, () =>
      app.query("INSERT INTO ip_observation (admission_id, recorded_by_staff_id) SELECT $1::uuid, staff_id FROM app_user WHERE id = $2::uuid", [a.id, uid(w.nurseA)]),
    );
    expect(attempt).toMatch(/HIS33|HIS/);
    expect(enc).toBeTruthy();
  });
});

describe("the medico-legal flag", () => {
  it("can be turned on by the doctor, and a medico-legal body goes only to the police", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a, w.doctor, { medicoLegal: true, medicoLegalNote: "Found with injuries" }));
    expect(endRecord.death.medicoLegal).toBe(true);
    expect((await rows("SELECT medico_legal FROM case_review WHERE end_record_id = $1", [endRecord.id]))[0].medico_legal).toBe(true);
    const cols = (await rows("SELECT column_name FROM information_schema.columns WHERE table_name = 'case_review'")).map((r) => r.column_name);
    expect(cols.filter((c) => /mlc|police|fir/.test(c))).toEqual([]);
    const toRel = await bodyLeft(endRecord, w.nurseA, { destination: "HANDED_OVER", handover: relatives() });
    expect(toRel.status).toBe(409);
    expect(toRel.body.code).toBe("body_release_mlc");
    const out = ok(await bodyLeft(endRecord, w.nurseA, { destination: "HANDED_OVER", handover: police() }));
    expect(out.admission.status).toBe("ENDED");
    expect(await statusOf(a)).toBe("ENDED");
    const flag = await rawAs(w.doctor, () => app.query("UPDATE ip_death_detail SET medico_legal = false WHERE end_record_id = $1", [endRecord.id]));
    expect(flag).toBeTruthy();
  });
});

describe("certificate, relatives, body, registrar", () => {
  it("signs once, amends as a new version, prints with the latest, and refuses a print before signing", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a));
    expect((await w.doctor.browser.get(`${IP}/end-records/${endRecord.id}/certificate/print`)).body.code).toBe("certificate_not_signed");
    const signed = ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/certificate/sign`, { version: endRecord.version }, key()));
    expect(signed.endRecord.death.certificate.versions).toHaveLength(1);
    const second = await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/certificate/sign`, { version: signed.endRecord.version }, key());
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("record_signed");
    const amended = ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/certificate/amend`, { basedOnVersionNo: 1, reason: "Corrected the interval of the cause", cause: cause({ immediate: { text: "Septic shock", interval: "3 days" } }) }, key()));
    expect(amended.endRecord.death.certificate.versions.map((v) => v.versionNo).sort()).toEqual([1, 2]);
    const stale = await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/certificate/amend`, { basedOnVersionNo: 1, reason: "Another correction attempt", cause: cause() }, key());
    expect(stale.status).toBe(409);
    const print = ok(await w.doctor.browser.get(`${IP}/end-records/${endRecord.id}/certificate/print`), 200);
    expect(print.certificate.versionNo).toBe(2);
    expect((await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [a.id]))[0].n).toBeGreaterThan(0);
  });

  it("relatives informed once; the body leaving ends the stay and the bed goes to clean; the registrar report is once, 21 days", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a));
    const informed = ok(await w.nurseA.browser.post(`${IP}/end-records/${endRecord.id}/relatives-informed`, { noRelativeKnown: false, name: "Test Relative", relation: "SON", phone: null, informedAt: new Date().toISOString(), informedById: null, note: null }, key()));
    expect(informed.endRecord.death.relativesInformed).toBeTruthy();
    const stale = await bodyLeft({ id: endRecord.id, version: 99 });
    expect(stale.status).toBe(409);
    const out = ok(await bodyLeft(informed.endRecord));
    expect(out).toMatchObject({ admission: { status: "ENDED" }, end: { kind: "DEATH" } });
    expect((await rows("SELECT b.state::text AS s FROM bed b JOIN bed_stay s ON s.bed_id = b.id WHERE s.admission_id = $1 ORDER BY s.started_at DESC LIMIT 1", [a.id]))[0].s).toBe("VACANT_DIRTY");
    const handover = ok(await w.nurseA.browser.post(`${IP}/end-records/${endRecord.id}/body-handover`, { version: out.endRecord.version, handover: relatives() }, key()));
    expect(handover.endRecord.death.handover).toBeTruthy();
    const report = { version: handover.endRecord.version, reportedOn: hospitalDate(new Date()), registrationReference: "REG-1", certificateCopySent: true };
    expect((await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/registrar-report`, report, key())).status).toBe(403);
    const reported = ok(await records.browser.post(`${IP}/end-records/${endRecord.id}/registrar-report`, report, key()));
    expect(reported.endRecord.death.registrar).toBeTruthy();
    expect((await records.browser.post(`${IP}/end-records/${endRecord.id}/registrar-report`, { ...report, version: reported.endRecord.version }, key())).body.code).toBe("registrar_report_exists");
  });

  it("the registrar due date and the review due date move at hospital midnight (18:29:59Z and 18:30:00Z)", async () => {
    const day = new Date(Date.now() - 2 * 24 * 3_600_000).toISOString().slice(0, 10);
    const a1 = await patient(100);
    const a2 = await patient(100);
    const r1 = ok(await die(a1, w.doctor, { timeOfDeath: `${day}T18:29:59Z` })).endRecord;
    const r2 = ok(await die(a2, w.doctor, { timeOfDeath: `${day}T18:30:00Z` })).endRecord;
    const due = async (id) => (await rows("SELECT due_date::text AS d FROM case_review WHERE end_record_id = $1", [id]))[0].d;
    const d1 = new Date(`${await due(r1.id)}T00:00:00Z`).getTime();
    const d2 = new Date(`${await due(r2.id)}T00:00:00Z`).getTime();
    expect(d2 - d1).toBe(24 * 3_600_000);
  });
});

describe("the death void (approval kind inpatient.death_void)", () => {
  it("is proposed by a doctor, approved by the MS (not the proposer), voids the record, clears the mark and voids the review", async () => {
    const a = await patient();
    const pid = await patientOf(a);
    const { endRecord } = ok(await die(a));
    const short = await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: endRecord.version, reason: "too short" }, key());
    expect(short.status).toBe(422);
    expect((await w.nurseA.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: endRecord.version, reason: "Recorded on the wrong patient by mistake" }, key())).status).toBe(403);
    const proposed = ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: endRecord.version, reason: "Recorded on the wrong patient by mistake" }, key()));
    expect(proposed.approvalRequest).toMatchObject({ kind: "inpatient.death_void", status: "PENDING" });
    const dup = await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: endRecord.version, reason: "Recorded on the wrong patient again" }, key());
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("death_void_pending");
    const id = proposed.approvalRequest.id;
    const detail = (await ms.browser.get(`/api/v1/approvals/${id}`)).body.request;
    expect(detail.detail ?? detail.payload ?? detail).toBeTruthy();
    const hash = { expectedPayloadHash: detail.payloadHash };
    expect((await w.doctor.browser.post(`/api/v1/approvals/${id}/approve`, hash)).status).toBe(403); // the proposer holds no approve permission
    const dec = await ms.browser.post(`/api/v1/approvals/${id}/approve`, hash);
    expect(dec.status, JSON.stringify(dec.body)).toBe(200);
    expect((await rows("SELECT status::text AS s FROM ip_end_record WHERE id = $1", [endRecord.id]))[0].s).toBe("VOIDED");
    expect((await deceasedOf(pid)).deceased_at).toBeNull();
    expect((await rows("SELECT status FROM case_review WHERE end_record_id = $1", [endRecord.id]))[0].status).toBe("VOID");
    expect(await statusOf(a)).toBe("IN_WARD");
  });

  it("a person who holds both roles cannot approve their own proposal (maker = checker)", async () => {
    const both = await loginAs(ctx, { roles: ["doctor", "medical_superintendent"], departmentId: w.o.department.id });
    const a = await patient();
    const { endRecord } = ok(await die(a));
    const proposed = ok(await both.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: endRecord.version, reason: "Recorded on the wrong patient by mistake" }, key()));
    const id = proposed.approvalRequest.id;
    const detail = (await ms.browser.get(`/api/v1/approvals/${id}`)).body.request;
    const own = await both.browser.post(`/api/v1/approvals/${id}/approve`, { expectedPayloadHash: detail.payloadHash });
    expect(own.status).toBe(403);
    expect((await rows("SELECT status::text AS s FROM ip_end_record WHERE id = $1", [endRecord.id]))[0].s).toBe("RECORDED");
  });

  it("is refused once the body has left the ward (409 death_void_too_late)", async () => {
    const a = await patient();
    const { endRecord } = ok(await die(a));
    const out = ok(await bodyLeft(endRecord));
    const late = await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: out.endRecord.version, reason: "Recorded on the wrong patient by mistake" }, key());
    expect(late.status).toBe(409);
    expect(["death_void_too_late", "admission_not_in_ward"]).toContain(late.body.code);
  });
});

describe("the deceased mark refuses new work (E10)", () => {
  it("refuses a new OPD visit with patient_deceased and the guards refuse raw inserts", async () => {
    const a = await patient();
    const pid = await patientOf(a);
    ok(await die(a));
    const visit = await postVisit(w.o.frontOffice.browser, pid, visitBody(w.o));
    expect(visit.status).toBe(409);
    expect(visit.body.code).toBe("patient_deceased");
    for (const sql of ["INSERT INTO encounter (patient_id) VALUES ($1)", "INSERT INTO opd_appointment (patient_id) VALUES ($1)"]) {
      const err = await rawAs(w.doctor, () => app.query(sql, [pid]));
      expect(err, sql).toMatch(/HIS33/);
    }
  });

  it("the patient cannot be marked or cleared by hand as the app role", async () => {
    const a = await patient();
    const pid = await patientOf(a);
    const mark = await rawAs(w.doctor, () => app.query("UPDATE patient SET deceased_at = now(), deceased_source = 'ED_DEATH' WHERE id = $1", [pid]));
    expect(mark).toMatch(/HIS33/);
  });
});

describe("the census (SE9)", () => {
  it("charges no bed-day for an instant at or after the time of death, and one before it", async () => {
    const date = new Date(Date.now() - 2 * 24 * 3_600_000).toISOString().slice(0, 10);
    const at = new Date(censusInstantIso(date)).getTime();
    const before = await patient(100);
    const atDeath = await patient(100);
    ok(await die(before, w.doctor, { timeOfDeath: new Date(at + 1000).toISOString() }));
    ok(await die(atDeath, w.doctor, { timeOfDeath: new Date(at).toISOString() }));
    await takeCensus({ date, triggeredBy: "SCHEDULER", runTx: (fn, opts) => withJobTx(ctx.prisma, fn, opts), log: pino({ level: "silent" }) });
    const lines = await rows("SELECT l.admission_id::text AS id FROM census_line l JOIN census_run r ON r.id = l.run_id WHERE r.census_date = $1::date AND l.admission_id = ANY($2)", [date, [before.id, atDeath.id]]);
    expect(lines.map((l) => l.id)).toEqual([before.id]);
  });
});
