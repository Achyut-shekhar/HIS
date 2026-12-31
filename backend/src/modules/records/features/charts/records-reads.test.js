// What the medical records officer can read of an ENDED stay besides the chart (slice 26, MR-A1 and MR-A2): the diet page, the OT case and booking, and the lab and radiology
// reads of the stay's visit. Reads only, and only for an ENDED stay (a stay still in the ward is a 404). Synthetic data; every test makes its own stay.
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, resetRateLimits } from "#test/helpers.js";
import { checkIn } from "#test/ot-case-fixtures.js";
import { OTAPI, confirmedBooking, otWorld } from "#test/ot-fixtures.js";
import { QUESTION, bookItem, newMachine, radWorld, stamp, toStage, today } from "#test/radiology-fixtures.js";
import { IP, key, ok, recordsWorld, rows, wardStay } from "#test/records-fixtures.js";
import { place } from "#test/ward-care-fixtures.js";

let ctx;
let r;
let ot;
let rw;
let officer;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  r = await recordsWorld(ctx);
  ot = await otWorld(ctx, { name: "records reads" });
  rw = await radWorld(ctx, r.w.o, { lab: false });
  officer = await loginAs(ctx, { roles: ["medical_records"] });
}, 300_000);
afterAll(() => ctx?.close());
beforeEach(() => resetRateLimits(ctx.prisma));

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
const encounterOf = async (admissionId) => (await rows("SELECT encounter_id::text AS id FROM admission WHERE id = $1", [admissionId]))[0].id;
async function endByLama(w, admission, witness) {
  const rec = ok(await w.doctor.browser.post(`${IP}/admissions/${admission.id}/lama`, lamaBody(witness), key()), 201).endRecord;
  ok(await w.nurseA.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version }), 200);
}

describe("MR-A1: the diet page of an ended stay", () => {
  it("opens for the records officer once the stay has ended, not while the patient is in the ward", async () => {
    const a = await wardStay(ctx, r.w);
    expect((await r.officer.browser.get(`${IP}/admissions/${a.id}/diet`)).status).toBe(404);
    await endByLama(r.w, a, r.witness);
    const res = await r.officer.browser.get(`${IP}/admissions/${a.id}/diet`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.admission.id).toBe(a.id);
    expect(res.body.youCan.order).toBe(false);
  });
});

describe("MR-A2: the OT case and booking of an ended stay", () => {
  it("open for the records officer after the stay has ended, and stay closed to them while it runs", async () => {
    const a = await wardStay(ctx, ot);
    const booking = await confirmedBooking(ot, a);
    const uhid = (await rows("SELECT p.uhid FROM admission a JOIN patient p ON p.id = a.patient_id WHERE a.id = $1", [a.id]))[0].uhid;
    const checkedIn = await checkIn(ot.otNurse, booking.id, uhid);
    expect(checkedIn.status).toBe(201);
    const caseId = checkedIn.body.case.id;
    expect((await officer.browser.get(`${OTAPI}/cases/${caseId}`)).status).toBe(404);
    expect((await officer.browser.get(`${OTAPI}/bookings/${booking.id}`)).status).toBe(404);

    let rec = ok(await ot.doctor.browser.post(`${IP}/admissions/${a.id}/death`, {
      timeOfDeath: new Date().toISOString(),
      resuscitationAttempted: true,
      resuscitationNote: "Cardiac arrest on the table; resuscitation for 30 minutes",
      cause: { immediate: { text: "Haemorrhagic shock", interval: "1 hour" }, antecedentB: { text: "Fracture of femur", interval: "2 days" }, antecedentC: null, otherConditions: null, mannerOfDeath: "NATURAL" },
      medicoLegal: false,
      medicoLegalNote: null,
    }, key()), 201).endRecord;
    rec = ok(await ot.nurseA.browser.post(`${IP}/end-records/${rec.id}/relatives-informed`, { noRelativeKnown: false, name: "Test Relative", relation: "SON", phone: null, informedAt: new Date().toISOString(), informedById: null, note: null }, key()), 201).endRecord;
    ok(await ot.nurseA.browser.post(`${IP}/end-records/${rec.id}/body-left`, { version: rec.version, leftAt: new Date().toISOString(), destination: "MORTUARY", handover: null }, key()), 201);

    const c = await officer.browser.get(`${OTAPI}/cases/${caseId}`);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.case.id).toBe(caseId);
    const b = await officer.browser.get(`${OTAPI}/bookings/${booking.id}`);
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    // Reads only: the officer still cannot write the case.
    expect((await officer.browser.post(`${OTAPI}/cases/${caseId}/checklist`, { phase: "SIGN_IN", answers: [] })).status).toBe(403);
  });
});

describe("MR-A2: the radiology reads of an ended stay", () => {
  it("open for the records officer after the stay has ended, and stay closed to them while it runs", async () => {
    const a = await wardStay(ctx, r.w);
    const placed = ok(await place(r.w.doctor.browser, a.id, { items: [{ serviceId: rw.services.xray.id, priority: "ROUTINE", note: QUESTION }] }), 201);
    const machine = await newMachine(rw, "XRAY");
    const booking = ok(await bookItem(rw, placed.items[0].id, machine.id, stamp(today(), "09:00")), 201).booking;
    await toStage(rw, booking, "finished");
    const encounterId = await encounterOf(a.id);
    expect((await r.officer.browser.get(`/api/v1/radiology/visits/${encounterId}/imaging`)).status).toBe(404);
    await endByLama(r.w, a, r.witness);
    const res = await r.officer.browser.get(`/api/v1/radiology/visits/${encounterId}/imaging`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.visitId).toBe(encounterId);
    const lab = await r.officer.browser.get(`/api/v1/lab/visits/${encounterId}/results`);
    expect(lab.status, JSON.stringify(lab.body)).toBe(200);
  });
});
