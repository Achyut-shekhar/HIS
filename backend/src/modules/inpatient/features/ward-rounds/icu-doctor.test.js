// The ICU doctor (slice 23, I1): a doctor granted per ICU-kind unit is a doctor of the admissions whose CURRENT bed is in that unit (chart,
// round notes, lab orders, medicine orders, critical values) and of nothing else. The database's ipd_doctor_may carries the unit branch
// (tried in raw SQL as his_app); the department doctor and the ward nurse behave as before. Own units, beds and admissions: no other file's.
import pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BED_CLASS_SEED, ensureBeds, seedInpatientReference } from "#modules/inpatient/index.js";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { approvedTariffs, createService, createUnit, createTestContext, loginAs, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { L, box, releaseTest, save, toReceived, verifyTest } from "#test/lab-fixtures.js";
import { IP } from "#test/inpatient-fixtures.js";
import { careWorld, items, key, place, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let icuA; // an ICU-kind unit with its nurse and doctor
let icuB; // another ICU-kind unit
let wardC; // a ward (to step down to) with its nurse
let doc; // the ICU doctor of icuA (nothing else)
let doc2; // a second login: the department doctor who ALSO holds icu_doctor on icuA
let drug;
let app;

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const staffOf = async (login) => (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [login.user.id]))[0].id;
const grantIcu = (login, unitId) =>
  ownerExec("INSERT INTO user_role (user_id, role_id, unit_id) SELECT $1::uuid, id, $2::uuid FROM role WHERE code = 'icu_doctor'", [login.user.id, unitId]);

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  await seedPharmacy(ctx.prisma);
  drug = Object.fromEntries((await rows("SELECT code, id::text AS id FROM drug_item")).map((r) => [r.code, r.id]));
  // The ICU bed class, its accommodation service and price.
  if ((await rows("SELECT 1 FROM billable_service WHERE code = 'BED-ICU'")).length === 0) {
    const svc = await createService(ctx.prisma, { code: "BED-ICU", category: "ACCOMMODATION", name: "Room ICU" });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: svc.code, amountPaise: 1_200_000 }]);
  }
  await seedInpatientReference(ctx.prisma, { seed: { ICU: BED_CLASS_SEED.ICU } });
  icuA = { unit: await createUnit(ctx.prisma, { kind: "ICU" }) };
  icuB = { unit: await createUnit(ctx.prisma, { kind: "ICU" }) };
  wardC = { unit: await createUnit(ctx.prisma, { kind: "WARD" }) };
  const tag = randomUUID().slice(0, 5).toUpperCase();
  await ensureBeds(ctx.prisma, [
    { unitId: icuA.unit.id, bedClass: "ICU", codes: Array.from({ length: 12 }, (_, i) => `${tag}-IA${i + 1}`) },
    { unitId: icuB.unit.id, bedClass: "ICU", codes: Array.from({ length: 4 }, (_, i) => `${tag}-IB${i + 1}`) },
    { unitId: wardC.unit.id, bedClass: "GENERAL", codes: Array.from({ length: 6 }, (_, i) => `${tag}-WC${i + 1}`) },
  ]);
  const bedsOf = async (unitId) => (await rows("SELECT id::text AS id FROM bed WHERE unit_id = $1 ORDER BY code", [unitId])).map((r) => r.id);
  icuA.beds = await bedsOf(icuA.unit.id);
  icuB.beds = await bedsOf(icuB.unit.id);
  wardC.beds = await bedsOf(wardC.unit.id);
  icuA.nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: icuA.unit.id });
  icuB.nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: icuB.unit.id });
  wardC.nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: wardC.unit.id });
  doc = await loginAs(ctx, { roles: ["icu_doctor"], unitId: icuA.unit.id, departmentId: w.otherDepartment.id });
  // The consultant's colleague: a doctor of the admissions' department who is also granted icu_doctor on icuB (hospital-wide AND per unit).
  doc2 = await loginAs(ctx, { roles: ["doctor"], departmentId: w.o.department.id });
  await grantIcu(doc2, icuB.unit.id);
  doc.staffId = await staffOf(doc);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

/** The department doctor moves the admission to a bed of `to` (a held bed, received by `nurse`): the admission afterwards. */
async function moveTo(admission, to, bedId, nurse) {
  const wardType = to.unit.kind === "ICU" || to === icuA || to === icuB ? "ICU" : "GENERAL";
  const tr = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/transfers`, { wardType, unitId: to.unit.id, reason: "Needs a different level of care", urgency: "ROUTINE" }, key());
  if (tr.status !== 201) throw new Error(`transfer request -> ${tr.status} ${JSON.stringify(tr.body)}`);
  const held = await w.desk.browser.post(`${IP}/transfers/${tr.body.transfer.id}/hold`, { bedId, version: tr.body.transfer.version, classDifferenceReason: "The unit the patient needs" });
  if (held.status !== 200) throw new Error(`transfer hold -> ${held.status} ${JSON.stringify(held.body)}`);
  const recv = await nurse.browser.post(`${IP}/transfers/${tr.body.transfer.id}/receive`, { version: held.body.transfer.version, wristbandChecked: true });
  if (recv.status !== 200) throw new Error(`transfer receive -> ${recv.status} ${JSON.stringify(recv.body)}`);
}
let nextIcuA = 0;
let nextIcuB = 0;
let nextWardC = 0;
/** A patient (allergy list reviewed by the consultant) now in an ICU A bed. */
async function icuPatient({ unit = icuA, nurse = icuA.nurse } = {}) {
  const { admission, patient } = await wardPatient(ctx, w);
  const bedId = unit === icuA ? icuA.beds[nextIcuA++] : icuB.beds[nextIcuB++];
  await moveTo(admission, unit, bedId, nurse);
  return { admission, patient, bedId };
}

const note = (over = {}) => ({ findings: "Sedated, on support", assessment: "Septic shock, improving", plan: "Wean vasopressor; review in the evening", ...over });
const roundNote = (who, id) => who.browser.post(`${IP}/admissions/${id}/rounds`, note(), key());
const medBody = (code) => ({ itemId: drug[code], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null });
const mayRaw = async (encounterId, userId, perm) => {
  await app.query("BEGIN");
  try {
    return (await app.query("SELECT ipd_doctor_may($1::uuid, $2::uuid, $3) AS may", [encounterId, userId, perm])).rows[0].may;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
};

describe("the ICU doctor of a unit works for the patients in its beds", () => {
  it("reads the chart, writes a round note, orders a test and a medicine, and sees the patient in the Inpatients list", async () => {
    const { admission } = await icuPatient();
    expect((await doc.browser.get(`${IP}/admissions/${admission.id}/chart`)).status).toBe(200);
    expect((await doc.browser.get(`${IP}/admissions/${admission.id}`)).status).toBe(200);
    const written = await roundNote(doc, admission.id);
    expect(written.status).toBe(201);
    expect(written.body.note.author.staffId).toBe(doc.staffId);
    expect((await doc.browser.get(`${IP}/admissions/${admission.id}/rounds`)).status).toBe(200);
    const ordered = await place(doc.browser, admission.id, items(w.tests.esr));
    expect(ordered.status).toBe(201);
    expect(ordered.body.items[0].orderedBy.staffId).toBe(doc.staffId);
    const med = await doc.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, medBody("PARA-500"), key());
    expect(med.status).toBe(201);
    expect(med.body.order.orderedBy.staffId).toBe(doc.staffId);
    const list = await doc.browser.post(`${IP}/admissions/search`, { statuses: ["IN_WARD"] });
    expect(list.status).toBe(200);
    expect(list.body.entries.map((e) => e.id)).toContain(admission.id);
    expect(list.body.entries.every((e) => e.bed?.unitId === icuA.unit.id)).toBe(true);
  });

  it("answers the allergy list of a patient in its unit, and a 404 for a patient elsewhere", async () => {
    const inIcu = await icuPatient();
    const onWard = await wardPatient(ctx, w);
    expect((await doc.browser.get(`/api/v1/patients/${inIcu.patient.id}/allergies`)).status).toBe(200);
    expect((await doc.browser.get(`/api/v1/patients/${onWard.patient.id}/allergies`)).status).toBe(404);
    // Ward rounds: its unit's patients only
    const rounds = await doc.browser.get(`${IP}/rounds`);
    expect(rounds.status).toBe(200);
    expect(rounds.body.rows.map((r) => r.admissionId)).toContain(inIcu.admission.id);
    expect(rounds.body.rows.map((r) => r.admissionId)).not.toContain(onWard.admission.id);
    expect(rounds.body.rows.every((r) => r.ward?.id === icuA.unit.id)).toBe(true);
  });

  it("acknowledges a critical lab value of a patient in its unit, and not of a ward patient", async () => {
    const make = async (inUnit) => {
      const p = inUnit ? await icuPatient() : await wardPatient(ctx, w);
      // The consultant orders (the unit's doctor could too); the value is critical.
      const placed = await place(w.doctor.browser, p.admission.id, items(w.tests.cbc));
      expect(placed.status).toBe(201);
      const item = placed.body.items[0];
      await toReceived(w.lw, { id: p.admission.encounterId }, [box("cbc", item)]);
      const saved = await save(w.lw.tech.browser, item, [{ parameter: "HB", value: "6.1" }, { parameter: "PLT", value: "240" }]);
      const v = await verifyTest(w.lw.tech.browser, item, saved.body.test.version);
      expect(v.status).toBe(200);
      return v.body.critical.id;
    };
    const ward = await make(false);
    const icu = await make(true);
    expect((await doc.browser.post(`${L}/critical/${ward}/acknowledge`, {})).status).toBe(403);
    const ok = await doc.browser.post(`${L}/critical/${icu}/acknowledge`, {});
    expect(ok.status).toBe(200);
    expect(ok.body.entry).toMatchObject({ status: "closed", closedHow: "ACKNOWLEDGED" });
  });
});

describe("results of the patients in its unit (F4)", () => {
  it("reads the lab results card and a test report of an ICU patient, and the imaging list; the same of a ward patient is a 404", async () => {
    const make = async (inUnit) => {
      const p = inUnit ? await icuPatient() : await wardPatient(ctx, w);
      const placed = await place(w.doctor.browser, p.admission.id, items(w.tests.cbc));
      expect(placed.status).toBe(201);
      const item = placed.body.items[0];
      await toReceived(w.lw, { id: p.admission.encounterId }, [box("cbc", item)]);
      const saved = await save(w.lw.tech.browser, item, [{ parameter: "HB", value: "13.1" }, { parameter: "PLT", value: "240" }]);
      const verified = await verifyTest(w.lw.tech.browser, item, saved.body.test.version);
      expect(verified.status).toBe(200);
      expect((await releaseTest(w.lw.pathologist.browser, item, verified.body.test.version)).status).toBe(201);
      return { encounterId: p.admission.encounterId, itemId: item.id };
    };
    const icu = await make(true);
    const ward = await make(false);
    const card = await doc.browser.get(`${L}/visits/${icu.encounterId}/results`);
    expect(card.status).toBe(200);
    expect(card.body.tests.length).toBeGreaterThan(0);
    expect((await doc.browser.get(`${L}/tests/${icu.itemId}/report`)).status).toBe(200);
    expect((await doc.browser.get(`/api/v1/radiology/visits/${icu.encounterId}/imaging`)).status).toBe(200);
    expect((await doc.browser.get(`${L}/visits/${ward.encounterId}/results`)).status).toBe(404);
    expect((await doc.browser.get(`${L}/tests/${ward.itemId}/report`)).status).toBe(404);
    expect((await doc.browser.get(`/api/v1/radiology/visits/${ward.encounterId}/imaging`)).status).toBe(404);
  });
});

describe("nothing outside its unit's beds", () => {
  it("a patient on a ward, and one in another ICU unit, are 404 for it everywhere", async () => {
    const onWard = await wardPatient(ctx, w);
    const other = await icuPatient({ unit: icuB, nurse: icuB.nurse });
    for (const { admission } of [onWard, other]) {
      expect((await doc.browser.get(`${IP}/admissions/${admission.id}/chart`)).status).toBe(404);
      expect((await doc.browser.get(`${IP}/admissions/${admission.id}`)).status).toBe(404);
      expect((await roundNote(doc, admission.id)).status).toBe(404);
      expect((await place(doc.browser, admission.id, items(w.tests.fbs))).status).toBe(404);
      expect((await doc.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, medBody("PARA-500"), key())).status).toBe(404);
    }
    const list = await doc.browser.post(`${IP}/admissions/search`, {});
    expect(list.body.entries.map((e) => e.id)).not.toContain(onWard.admission.id);
    expect(list.body.entries.map((e) => e.id)).not.toContain(other.admission.id);
    expect((await doc.browser.get(`${IP}/admissions/${randomUUID()}/chart`)).status).toBe(404);
  });

  it("holds no transfer right and no hospital-wide read", async () => {
    const { admission } = await icuPatient();
    const tr = await doc.browser.post(`${IP}/admissions/${admission.id}/transfers`, { wardType: "GENERAL", unitId: wardC.unit.id, reason: "Step down", urgency: "ROUTINE" }, key());
    expect(tr.status).toBe(403);
    expect((await doc.browser.get(`${IP}/census`)).status).toBe(403);
  });
});

describe("a patient who leaves the unit's beds leaves the ICU doctor's scope at once", () => {
  it("is refused by the API and by ipd_doctor_may in raw SQL as his_app once transferred out", async () => {
    const { admission } = await icuPatient();
    const enc = admission.encounterId;
    expect(await mayRaw(enc, doc.user.id, "inpatient.round.write")).toBe(true);
    expect(await mayRaw(enc, doc.user.id, "inpatient.order.place")).toBe(true);
    expect(await mayRaw(enc, doc.user.id, "inpatient.medication.order")).toBe(true);
    expect(await mayRaw(enc, doc.user.id, "ot.booking.write")).toBe(false); // a permission the role does not hold
    expect((await roundNote(doc, admission.id)).status).toBe(201);
    await moveTo(admission, wardC, wardC.beds[nextWardC++], wardC.nurse);
    expect(await mayRaw(enc, doc.user.id, "inpatient.round.write")).toBe(false);
    expect(await mayRaw(enc, doc.user.id, "inpatient.order.place")).toBe(false);
    expect(await mayRaw(enc, doc.user.id, "inpatient.medication.order")).toBe(false);
    expect((await roundNote(doc, admission.id)).status).toBe(404);
    expect((await doc.browser.get(`${IP}/admissions/${admission.id}/chart`)).status).toBe(404);
    // The consultant still writes, and the ward's nurse still reads.
    expect((await roundNote(w.doctor, admission.id)).status).toBe(201);
    expect((await wardC.nurse.browser.get(`${IP}/admissions/${admission.id}/chart`)).status).toBe(200);
  });

  it("is refused in raw SQL for a ward patient, another unit's patient and a hospital-wide grant of another department", async () => {
    const inA = await icuPatient();
    const inB = await icuPatient({ unit: icuB, nurse: icuB.nurse });
    const onWard = await wardPatient(ctx, w);
    for (const perm of ["inpatient.round.write", "inpatient.order.place"]) {
      expect(await mayRaw(onWard.admission.encounterId, doc.user.id, perm)).toBe(false);
      expect(await mayRaw(inB.admission.encounterId, doc.user.id, perm)).toBe(false);
    }
    // A doctor of ANOTHER department holding the permission hospital-wide is not a doctor of an ICU patient through the unit branch.
    expect(await mayRaw(inA.admission.encounterId, w.stranger.userId, "inpatient.order.place")).toBe(false);
    // A unit grant of the ICU doctor on a non-ICU unit cannot be made at all (the user_role trigger, HIS31).
    await expect(loginAs(ctx, { roles: ["icu_doctor"], unitId: wardC.unit.id, departmentId: w.otherDepartment.id })).rejects.toThrow();
  });

  it("follows a revoked grant at once", async () => {
    const mine = await loginAs(ctx, { roles: ["icu_doctor"], unitId: icuA.unit.id, departmentId: w.otherDepartment.id });
    const { admission } = await icuPatient();
    expect(await mayRaw(admission.encounterId, mine.user.id, "inpatient.round.write")).toBe(true);
    await ownerExec("UPDATE user_role SET revoked_at = now() WHERE user_id = $1", [mine.user.id]);
    expect(await mayRaw(admission.encounterId, mine.user.id, "inpatient.round.write")).toBe(false);
  });
});

describe("the department doctor and the ward nurse behave as before", () => {
  it("the consultant, a resident and the head of the department keep their rights wherever the bed is; the ward nurse still writes no round note", async () => {
    const { admission } = await icuPatient();
    expect((await roundNote(w.doctor, admission.id)).status).toBe(201);
    expect((await roundNote(w.resident, admission.id)).status).toBe(201);
    expect((await w.hod.browser.get(`${IP}/admissions/${admission.id}/chart`)).status).toBe(200);
    expect((await roundNote(w.stranger, admission.id)).status).toBe(404);
    expect((await roundNote(icuA.nurse, admission.id)).status).toBe(403);
    expect((await icuA.nurse.browser.get(`${IP}/admissions/${admission.id}/chart`)).status).toBe(200);
    expect((await icuB.nurse.browser.get(`${IP}/admissions/${admission.id}/chart`)).status).toBe(404);
    // A ward doctor's ordinary patient on a ward: unchanged for the doctor, closed to the ICU doctor.
    const ward = await wardPatient(ctx, w);
    expect((await roundNote(w.doctor, ward.admission.id)).status).toBe(201);
    expect((await roundNote(doc, ward.admission.id)).status).toBe(404);
  });

  it("a department doctor who is also an ICU doctor of another unit keeps the department AND gains the unit", async () => {
    const dept = await wardPatient(ctx, w); // the department's patient on a ward: through the hospital-wide grant
    const inB = await icuPatient({ unit: icuB, nurse: icuB.nurse }); // in icuB: also through the department (same department) AND the unit
    const otherDept = await loginAs(ctx, { roles: ["doctor"], departmentId: w.otherDepartment.id });
    await grantIcu(otherDept, icuB.unit.id);
    expect((await roundNote(doc2, dept.admission.id)).status).toBe(201);
    expect((await roundNote(doc2, inB.admission.id)).status).toBe(201);
    // The other department's doctor: no access to the department's ward patient, but to the patient in the unit it holds (the shared permission has both scopes).
    expect((await roundNote(otherDept, dept.admission.id)).status).toBe(404);
    expect((await roundNote(otherDept, inB.admission.id)).status).toBe(201);
    const list = await otherDept.browser.post(`${IP}/admissions/search`, {});
    expect(list.body.entries.map((e) => e.id)).toContain(inB.admission.id);
    expect(list.body.entries.map((e) => e.id)).not.toContain(dept.admission.id);
  });
});
