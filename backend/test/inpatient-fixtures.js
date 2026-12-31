// Inpatient fixtures (slice 16): two wards with beds of two classes (GENERAL, PRIVATE: the accommodation services BED-GENERAL and
// BED-PRIVATE priced on cash and their deposit rules), the admission desk, a ward nurse for each ward, housekeeping for the first,
// the medical superintendent, and an OPD world (its doctor, department, panel and cashier). Cash admissions need a deposit, which is
// billing's part of the slice, so the flows here use panel admissions (no deposit) and one cash admission to see deposit_short.
import { randomUUID } from "node:crypto";
import { BED_CLASS_SEED, ensureBeds, seedInpatientReference } from "#modules/inpatient/index.js";
import { approvedTariffs, createService, createUnit, loginAs, ownerExec } from "./helpers.js";
import { consultVisit, opdWorld, openSession, recordOutcome } from "./opd-fixtures.js";

export const IP = "/api/v1/inpatient";
export const key = () => ({ "Idempotency-Key": randomUUID() });
export const ROOM_PAISE = { GENERAL: 150_000, PRIVATE: 500_000 };

async function ensureClass(ctx, code, serviceCode, paise) {
  const have = (await ownerExec("SELECT id::text AS id FROM billable_service WHERE code = $1", [serviceCode])).rows;
  if (have.length === 0) {
    const svc = await createService(ctx.prisma, { code: serviceCode, category: "ACCOMMODATION", name: `Room ${code}` });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: svc.code, amountPaise: paise }]);
  }
}

/**
 * { o, desk, nurseA, nurseB, housekeeper, ms, doctor, wardA, wardB, bedsA: { general: [ids], private: [id] }, bedsB: { general: [ids] }, consultant }.
 * Bed codes are unique per world.
 */
export async function ipWorld(ctx) {
  appClock = ctx.clock;
  const o = await opdWorld(ctx);
  await ensureClass(ctx, "GENERAL", "BED-GENERAL", ROOM_PAISE.GENERAL);
  await ensureClass(ctx, "PRIVATE", "BED-PRIVATE", ROOM_PAISE.PRIVATE);
  await seedInpatientReference(ctx.prisma, { seed: { GENERAL: BED_CLASS_SEED.GENERAL, PRIVATE: BED_CLASS_SEED.PRIVATE } });
  const wardA = await createUnit(ctx.prisma, { kind: "WARD" });
  const wardB = await createUnit(ctx.prisma, { kind: "WARD" });
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const code = (p, n) => `${tag}-${p}${n}`;
  await ensureBeds(ctx.prisma, [
    { unitId: wardA.id, bedClass: "GENERAL", codes: [1, 2, 3, 4].map((n) => code("A", n)) },
    { unitId: wardA.id, bedClass: "PRIVATE", codes: [code("AP", 1)] },
    { unitId: wardB.id, bedClass: "GENERAL", codes: [1, 2].map((n) => code("B", n)) },
  ]);
  const idsOf = async (unitId, cls) =>
    (await ownerExec("SELECT b.id::text AS id FROM bed b JOIN bed_class c ON c.id = b.bed_class_id WHERE b.unit_id = $1 AND c.code = $2::inpatient_ward_type ORDER BY b.code", [unitId, cls])).rows.map((r) => r.id);
  expectSession(await openSession(o.cashier.browser));
  return {
    o,
    desk: await loginAs(ctx, { roles: ["admission_desk"] }),
    nurseA: await loginAs(ctx, { roles: ["ward_nurse"], unitId: wardA.id }),
    nurseB: await loginAs(ctx, { roles: ["ward_nurse"], unitId: wardB.id }),
    housekeeper: await loginAs(ctx, { roles: ["housekeeping"], unitId: wardA.id }),
    ms: await loginAs(ctx, { roles: ["medical_superintendent"] }),
    doctor: o.doctor,
    consultant: o.doctor,
    wardA,
    wardB,
    bedsA: { general: await idsOf(wardA.id, "GENERAL"), private: await idsOf(wardA.id, "PRIVATE") },
    bedsB: { general: await idsOf(wardB.id, "GENERAL") },
  };
}

function expectSession(res) {
  if (res.status !== 201) throw new Error(`ipWorld: cashier session -> ${res.status}`);
}

/** A waiting admission request raised by an OPD doctor's outcome: { requestId, patient }. */
export async function waitingRequest(ctx, w, { wardType = "GENERAL", urgency = "ROUTINE" } = {}) {
  const c = await consultVisit(ctx, w.o);
  const outcome = await recordOutcome(c.doctor.browser, c.visit, {
    kind: "ADMISSION",
    admission: { departmentId: w.o.department.id, consultantStaffId: w.consultant.staffId, wardType, urgency, diagnosisCode: "J18.9", note: "Needs admission" },
  });
  return { requestId: outcome.admission.id, patient: c.patient };
}

/** Starts the admission as the desk (throws unless 201). `panel` true puts it on the world's panel (no deposit); default cash. */
export async function startAdmission(w, requestId, { panel = false, over = {} } = {}) {
  const payer = panel ? { kind: "PANEL", priceListId: w.o.panel.id, reference: "POL-1234" } : null;
  const res = await w.desk.browser.post(`${IP}/admissions`, { admissionRequestId: requestId, payer, ...over }, key());
  if (res.status !== 201) throw new Error(`startAdmission -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.admission;
}

// The app's clock in a test is frozen when its context is made, while Date.now() keeps moving: a consent signed "a minute ago" by the
// wall clock is "in the future" for the app once a file has run longer than a minute (seen under a loaded full run). So the consent is
// signed a minute before the app's own clock, which ipWorld records for the file.
let appClock = null;
export const consentBody = (over = {}) => ({
  formNo: `GC-${randomUUID().slice(0, 6)}`,
  signer: { kind: "PATIENT" },
  language: "ENGLISH",
  signedAt: new Date((appClock ? appClock.now().getTime() : Date.now()) - 60_000).toISOString(),
  ...over,
});

export async function recordConsent(w, admissionId, over = {}) {
  const res = await w.desk.browser.post(`${IP}/admissions/${admissionId}/consents`, consentBody(over), key());
  if (res.status !== 201) throw new Error(`recordConsent -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.admission;
}

export const getAdmission = async (browser, id) => (await browser.get(`${IP}/admissions/${id}`)).body.admission;

/** Consent then allot `bedId` as the desk (throws unless 200). */
export async function allot(w, admission, bedId, over = {}) {
  const withConsent = admission.consent ? admission : await recordConsent(w, admission.id);
  const res = await w.desk.browser.post(`${IP}/admissions/${admission.id}/allotment`, { bedId, version: withConsent.version, classDifferenceReason: null, ...over }, key());
  if (res.status !== 200) throw new Error(`allot -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.admission;
}

export const assessmentBody = (over = {}) => ({
  temperature: { value: 37.2, unit: "C" },
  pulse: 78,
  systolic: 120,
  diastolic: 80,
  respiratoryRate: 16,
  spo2: 98,
  pain: 2,
  consciousness: "ALERT",
  mobility: "INDEPENDENT",
  fallRisk: "LOW",
  pressureRisk: "LOW",
  diet: "NORMAL",
  dietNote: null,
  belongings: null,
  identityChecked: true,
  allergiesReviewed: true,
  ...over,
});

/** The ward nurse receives an ALLOTTED admission (throws unless 201). */
export async function receive(nurse, admission, over = {}) {
  const res = await nurse.browser.post(`${IP}/admissions/${admission.id}/receive`, { version: admission.version, assessment: assessmentBody(over) }, key());
  if (res.status !== 201) throw new Error(`receive -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

/** A panel admission through to IN_WARD in `bedId` (the first desk, then the nurse of the bed's ward). */
export async function inWard(ctx, w, bedId, nurse = w.nurseA) {
  const { requestId, patient } = await waitingRequest(ctx, w);
  const a = await startAdmission(w, requestId, { panel: true });
  const allotted = await allot(w, a, bedId);
  const out = await receive(nurse, allotted);
  return { admission: out.admission, patient, requestId };
}
