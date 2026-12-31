// Regressions for the slice 26 (medical records) review findings, each from a probe that failed before its fix. Synthetic data; every test makes its own stay.
//   MR-I1  a release request does not outlive a reversed merge (approve and record are refused)
//   MR-I2  the closed-record lock reaches the OT case (checklist, operation note)
//   MR-I3 / MR-P1  the closed-record lock reaches the handover addenda
//   MR-I4  a radiology study performed but never reported is an open order and offers no report for release
//   MR-I5  closing refuses a code made inactive after the coding was saved
//   MR-I6  the database checks the retention a record is closed with
//   MR-I7  the Ready to close tab lists only records the close accepts
//   MR-I8  the records tests take today from hospitalDate()
//   MR-P2  the release patient search is logged (record_lookup) and bounded by the patient lookup limit
//   MR-P3  opening a release or reopening request at Approvals writes an ACCESS row
//   MR-P4  an in-person release accepts the request's ID in another letter case
//   MR-P5  the database refuses another officer's decision of a release that is medico-legal now
//   MR-V1  the database derives the MINOR class with the app age rule (29 February births)
//   MR-V2  a release waits for a merge reversal in progress
//   MR-P6  withdrawing a release request at Approvals with a short note cancels it
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ageOn, hospitalDate } from "@his/shared/dates";
import { nextShift, previousShift, shiftBounds, shiftKeyOf } from "@his/shared/shifts";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { checkIn, completePhase, noteBody } from "#test/ot-case-fixtures.js";
import { OTAPI, confirmedBooking, otWorld } from "#test/ot-fixtures.js";
import { createPatient } from "#test/opd-fixtures.js";
import { QUESTION, bookItem, newMachine, radWorld, stamp, toStage, today as radToday } from "#test/radiology-fixtures.js";
import { APPROVALS, IP, RECORDS, closeStay, decide, endedDeath, endedLama, ensureIcd10, key, ok, recordsWorld, rows, staffOf, uidOf, wardStay } from "#test/records-fixtures.js";
import { place } from "#test/ward-care-fixtures.js";

const P = "/api/v1/patients";
let ctx;
let r;
let ot;
let rw;
let officerOt;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  r = await recordsWorld(ctx);
  ot = await otWorld(ctx, { name: "records lock" });
  officerOt = await loginAs(ctx, { roles: ["medical_records"] });
  rw = await radWorld(ctx, r.w.o, { lab: false });
  await ensureIcd10("J18.9", "Pneumonia, unspecified");
  await ensureIcd10("L03.1", "Cellulitis of other parts of limb");
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx?.close();
});
beforeEach(async () => {
  ctx.clock.set(new Date());
  await resetRateLimits(ctx.prisma);
});

const at = (iso, minutes = 0) => ctx.clock.set(new Date(Date.parse(iso) + minutes * 60_000));
const todayHospital = () => hospitalDate(new Date());
const lamaBody = (witness) => ({
  counsellingDone: true,
  counselledById: null,
  risksExplained: "Explained that leaving now risks worsening of the infection and need for ventilation.",
  reasonCategory: "FINANCIAL",
  reasonText: "Family cannot stay",
  formSignedBy: "RELATIVE",
  patientUnableToSign: false,
  signerName: "Test Relative",
  signerRelation: "SON",
  witnessStaffId: witness,
  formSignedAt: new Date().toISOString(),
  paperFormNo: null,
});
const endedOnOf = async (admissionId) => (await rows("SELECT ((ended_at AT TIME ZONE 'Asia/Kolkata')::date)::text AS d FROM admission_end WHERE admission_id = $1", [admissionId]))[0].d;

/** Receives the file, ticks the paper, accepts every open item and saves the coding; returns the chart (not closed). */
async function codeStay(officer, admissionId, coding) {
  const R = (p) => `${RECORDS}/charts/${admissionId}${p}`;
  let c = ok(await officer.browser.post(R("/receive"), { receivedOn: await endedOnOf(admissionId), version: 0 }, {})).chart;
  c = ok(await officer.browser.put(R("/manual-items"), { paperPagesFiled: true, version: c.chart.version })).chart;
  for (const itemId of c.completeness.items.filter((i) => i.status === "missing").map((i) => i.id)) {
    c = ok(await officer.browser.post(R("/exceptions"), { itemId, reason: "Accepted as missing for this regression of the record", version: c.chart.version }, key()), 201).chart;
  }
  return ok(await officer.browser.put(R("/coding"), { secondary: [], externalCause: null, underlyingCause: null, procedures: [], ...coding, version: c.chart.version })).chart;
}
const closeOf = (officer, admissionId, version) => officer.browser.post(`${RECORDS}/charts/${admissionId}/close`, { version }, {});

const deathBody = () => ({
  timeOfDeath: new Date().toISOString(),
  resuscitationAttempted: true,
  resuscitationNote: "Cardiac arrest on the table; resuscitation for 30 minutes",
  cause: { immediate: { text: "Haemorrhagic shock", interval: "1 hour" }, antecedentB: { text: "Fracture of femur", interval: "2 days" }, antecedentC: null, otherConditions: null, mannerOfDeath: "NATURAL" },
  medicoLegal: false,
  medicoLegalNote: null,
});

const releaseBody = (admission, over = {}) => ({
  patientId: admission.patient.id,
  items: [{ admissionId: admission.id, documents: ["DISCHARGE_SUMMARY"] }],
  purpose: "Claim settlement",
  requesterKind: "INSURER",
  requesterName: "Test Insurance TPA",
  relation: null,
  idProof: null,
  legalBasis: "PATIENT_CONSENT",
  evidence: { reference: "CONSENT-12", date: todayHospital(), authority: null, officer: null },
  ...over,
});
const adultOwner = (patientId) => ownerExec("UPDATE patient SET birth_date = DATE '1980-02-03', birth_date_estimated = false WHERE id = $1", [patientId]);

// ---- MR-I1
const versionOf = async (id) => (await rows("SELECT version FROM patient WHERE id = $1", [id]))[0].version;
async function merge(survivorId, mergedId) {
  const body = async (ack) => ({ survivorId, mergedId, survivorVersion: await versionOf(survivorId), mergedVersion: await versionOf(mergedId), reason: "Same person, registered twice", acknowledgedWarnings: ack });
  let res = await r.officer.browser.post(`${P}/merges`, await body([]), key());
  if (res.status === 422 && Array.isArray(res.body.warnings)) res = await r.officer.browser.post(`${P}/merges`, await body(res.body.warnings), key());
  ok(await decide(r.officer2, ok(res, 201).requestId));
  return (await rows("SELECT id::text AS id FROM patient_merge WHERE merged_id = $1 AND reversed_at IS NULL", [mergedId]))[0].id;
}

describe("MR-I1: a release across a reversed merge", () => {
  it("does not release a stay that stopped being the requester's record when the merge was reversed", async () => {
    const { admission } = await endedLama(ctx, r);
    const m = (await rows("SELECT id::text AS id, full_name, sex::text AS sex FROM patient WHERE id = (SELECT patient_id FROM admission WHERE id = $1)", [admission.id]))[0];
    await ownerExec("UPDATE patient SET birth_date = DATE '1980-02-03', birth_date_estimated = false WHERE id = $1", [m.id]);
    const s = await createPatient(ctx.prisma, { fullName: m.full_name, sex: m.sex, birthDate: new Date("1980-02-03T00:00:00Z") });
    const mergeId = await merge(s.id, m.id);
    const release = ok(
      await r.officer.browser.post(
        `${RECORDS}/releases`,
        { ...releaseBody({ ...admission, patient: { id: s.id } }), items: [{ admissionId: admission.id, documents: ["FULL_FILE"] }], purpose: "Second opinion at another hospital", requesterKind: "PATIENT", requesterName: "The Patient", idProof: { type: "AADHAAR", last4: "4321" }, legalBasis: "PATIENT_REQUEST", evidence: { reference: null, date: null, authority: null, officer: null } },
        key(),
      ),
      201,
    ).release;
    expect(release.items.map((i) => i.admissionId)).toEqual([admission.id]);

    const rev = ok(await r.officer.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "They are two different people" }, key()), 201);
    ok(await decide(r.officer2, rev.requestId));
    expect((await rows("SELECT $1::uuid = ANY(patient_family_ids($2::uuid)) AS inside", [m.id, s.id]))[0].inside).toBe(false);

    // MR-A4: the approval's detail carries the stale word the Review screen maps.
    expect(ok(await r.officer2.browser.get(`${APPROVALS}/${release.approvalRequestId}`)).request.detail.stale).toBe("patient_changed");
    const approved = await decide(r.officer2, release.approvalRequestId);
    expect(approved.status).toBe(409);
    expect(approved.body.code).toBe("release_state_changed");
    const fresh = (await rows("SELECT version, status FROM record_release WHERE id = $1", [release.id]))[0];
    expect(fresh.status).toBe("REQUESTED");
    // The database refuses it too, as the app role: the request is decided by a second officer but a stay is no longer of the family.
    const staff = await staffOf(r.officer2);
    let code = null;
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [uidOf(r.officer2)]);
      await app.query("UPDATE approval_request SET status = 'APPROVED' WHERE id = $1 AND status = 'PENDING'", [release.approvalRequestId]);
      await app.query("UPDATE record_release SET status = 'APPROVED', decided_by_staff_id = $2::uuid, version = version + 1 WHERE id = $1", [release.id, staff]);
    } catch (e) {
      code = e.code;
    } finally {
      await app.query("ROLLBACK");
    }
    expect(code).toBe("HIS34");
  });
});

// ---- MR-I2
describe("MR-I2: the lock on a closed record and an operation left in progress", () => {
  it("refuses the OT team's writes on the stay's case once the record is closed", async () => {
    const a = await wardStay(ctx, ot);
    const booking = await confirmedBooking(ot, a);
    const uhid = (await rows("SELECT p.uhid FROM admission a JOIN patient p ON p.id = a.patient_id WHERE a.id = $1", [a.id]))[0].uhid;
    const checkedIn = await checkIn(ot.otNurse, booking.id, uhid);
    expect(checkedIn.status).toBe(201);
    const caseId = checkedIn.body.case.id;

    let rec = ok(await ot.doctor.browser.post(`${IP}/admissions/${a.id}/death`, deathBody(), key()), 201).endRecord;
    rec = ok(await ot.nurseA.browser.post(`${IP}/end-records/${rec.id}/relatives-informed`, { noRelativeKnown: false, name: "Test Relative", relation: "SON", phone: null, informedAt: new Date().toISOString(), informedById: null, note: null }, key()), 201).endRecord;
    ok(await ot.nurseA.browser.post(`${IP}/end-records/${rec.id}/body-left`, { version: rec.version, leftAt: new Date().toISOString(), destination: "MORTUARY", handover: null }, key()), 201);
    expect((await rows("SELECT status::text AS s FROM ot_case WHERE id = $1", [caseId]))[0].s).toBe("IN_PROGRESS");

    const chart = await codeStay(officerOt, a.id, { principal: "J18.9", underlyingCause: "J18.9" });
    const closed = ok(await closeOf(officerOt, a.id, chart.chart.version)).chart;
    expect(closed.chart.status).toBe("CLOSED");

    const phase = await completePhase(ot.otNurse, caseId, "SIGN_IN");
    expect([phase.status, phase.body.code]).toEqual([409, "record_closed"]);
    const c = (await ot.otNurse.browser.get(`${OTAPI}/cases/${caseId}`)).body.case;
    const note = await ot.doctor.browser.put(`${OTAPI}/cases/${caseId}/operation-note`, noteBody(c, ot));
    expect([note.status, note.body.code]).toEqual([409, "record_closed"]);
  });
});

// ---- MR-I3 and MR-P1
describe("MR-I3 and MR-P1: the lock on a closed record and the stay's handover notes", () => {
  it("refuses a handover addendum on the stay once its record is closed", async () => {
    const a = await wardStay(ctx, r.w, 12);
    const rec = ok(await r.w.doctor.browser.post(`${IP}/admissions/${a.id}/lama`, lamaBody(r.witness), key()), 201).endRecord;
    const prev = previousShift(shiftBounds(shiftKeyOf(new Date())));
    const U = `${IP}/wards/${r.w.wardA.id}/handover`;
    // The previous shift's handover (already past its end): a note for the patient, handed over.
    const saved = ok(await r.w.nurseA.browser.put(`${U}/notes/${a.id}`, { shiftDate: prev.date, shift: prev.shift, version: 0, situation: "Leaving against advice, relatives counselled", background: null, assessment: null, recommendation: null }));
    const noteId = saved.note.id;
    ok(await r.w.nurseA.browser.post(`${U}/submit`, { shiftDate: prev.date, shift: prev.shift, version: saved.handover.version }, key()));

    ok(await r.w.nurseA.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version }), 200);
    const closed = await closeStay(r, a);
    expect(closed.chart.status).toBe("CLOSED");

    const late = await r.w.nurseA.browser.post(`${IP}/handover-notes/${noteId}/addenda`, { text: "Patient's relatives called back: patient doing well at home" }, key());
    expect([late.status, late.body.code]).toEqual([409, "record_closed"]);
    expect((await rows("SELECT count(*)::int AS n FROM ip_handover_addendum WHERE note_id = $1", [noteId]))[0].n).toBe(0);
  });

  it("also in the next shift, inside the 48 hours (the app clock moves forward)", async () => {
    const a = await wardStay(ctx, r.w);
    const rec = ok(await r.w.doctor.browser.post(`${IP}/admissions/${a.id}/lama`, lamaBody(r.witness), key()), 201).endRecord;
    const b = shiftBounds(nextShift(shiftKeyOf(new Date())));
    const U = `${IP}/wards/${r.w.wardA.id}/handover`;
    at(b.start, 30);
    const saved = ok(await r.w.nurseA.browser.put(`${U}/notes/${a.id}`, { shiftDate: b.date, shift: b.shift, version: 0, situation: "Leaving against advice, relatives counselled", background: null, assessment: null, recommendation: null }));
    at(b.end, -60);
    const handedOver = ok(await r.w.nurseA.browser.post(`${U}/submit`, { shiftDate: b.date, shift: b.shift, version: saved.handover.version }, key())).handover;
    const noteId = handedOver.notes.find((n) => n.admissionId === a.id).id;
    ok(await r.w.nurseA.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version }), 200);
    const chart = await codeStay(r.officer, a.id, { principal: "J18.9" });
    // the file is received on the hospital day the stay ended: the real day (the stay ended now)
    ok(await closeOf(r.officer, a.id, chart.chart.version));
    at(b.end, 5);
    const late = await r.w.nurseA.browser.post(`${IP}/handover-notes/${noteId}/addenda`, { text: "Patient's relatives called back: patient doing well at home" }, key());
    expect([late.status, late.body.code]).toEqual([409, "record_closed"]);
  });
});

// ---- MR-I4
describe("MR-I4: a radiology study performed but never reported", () => {
  it("is an open order on the record, and no radiology report is offered for release", async () => {
    const a = await wardStay(ctx, r.w);
    const placed = ok(await place(r.w.doctor.browser, a.id, { items: [{ serviceId: rw.services.xray.id, priority: "ROUTINE", note: QUESTION }] }), 201);
    const machine = await newMachine(rw, "XRAY");
    const booking = ok(await bookItem(rw, placed.items[0].id, machine.id, stamp(radToday(), "09:00")), 201).booking;
    await toStage(rw, booking, "finished");
    expect((await rows("SELECT count(*)::int AS n FROM rad_report_version WHERE booking_id = $1", [booking.id]))[0].n).toBe(0);

    const rec = ok(await r.w.doctor.browser.post(`${IP}/admissions/${a.id}/lama`, lamaBody(r.witness), key()), 201).endRecord;
    ok(await r.w.nurseA.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version }), 200);
    await ownerExec("UPDATE patient SET birth_date = DATE '1980-02-03', birth_date_estimated = false WHERE id = (SELECT patient_id FROM admission WHERE id = $1)", [a.id]);

    const chart = ok(await r.officer.browser.get(`${RECORDS}/charts/${a.id}`)).chart;
    expect(chart.completeness.items.find((i) => i.id === "ORDERS_RESOLVED").status).toBe("missing");
    const uhid = (await rows("SELECT p.uhid FROM admission a JOIN patient p ON p.id = a.patient_id WHERE a.id = $1", [a.id]))[0].uhid;
    const found = ok(await r.officer.browser.post(`${RECORDS}/releases/patients/search`, { text: uhid }));
    const stay = found.rows.flatMap((p) => p.stays).find((s) => s.admissionId === a.id);
    expect(stay.documents).not.toContain("RADIOLOGY_REPORTS");
  });
});

// ---- MR-I5
describe("MR-I5: closing with a code that is no longer active", () => {
  it("is refused: the principal diagnosis must be an active code of the ICD-10 master when the record closes", async () => {
    await ownerExec("UPDATE icd10_code SET active = true WHERE code = 'L03.1'");
    const { admission } = await endedLama(ctx, r);
    const c = await codeStay(r.officer, admission.id, { principal: "L03.1" });
    expect(c.coding.principal.code).toBe("L03.1");
    await ownerExec("UPDATE icd10_code SET active = false WHERE code = 'L03.1'");
    try {
      const close = await closeOf(r.officer, admission.id, c.chart.version);
      expect([close.status, close.body.code]).toEqual([409, "coding_invalid"]);
      expect((await rows("SELECT status FROM mrd_chart WHERE admission_id = $1", [admission.id]))[0].status).not.toBe("CLOSED");
    } finally {
      await ownerExec("UPDATE icd10_code SET active = true WHERE code = 'L03.1'");
    }
  });
});

// ---- MR-I6
describe("MR-I6: retention at closing, in SQL as the app role", () => {
  it("refuses closing a medico-legal stay with a class and date other than the rule for it", async () => {
    const d = await endedDeath(ctx, r, { certificate: true, over: { medicoLegal: true, medicoLegalNote: "Death after a fall at home; police informed" } });
    const c = await codeStay(r.officer, d.admission.id, { principal: "J18.9", underlyingCause: "J18.9" });
    expect(c.medicoLegal).toBe(true);
    const general = (await rows("SELECT id::text AS id FROM mrd_retention_rule WHERE class = 'GENERAL' ORDER BY effective_from DESC LIMIT 1"))[0].id;
    const staff = await staffOf(r.officer);
    let code = null;
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [uidOf(r.officer)]);
      await app.query(
        `UPDATE mrd_chart SET status = 'CLOSED', closure_no = 1, closed_at = now(), closed_by_staff_id = $2, retention_class = 'GENERAL', retain_until = DATE '2001-01-01',
                retention_rule_id = $3, version = version + 1 WHERE id = $1`,
        [c.chart.id, staff, general],
      );
      await app.query("COMMIT");
    } catch (e) {
      code = e.code;
      await app.query("ROLLBACK");
    }
    expect(code).toBe("HIS34");
    expect((await rows("SELECT status FROM mrd_chart WHERE id = $1", [c.chart.id]))[0].status).not.toBe("CLOSED");
    // The service still closes it, with the class and date the rules give.
    const closed = ok(await closeOf(r.officer, d.admission.id, c.chart.version)).chart;
    expect(closed.chart.status).toBe("CLOSED");
    expect((await rows("SELECT retention_class FROM mrd_chart WHERE id = $1", [c.chart.id]))[0].retention_class).toBe("MLC");
  });
});

// ---- MR-I7
async function tabRows(tab) {
  const out = [];
  let cursor;
  do {
    const q = new URLSearchParams({ tab, ...(cursor ? { cursor } : {}) });
    const page = ok(await r.officer.browser.get(`${RECORDS}/charts?${q}`));
    out.push(...page.rows);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}
describe("MR-I7: the Ready to close tab", () => {
  it("does not list a death whose underlying cause is not coded (the close refuses it)", async () => {
    const d = await endedDeath(ctx, r, { certificate: true });
    const c = await codeStay(r.officer, d.admission.id, { principal: "J18.9" });
    expect(c.youCan.close).toBe(false);
    expect(c.blockers.map((b) => b.code)).toContain("UNDERLYING_MISSING");
    expect((await closeOf(r.officer, d.admission.id, c.chart.version)).status).toBe(409);
    expect((await tabRows("READY")).map((x) => x.admissionId)).not.toContain(d.admission.id);
  });
});

// ---- MR-I8
describe("MR-I8: the records tests use the hospital date, not the UTC date", () => {
  it("the UTC date differs from the hospital date just after midnight IST", () => {
    const justAfterMidnight = new Date("2026-12-22T00:30:00+05:30");
    expect(justAfterMidnight.toISOString().slice(0, 10)).toBe("2026-12-21");
    expect(hospitalDate(justAfterMidnight)).toBe("2026-12-22");
  });
  it.each(["../test/records-fixtures.js", "../src/modules/records/features/charts/charts.test.js", "../src/modules/records/features/charts/closed-lock.test.js", "../src/modules/records/features/releases/releases.test.js"])(
    "%s takes today from hospitalDate()",
    (file) => {
      const lines = readFileSync(new URL(file, import.meta.url), "utf8").split("\n");
      expect(lines.flatMap((line, i) => (/toISOString\(\)\.slice\(0,\s*10\)/.test(line) ? [`line ${i + 1}`] : []))).toEqual([]);
    },
  );
});

// ---- MR-P2
const searchRelease = (who, text) => who.browser.post(`${RECORDS}/releases/patients/search`, { text });
describe("MR-P2: the release patient search is a patient lookup", () => {
  it("logs who looked up whom (record_lookup with the ids shown)", async () => {
    const { admission } = await endedLama(ctx, r);
    const uhid = (await rows("SELECT uhid FROM patient WHERE id = $1", [admission.patient.id]))[0].uhid;
    const found = ok(await searchRelease(r.officer, uhid));
    expect(found.rows.map((x) => x.patient.id)).toContain(admission.patient.id);
    const logged = await rows("SELECT detail FROM security_event WHERE kind = 'record_lookup' AND user_id = $1", [uidOf(r.officer)]);
    expect(logged.some((x) => Array.isArray(x.detail?.ids) && x.detail.ids.includes(admission.patient.id))).toBe(true);
  });

  it("is bounded by the per-user patient lookup limit (120 points per 15 minutes)", async () => {
    const { admission } = await endedLama(ctx, r);
    const uhid = (await rows("SELECT uhid FROM patient WHERE id = $1", [admission.patient.id]))[0].uhid;
    const statuses = [];
    for (let i = 0; i < 125; i += 1) statuses.push((await searchRelease(r.officer2, uhid)).status);
    expect(statuses).toContain(429);
  }, 180_000);
});

// ---- MR-P3
const accessBy = async (login, { releaseId = null, admissionId, patientId }) =>
  (
    await rows(
      `SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND user_id = $1::uuid
          AND ((table_name = 'record_release' AND row_id = $2) OR (table_name = 'admission' AND row_id = $3) OR (table_name = 'patient' AND row_id = $4)
               OR (table_name = 'mrd_chart' AND row_id IN (SELECT id::text FROM mrd_chart WHERE admission_id = $3::uuid)))`,
      [uidOf(login), releaseId ?? "00000000-0000-0000-0000-000000000000", admissionId, patientId],
    )
  )[0].n;
describe("MR-P3: opening a records approval is opening the record", () => {
  it("the second officer reading a release request at Approvals writes an ACCESS row", async () => {
    const { admission } = await endedLama(ctx, r);
    await adultOwner(admission.patient.id);
    const release = ok(await r.officer.browser.post(`${RECORDS}/releases`, releaseBody(admission), key()), 201).release;
    const ids = { releaseId: release.id, admissionId: admission.id, patientId: admission.patient.id };
    expect(await accessBy(r.officer2, ids)).toBe(0);
    const detail = ok(await r.officer2.browser.get(`${APPROVALS}/${release.approvalRequestId}`)).request.detail;
    expect(detail.release.patient.id).toBe(admission.patient.id);
    expect(await accessBy(r.officer2, ids)).toBeGreaterThan(0);
  });

  it("the medical superintendent reading a reopening at Approvals writes an ACCESS row", async () => {
    const { admission } = await endedLama(ctx, r);
    const closed = await closeStay(r, admission);
    const out = ok(await r.officer.browser.post(`${RECORDS}/charts/${admission.id}/reopen`, { reason: "The death summary was found filed in the wrong record", version: closed.chart.version }, key()), 201);
    const ids = { admissionId: admission.id, patientId: admission.patient.id };
    const before = await accessBy(r.ms, ids);
    const detail = ok(await r.ms.browser.get(`${APPROVALS}/${out.approvalRequest.id}`)).request.detail;
    expect(detail.patient.id).toBe(admission.patient.id);
    expect(await accessBy(r.ms, ids)).toBeGreaterThan(before);
  });
});

// ---- MR-P4
describe("MR-P4: recording a release in person", () => {
  it("accepts the request's ID shown again in another letter case", async () => {
    const { admission } = await endedLama(ctx, r);
    await adultOwner(admission.patient.id);
    const body = releaseBody(admission, { purpose: "Second opinion at another hospital", requesterKind: "PATIENT", requesterName: "The Patient", idProof: { type: "PAN", last4: "234f" }, legalBasis: "PATIENT_REQUEST", evidence: { reference: null, date: null, authority: null, officer: null } });
    const release = ok(await r.officer.browser.post(`${RECORDS}/releases`, body, key()), 201).release;
    ok(await decide(r.officer2, release.approvalRequestId));
    const approved = ok(await r.officer.browser.get(`${RECORDS}/releases/${release.id}`)).release;
    const res = await r.officer.browser.post(`${RECORDS}/releases/${release.id}/release`, { mode: "IN_PERSON", copies: 4, receivedBy: "The Patient", receivedIdProof: { type: "PAN", last4: "234F" }, version: approved.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.release.status).toBe("RELEASED");
  });
});

// ---- MR-P5
async function flagMedicoLegal(endRecordId) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await c.query("ALTER TABLE ip_death_detail DISABLE TRIGGER ip_death_detail_guard");
    await c.query("UPDATE ip_death_detail SET medico_legal = true, medico_legal_note = 'Police informed later by the family' WHERE end_record_id = $1::uuid", [endRecordId]);
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await c.query("ALTER TABLE ip_death_detail ENABLE TRIGGER ip_death_detail_guard");
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}
describe("MR-P5: the medical superintendent's decision of a medico-legal release, in the database", () => {
  it("refuses another officer's approval in SQL when a stay of the request is medico-legal now", async () => {
    const { admission, endRecord } = await endedDeath(ctx, r, { certificate: true });
    const body = releaseBody(admission, {
      items: [{ admissionId: admission.id, documents: ["DEATH_CERTIFICATE_COPY"] }],
      purpose: "Succession certificate",
      requesterKind: "RELATIVE",
      requesterName: "Test Heir",
      relation: "SON",
      idProof: { type: "AADHAAR", last4: "4321" },
      legalBasis: "LEGAL_HEIR",
      evidence: { reference: "HEIR-CERT-9", date: null, authority: null, officer: null },
    });
    const release = ok(await r.officer.browser.post(`${RECORDS}/releases`, body, key()), 201).release;
    expect(release.needsMs).toBe(false);
    await flagMedicoLegal(endRecord.id);
    expect((await decide(r.officer2, release.approvalRequestId)).body.code).toBe("release_needs_ms");
    const staff = await staffOf(r.officer2);
    let code = null;
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [uidOf(r.officer2)]);
      try {
        await app.query("UPDATE approval_request SET status = 'APPROVED' WHERE id = $1 AND status = 'PENDING'", [release.approvalRequestId]);
        await app.query("UPDATE record_release SET status = 'APPROVED', decided_by_staff_id = $2::uuid, version = version + 1 WHERE id = $1", [release.id, staff]);
      } catch (e) {
        code = e.code;
      }
    } finally {
      await app.query("ROLLBACK");
    }
    expect(code).toBe("HIS34");
  });
});

// ---- MR-P6
describe("MR-P6: withdrawing a release request at Approvals", () => {
  it("cancels the request with a short note the approvals contract accepts", async () => {
    const { admission } = await endedLama(ctx, r);
    await adultOwner(admission.patient.id);
    const release = ok(await r.officer.browser.post(`${RECORDS}/releases`, releaseBody(admission), key()), 201).release;
    const res = await r.officer.browser.post(`${APPROVALS}/${release.approvalRequestId}/withdraw`, { note: "Dup" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ok(await r.officer.browser.get(`${RECORDS}/releases/${release.id}`)).release.status).toBe("CANCELLED");
  });
});

// ---- MR-V1
describe("MR-V1: closing the stay of a patient admitted on the 18th birthday of a 29 February birth", () => {
  it("closes with the class the app age rule gives", async () => {
    const today = hospitalDate(new Date());
    let y = Number(today.slice(0, 4));
    while (!(y % 4 === 2 && `${y}-02-28` < today)) y -= 1;
    const admittedOn = `${y}-02-28`;
    const birth = `${y - 18}-02-29`;
    expect(ageOn(birth, admittedOn).years).toBe(18);
    const hoursBack = (Date.now() - Date.parse(`${admittedOn}T12:00:00+05:30`)) / 3_600_000;
    const a = await wardStay(ctx, r.w, hoursBack);
    await ownerExec("UPDATE patient SET birth_date = $2::date, birth_date_estimated = false WHERE id = (SELECT patient_id FROM admission WHERE id = $1)", [a.id, birth]);
    const rec = ok(await r.w.doctor.browser.post(`${IP}/admissions/${a.id}/lama`, lamaBody(r.witness), key()), 201).endRecord;
    ok(await r.w.nurseA.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version }), 200);
    expect((await rows("SELECT hospital_date(started_at)::text AS d FROM admission WHERE id = $1", [a.id]))[0].d).toBe(admittedOn);
    const R = (p) => `${RECORDS}/charts/${a.id}${p}`;
    const endedOn = (await rows("SELECT ((ended_at AT TIME ZONE 'Asia/Kolkata')::date)::text AS d FROM admission_end WHERE admission_id = $1", [a.id]))[0].d;
    let c = ok(await r.officer.browser.post(R("/receive"), { receivedOn: endedOn, version: 0 }, {})).chart;
    c = ok(await r.officer.browser.put(R("/manual-items"), { paperPagesFiled: true, version: c.chart.version })).chart;
    for (const itemId of c.completeness.items.filter((i) => i.status === "missing").map((i) => i.id)) {
      c = ok(await r.officer.browser.post(R("/exceptions"), { itemId, reason: "Accepted as missing for this check of the record", version: c.chart.version }, key()), 201).chart;
    }
    c = ok(await r.officer.browser.put(R("/coding"), { secondary: [], externalCause: null, underlyingCause: null, procedures: [], principal: "J18.9", version: c.chart.version })).chart;
    expect(c.blockers).toEqual([]);
    const close = await r.officer.browser.post(R("/close"), { version: c.chart.version }, {});
    expect([close.status, close.body.code ?? null], JSON.stringify(close.body)).toEqual([200, null]);
    expect((await rows("SELECT retention_class FROM mrd_chart WHERE admission_id = $1", [a.id]))[0].retention_class).toBe("GENERAL");
  }, 120_000);
});

// ---- MR-V2
const sleepMs = (ms) => new Promise((done) => setTimeout(done, ms));
async function waitForLockWaiter(holderPid, timeoutMs = 2500) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const n = (await rows("SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND $1::int = ANY(pg_blocking_pids(pid))", [holderPid]))[0].n;
    if (n > 0) return true;
    await sleepMs(25);
  }
  return false;
}

describe("MR-V2: recording a release while the merge it relies on is being reversed", () => {
  it("never leaves a RELEASED request whose stay is another person's record", async () => {
    const { admission } = await endedLama(ctx, r);
    const m = (await rows("SELECT id::text AS id, full_name, sex::text AS sex FROM patient WHERE id = (SELECT patient_id FROM admission WHERE id = $1)", [admission.id]))[0];
    await adultOwner(m.id);
    await ownerExec("INSERT INTO patient_identifier (patient_id, kind, value) VALUES ($1::uuid, 'LEGACY_MRN', $2)", [m.id, `MRV${randomUUID().slice(0, 8).toUpperCase()}`]);
    const s = await createPatient(ctx.prisma, { fullName: m.full_name, sex: m.sex, birthDate: new Date("1980-02-03T00:00:00Z") });
    const mergeId = await merge(s.id, m.id);
    const release = ok(await r.officer.browser.post(`${RECORDS}/releases`, {
      patientId: s.id, items: [{ admissionId: admission.id, documents: ["FULL_FILE"] }], purpose: "Claim settlement", requesterKind: "INSURER",
      requesterName: "Test Insurance TPA", relation: null, idProof: null, legalBasis: "PATIENT_CONSENT",
      evidence: { reference: "CONSENT-12", date: todayHospital(), authority: null, officer: null },
    }, key()), 201).release;
    ok(await decide(r.officer2, release.approvalRequestId));
    const approved = ok(await r.officer.browser.get(`${RECORDS}/releases/${release.id}`)).release;
    expect(approved.status).toBe("APPROVED");
    const rev = ok(await r.officer.browser.post(`${P}/merges/${mergeId}/reversal`, { reason: "They are two different people" }, key()), 201);
    const holder = await ownerClient();
    let releasing;
    let reversal;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM patient_identifier WHERE patient_id = $1::uuid FOR UPDATE", [s.id]);
      const holderPid = (await holder.query("SELECT pg_backend_pid() AS p")).rows[0].p;
      reversal = decide(r.officer2, rev.requestId);
      if (!(await waitForLockWaiter(holderPid))) {
        const early = await reversal;
        throw new Error(`the reversal did not wait: ${early.status} ${JSON.stringify(early.body)}`);
      }
      releasing = r.officer.browser.post(`${RECORDS}/releases/${release.id}/release`, { mode: "POST", copies: 3, receivedBy: "Test Insurance TPA", receivedIdProof: null, version: approved.version });
      await sleepMs(500);
    } finally {
      await holder.query("ROLLBACK").catch(() => {});
      await holder.end();
    }
    const [released, reversed] = await Promise.all([releasing, reversal]);
    expect(reversed.status, JSON.stringify(reversed.body)).toBe(200);
    const inFamily = (await rows("SELECT $1::uuid = ANY(patient_family_ids($2::uuid)) AS inside", [m.id, s.id]))[0].inside;
    const status = (await rows("SELECT status FROM record_release WHERE id = $1", [release.id]))[0].status;
    expect(inFamily).toBe(false);
    expect({ status, releaseAnswer: released.status }).not.toEqual({ status: "RELEASED", releaseAnswer: 200 });
  }, 120_000);
});
