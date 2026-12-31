// The stay-end cases SE-A to SE-G for his_dev (slice 25, E13). Only the demo seed (src/demo-seed.js) calls this, after the planned-discharge cases. Eight new synthetic
// patients are admitted through the real services (seven requests come from the OPD seed, found here by note; SE-D's from an emergency case marked MLC, made by
// emergency/seed/demo-mlc-admission.js) into eight new beds, as the people the workflow names. Every end is recorded through the real services with its clinical time in the
// past; what the live rules allow only "now" (the patient's arrival in the ward, days ago) is planted as the database owner (env.MIGRATION_DATABASE_URL), and without it the
// seed skips with a reason. Nothing of N1 to N10, R6, E, A to M, OT-A to OT-E, ICU-A to ICU-D or DC-A to DC-F is touched. Re-runs add nothing: each case is found by the
// state of its request.
//
//   SE-A  LAMA recorded and left, a released blood count and a small deposit so dues are outstanding (on the Dues page: the final bill is not made yet, and a final bill
//         needs the nights' censuses of a stay that began days ago); the review is open, due in 5 days.
//   SE-B  LAMA recorded, the patient not yet left: on the Discharges board, can be withdrawn.
//   SE-C  natural death 3 days ago: certificate and summary signed, relatives informed, the body handed to relatives; the registrar report is still due.
//   SE-D  medico-legal death (admitted from an emergency case marked MLC): the body is in the mortuary waiting for the police; review open; registrar report pending.
//   SE-E  referral out (no ICU bed): the referral summary signed, left by the hospital ambulance; the referral review is open.
//   SE-F  absconded last night, the medical superintendent not yet told in the portal; unused medicines returned and waiting for the pharmacist's check.
//   SE-G  a death 10 days ago whose review is closed (late) with two actions, one done and one open and overdue; and a LAMA 9 days ago whose review is open and overdue.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { medicationReturnRequest, placeMedicationOrderRequest } from "@his/shared/contracts/medication";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createApprovals } from "#platform/approvals/index.js";
import { DEPOSIT_SCOPE, createDemoMoneyApprovals, currentSession, openSession, takeDeposit } from "#modules/billing/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { WARD_DISPENSE_SCOPE, createWardDispense, highAlertCheckKind, verifyMedicationOrder } from "#modules/pharmacy/index.js";
import { closeReview, markReviewActionDone } from "#modules/quality/index.js";
import { actorFromAuth } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { ALLOT_SCOPE, CONSENT_SCOPE, ESTIMATE_SCOPE, RECEIVE_SCOPE, START_SCOPE, allotBed, receivePatient, recordConsent, recordEstimate, startAdmission } from "../features/admissions/admissions.service.js";
import { depositWaiverKind } from "../features/deposit-waivers/deposit-waiver.kind.js";
import { WAIVER_SCOPE, proposeWaiver } from "../features/deposit-waivers/deposit-waivers.service.js";
import { SUMMARY_SCOPE, signSummary, startSummary } from "../features/discharge/discharge.service.js";
import { PLACE_ORDERS_SCOPE, placeOrders } from "../features/ip-orders/ip-orders.service.js";
import { MEDICATION_RETURN_SCOPE, returnMedicines } from "../features/medication-returns/medication-returns.service.js";
import { PLACE_MEDICATION_ORDER_SCOPE, placeOrder } from "../features/medication/medication.service.js";
import { ALLERGY_REVIEW_SCOPE, reviewAllergies } from "../features/rounds/rounds.service.js";
import * as death from "../features/stay-ends/death.service.js";
import * as ends from "../features/stay-ends/stay-ends.service.js";
import { ensureBeds } from "./seed-reference.js";
import { DEMO_STAY_END_REQUESTS } from "./demo-requests.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const USERS = {
  desk: "manoj.rautela", cashier: "rohit.bisht", head: "sunita.pant", nurse: "pushpa.bisht", pharmacist: "neha.negi", anil: "anil.joshi", priya: "priya.semwal",
  ms: "mahesh.dangwal", quality: "garima.rana", hod: "surendra.panwar",
};
const BEDS = Array.from({ length: 8 }, (_, i) => `M-${21 + i}`);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = () => new Date();
const ago = (ms) => new Date(Date.now() - ms);

const sectionsOf = (diagnosis, course, condition) => ({
  finalDiagnoses: [diagnosis],
  bedsideProcedures: [],
  includedResults: [],
  course,
  condition,
  conditionText: null,
  medicines: [],
  followUpDate: null,
  followUpDepartmentId: null,
  followUpDoctorId: null,
  followUpInstructions: null,
  adviceDiet: null,
  adviceActivity: null,
  adviceWarningSigns: null,
});

/** Seeds the cases. Returns { skipped: true, reason } or { skipped: false, cases: [{ key, skipped, reason? | admissionNo, kind, status }] }. */
export async function seedDemoStayEnds(prisma, { now: clock = () => new Date(), env = {}, opd, wardLab = null, mlcRequestNote = null } = {}) {
  if (!opd) throw new TypeError("seedDemoStayEnds needs the opd functions: seedDemoStayEnds(prisma, { opd })");
  try {
    return await run(prisma, { clock, env, opd, wardLab, mlcRequestNote });
  } catch (err) {
    if (err?.code && err?.extra) throw new Error(`seedDemoStayEnds stopped: ${err.status} ${err.code} ${err.title} ${JSON.stringify(err.extra.errors ?? err.extra.reasons ?? [])}`, { cause: err });
    throw err;
  }
}

/** Moves the patient's arrival in the ward back by `days` (the live rules make it "now"), as the database owner. */
async function backdateArrival(url, admissionId, days) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  try {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await owner.query("ALTER TABLE admission DISABLE TRIGGER admission_guard");
    await owner.query("ALTER TABLE bed_stay DISABLE TRIGGER bed_stay_guard");
    const span = `${days * 24} hours`;
    await owner.query("UPDATE admission SET started_at = started_at - $2::interval, allotted_at = allotted_at - $2::interval, ward_arrived_at = ward_arrived_at - $2::interval WHERE id = $1::uuid", [admissionId, span]);
    await owner.query("UPDATE bed_stay SET started_at = started_at - $2::interval WHERE admission_id = $1::uuid AND ended_at IS NULL", [admissionId, span]);
    await owner.query("SET CONSTRAINTS ALL IMMEDIATE");
    await owner.query("ALTER TABLE bed_stay ENABLE TRIGGER bed_stay_guard");
    await owner.query("ALTER TABLE admission ENABLE TRIGGER admission_guard");
    await owner.query("COMMIT");
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await owner.end();
  }
}

async function run(prisma, { clock, env, opd, wardLab, mlcRequestNote }) {
  const url = env.MIGRATION_DATABASE_URL ?? null;
  if (!url) return { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const at0 = clock();
  const today = hospitalDate(at0);
  const wanted = [...DEMO_STAY_END_REQUESTS.map((r) => ({ key: r.key, note: r.note })), ...(mlcRequestNote ? [{ key: "SE-D", note: mlcRequestNote }] : [])];
  const found = await prisma.$queryRaw`SELECT note, id::text AS id, status::text AS status FROM admission_request WHERE note = ANY(${wanted.map((r) => r.note)}::text[])`;
  if (found.length === 0) return { skipped: true, reason: "NO_REQUESTS" };
  const requestOf = new Map(wanted.map((r) => [r.key, found.find((f) => f.note === r.note) ?? null]));
  const todo = (key) => requestOf.get(key)?.status === "REQUESTED";
  if (![...requestOf.keys()].some(todo)) return { skipped: true, reason: "ALREADY_THERE" };

  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: "NO_DEMO_USER" };
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at0));
    people[key] = { userId: u.id, staffId: u.staffId, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms }, permissions: perms };
  }
  const medUnit = await prisma.unit.findUnique({ where: { code: "WARD-MED" }, select: { id: true } });
  const services = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM billable_service WHERE code = 'LAB-CBC'`).map((s) => [s.code, s.id]));
  const drugs = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM drug_item WHERE code = 'PARA-500'`).map((s) => [s.code, s.id]));
  if (!medUnit || services.size < 1 || drugs.size < 1) return { skipped: true, reason: "NO_WARD_OR_SERVICES" };
  const [stock] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM drug_batch b JOIN drug_item i ON i.id = b.item_id WHERE i.code = 'PARA-500'`;
  if (stock.n < 1) return { skipped: true, reason: "NO_STOCK" };

  await ensureBeds(prisma, [{ unitId: medUnit.id, bedClass: "GENERAL", codes: BEDS }]);
  const free = await prisma.$queryRaw`SELECT b.id::text AS id, b.code FROM bed b WHERE b.code = ANY(${BEDS}::text[]) AND b.state = 'VACANT_CLEAN' AND b.active ORDER BY b.code`;
  if (free.length < BEDS.length) return { skipped: true, reason: "NO_FREE_BEDS" };
  const bedOf = (i) => free[i];

  const actorOf = (who) => actorFromAuth({ userId: who.userId, sessionId: null, permissions: who.permissions, reauthAt: at0, authenticatedAt: at0 });
  const moneyApprovals = createDemoMoneyApprovals();
  moneyApprovals.registerKind(depositWaiverKind);
  const pharmacyApprovals = createApprovals();
  pharmacyApprovals.registerKind(highAlertCheckKind);
  if (!(await currentSession(prisma, people.cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: people.cashier.ctx, idem: idem("billing.cashier_session_open", body), body, today });
  }

  const common = (who) => ({ prisma, ctx: who.ctx, caller: who.caller, now: now(), today: hospitalDate(now()) });
  const admissionVersion = async (id) => (await prisma.$queryRaw`SELECT version FROM admission WHERE id = ${id}::uuid`)[0].version;

  const admit = async (key, bed, { deposit = 500_000, waive = false, backdateDays = 0 } = {}) => {
    const body = { admissionRequestId: requestOf.get(key).id, payer: null, departmentId: null, consultantStaffId: null };
    const a = (await startAdmission({ ...common(people.desk), idem: idem(START_SCOPE, body), body })).admission;
    const est = { bedClass: "GENERAL", expectedDays: 3, extras: [] };
    await recordEstimate({ ...common(people.desk), idem: idem(ESTIMATE_SCOPE, { id: a.id, ...est }), id: a.id, body: est });
    if (deposit > 0) {
      const dep = { admissionId: a.id, amountPaise: deposit, mode: "CASH", reference: null };
      await takeDeposit({ prisma, ctx: people.cashier.ctx, idem: idem(DEPOSIT_SCOPE, dep), body: dep, today: hospitalDate(now()) });
    }
    if (waive) {
      const w = { version: await admissionVersion(a.id), reason: "The family will pay the rest later; the patient is a known patient of the hospital" };
      const out = await proposeWaiver({ ...common(people.desk), idem: idem(WAIVER_SCOPE, { id: a.id, ...w }), approvals: moneyApprovals, id: a.id, body: w });
      const row = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: out.approvalId }, select: { payloadHash: true } });
      await moneyApprovals.decide({ prisma, actor: actorOf(people.head), id: out.approvalId, action: "approve", expectedPayloadHash: row.payloadHash, now: now() });
    }
    const consent = { formNo: `GC-${a.admissionNo.slice(-6)}`, signer: { kind: "PATIENT" }, language: "ENGLISH", signedAt: new Date(Date.now() - 5 * 60_000).toISOString() };
    await recordConsent({ ...common(people.desk), idem: idem(CONSENT_SCOPE, { id: a.id, ...consent }), id: a.id, body: consent });
    const allot = { bedId: bed.id, version: await admissionVersion(a.id), classDifferenceReason: null };
    await allotBed({ ...common(people.desk), idem: idem(ALLOT_SCOPE, { id: a.id, ...allot }), id: a.id, body: allot });
    const receive = {
      version: await admissionVersion(a.id),
      assessment: {
        temperature: { value: 37.4, unit: "C" }, pulse: 84, systolic: 124, diastolic: 80, respiratoryRate: 18, spo2: 97, pain: 2, consciousness: "ALERT", mobility: "INDEPENDENT", fallRisk: "LOW",
        pressureRisk: "LOW", diet: "NORMAL", dietNote: null, belongings: "One bag with clothes", identityChecked: true, allergiesReviewed: true,
      },
    };
    await receivePatient({ ...common(people.nurse), idem: idem(RECEIVE_SCOPE, { id: a.id, ...receive }), id: a.id, body: receive });
    if (backdateDays > 0) await backdateArrival(url, a.id, backdateDays);
    return a;
  };

  /** The inpatient allergy review as the consultant (the orders need it). */
  const review = async (a) => {
    const [{ patientId }] = await prisma.$queryRaw`SELECT patient_id::text AS "patientId" FROM admission WHERE id = ${a.id}::uuid`;
    let snap = await patientAllergySnapshot(prisma, patientId);
    if (snap.state === "UNKNOWN") snap = await recordNoneKnown({ prisma, ctx: people.anil.ctx, patientId, body: { version: 0 } });
    const body = { listDigest: snap.listDigest };
    await reviewAllergies({ prisma, ctx: people.anil.ctx, idem: idem(ALLERGY_REVIEW_SCOPE, { id: a.id, ...body }), caller: people.anil.caller, id: a.id, body, opd });
  };
  const labOrder = async (a) => {
    await review(a);
    const [{ encounterId }] = await prisma.$queryRaw`SELECT encounter_id::text AS "encounterId" FROM admission WHERE id = ${a.id}::uuid`;
    const body = { items: [{ serviceId: services.get("LAB-CBC"), priority: "ROUTINE", note: null }] };
    const res = await placeOrders({ prisma, ctx: people.anil.ctx, idem: idem(PLACE_ORDERS_SCOPE, { id: a.id, ...body }), caller: people.anil.caller, id: a.id, body, now: now(), opd });
    const item = res.orders.items.find((i) => i.service.code === "LAB-CBC");
    return { admissionId: a.id, encounterId, code: "LAB-CBC", itemId: item.id, version: item.version, plan: "RELEASE" };
  };

  // ---- the ends, as the person the workflow names
  const lamaBody = (eventAt, over = {}) => ({
    counsellingDone: true,
    counselledById: null,
    risksExplained: "Explained that leaving now risks the infection worsening and the need for treatment in an intensive care unit.",
    reasonCategory: "FINANCIAL",
    reasonText: "The family cannot manage the cost of further stay",
    formSignedBy: "RELATIVE",
    patientUnableToSign: false,
    signerName: "Bharat Singh Rawat",
    signerRelation: "SON",
    witnessStaffId: people.priya.staffId,
    formSignedAt: eventAt.toISOString(),
    paperFormNo: null,
    ...over,
  });
  const lama = async (a, eventAt, over) => {
    const body = lamaBody(eventAt, over);
    return (await ends.recordLama({ ...common(people.anil), idem: idem(ends.LAMA_SCOPE, { id: a.id, ...body }), id: a.id, body })).endRecord;
  };
  const left = async (rec) => ends.recordEndDeparture({ ...common(people.nurse), id: rec.id, body: { version: rec.version }, opd });
  const summary = async (a, diagnosis, course, condition) => {
    const body = { sections: sectionsOf(diagnosis, course, condition) };
    const out = await startSummary({ ...common(people.anil), idem: idem(SUMMARY_SCOPE, { id: a.id, ...body }), id: a.id, body });
    await signSummary({ ...common(people.anil), id: out.summary.head.id, body: { version: out.summary.head.version } });
  };
  const cause = (immediate, antecedent, manner = "NATURAL") => ({ immediate: { text: immediate, interval: "2 days" }, antecedentB: antecedent ? { text: antecedent, interval: "5 days" } : null, antecedentC: null, otherConditions: null, mannerOfDeath: manner });
  const die = async (a, at, c) => {
    const body = { timeOfDeath: at.toISOString(), resuscitationAttempted: true, resuscitationNote: "Resuscitated for 30 minutes without a response", cause: c, medicoLegal: false, medicoLegalNote: null };
    return (await death.recordDeath({ ...common(people.anil), idem: idem(death.DEATH_SCOPE, { id: a.id, ...body }), id: a.id, body, opd })).endRecord;
  };
  const certify = async (rec) => (await death.signCertificate({ ...common(people.anil), idem: idem(death.CERTIFICATE_SIGN_SCOPE, { id: rec.id }), id: rec.id, body: { version: rec.version } })).endRecord;
  const relatives = async (rec, at) => {
    const body = { noRelativeKnown: false, name: "Bharat Singh Rawat", relation: "SON", phone: "9876500011", informedAt: at.toISOString(), informedById: null, note: null };
    return (await death.relativesInformed({ ...common(people.nurse), idem: idem(death.RELATIVES_SCOPE, { id: rec.id, ...body }), id: rec.id, body })).endRecord;
  };
  const handoverToRelatives = (handedAt) => ({
    handedTo: "RELATIVES", relativeName: "Bharat Singh Rawat", relativeRelation: "SON", idProofType: "AADHAAR", idProofLast4: "4821", relativePhone: "9876500011",
    handedAt: handedAt.toISOString(), witnessStaffId: people.priya.staffId,
  });
  const bodyLeft = async (rec, leftAt, destination, handover = null) => {
    const body = { version: rec.version, leftAt: leftAt.toISOString(), destination, handover };
    return (await death.bodyLeft({ ...common(people.nurse), idem: idem(death.BODY_LEFT_SCOPE, { id: rec.id, ...body }), id: rec.id, body })).endRecord;
  };

  const cases = [];
  const note = async (key, a, kind) => {
    const [row] = await prisma.$queryRaw`SELECT status::text AS status, admission_no AS "admissionNo" FROM admission WHERE id = ${a.id}::uuid`;
    cases.push({ key, skipped: false, kind, ...row });
  };
  const skip = (key) => cases.push({ key, skipped: true, reason: requestOf.get(key) ? "ALREADY_THERE" : "NO_REQUEST" });

  // SE-A: a LAMA that left with dues outstanding.
  if (todo("SE-A")) {
    const a = await admit("SE-A", bedOf(0), { deposit: 10_000, waive: true, backdateDays: 3 });
    const item = await labOrder(a);
    if (!wardLab) throw new Error("seedDemoStayEnds: the lab seed is needed to release the blood count");
    await wardLab(prisma, { now: () => now(), items: [item] });
    const rec = await lama(a, ago(2 * DAY));
    await left(rec);
    await note("SE-A", a, "LAMA");
  } else skip("SE-A");

  // SE-B: a LAMA recorded, the patient not yet left.
  if (todo("SE-B")) {
    const a = await admit("SE-B", bedOf(1), { backdateDays: 1 });
    await lama(a, ago(40 * 60_000), { reasonCategory: "NOT_SATISFIED", reasonText: "The family is not satisfied with the pace of the treatment", signerName: "Mukesh Kumar", signerRelation: "BROTHER" });
    await note("SE-B", a, "LAMA");
  } else skip("SE-B");

  // SE-C: a natural death three days ago, everything done but the registrar's report.
  if (todo("SE-C")) {
    const a = await admit("SE-C", bedOf(2), { backdateDays: 4 });
    const at = ago(3 * DAY);
    let rec = await die(a, at, cause("Septic shock", "Severe pneumonia"));
    rec = await certify(rec);
    await summary(a, "Severe pneumonia with septic shock", "Admitted unwell with fever and breathlessness; treated with antibiotics and oxygen; the blood pressure fell and the patient died.", "DETERIORATED");
    rec = await relatives(rec, new Date(at.getTime() + 20 * 60_000));
    await bodyLeft(rec, new Date(at.getTime() + 3 * HOUR), "HANDED_OVER", handoverToRelatives(new Date(at.getTime() + 3 * HOUR)));
    await note("SE-C", a, "DEATH");
  } else skip("SE-C");

  // SE-D: a medico-legal death: the body in the mortuary, waiting for the police.
  if (todo("SE-D")) {
    const a = await admit("SE-D", bedOf(3), { backdateDays: 1 });
    const at = ago(20 * HOUR);
    let rec = await die(a, at, cause("Intracranial haemorrhage", "Head injury from a road traffic collision", "ACCIDENT"));
    rec = await certify(rec);
    rec = await relatives(rec, new Date(at.getTime() + 30 * 60_000));
    await bodyLeft(rec, new Date(at.getTime() + 2 * HOUR), "MORTUARY");
    await note("SE-D", a, "DEATH");
  } else skip("SE-D");

  // SE-E: a referral out, left by the hospital ambulance with its signed summary.
  if (todo("SE-E")) {
    const a = await admit("SE-E", bedOf(4), { backdateDays: 1 });
    const body = {
      reasonCategory: "NO_ICU_BED",
      reasonText: "No intensive care bed is free and the patient needs one tonight",
      receivingHospital: "Himalayan Heart Institute, Dehradun",
      acceptedByName: "Dr Rohit Kandari",
      acceptedByDepartment: "Cardiology",
      acceptedByPhone: null,
      acceptanceConfirmed: true,
      acceptanceConfirmedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      summarySentVia: "WITH_PATIENT",
      transport: "HOSPITAL_AMBULANCE",
      escort: "NURSE",
      condition: "SERIOUS",
    };
    const rec = (await ends.recordReferral({ ...common(people.anil), idem: idem(ends.REFERRAL_SCOPE, { id: a.id, ...body }), id: a.id, body })).endRecord;
    await summary(a, "Acute coronary syndrome", "Chest pain with breathlessness; the electrocardiogram shows changes; needs an intensive cardiac unit, which is full here.", "STABLE");
    await left(rec);
    await note("SE-E", a, "REFERRED");
  } else skip("SE-E");

  // SE-F: absconded last night; the unused medicines sent back.
  if (todo("SE-F")) {
    const a = await admit("SE-F", bedOf(5), { backdateDays: 2 });
    await review(a);
    const medBody = placeMedicationOrderRequest.parse({
      itemId: drugs.get("PARA-500"), dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: "After food",
      allergyOverrideReason: null, doseOverrideReason: null, interactionOverrides: [],
    });
    const order = (await placeOrder({ prisma, ctx: people.anil.ctx, idem: idem(PLACE_MEDICATION_ORDER_SCOPE, { id: a.id, ...medBody }), caller: people.anil.caller, id: a.id, body: medBody, now: now(), opd })).order;
    const auth = { userId: people.pharmacist.userId, staffId: people.pharmacist.staffId, permissions: people.pharmacist.permissions, sessionId: null, reauthAt: now(), authenticatedAt: now() };
    await verifyMedicationOrder({ prisma, ctx: people.pharmacist.ctx, auth, orderId: order.id, body: { version: order.version }, now: now(), approvals: pharmacyApprovals });
    const dispense = { admissionId: a.id, lines: [{ batchId: null, orderId: order.id, quantity: 6 }] };
    const line = (await createWardDispense({ prisma, ctx: people.pharmacist.ctx, idem: idem(WARD_DISPENSE_SCOPE, dispense), body: dispense, now: now() })).dispense.lines[0];
    const noticed = ago(9 * HOUR);
    const abscond = {
      noticedAt: noticed.toISOString(),
      lastSeenAt: new Date(noticed.getTime() - 30 * 60_000).toISOString(),
      searchDone: "Searched the ward, the canteen, the waiting area and the gate with the security staff.",
      msInformedAt: new Date(noticed.getTime() + 10 * 60_000).toISOString(),
      relativesInformed: true,
      relativeName: "Meena Devi",
      relativeRelation: "WIFE",
      relativeInformedAt: new Date(noticed.getTime() + 20 * 60_000).toISOString(),
      securityInformed: true,
      policeInformed: false,
      policeStation: null,
      policeReference: null,
      policeNotInformedReason: "Not a medico-legal case; the family has been told",
    };
    await ends.recordAbsconding({ ...common(people.nurse), idem: idem(ends.ABSCOND_SCOPE, { id: a.id, ...abscond }), id: a.id, body: abscond, opd });
    const back = medicationReturnRequest.parse({ lineId: line.id, labelCode: null, units: 4, reason: "ORDER_STOPPED", note: "The patient left; the strip was not opened" });
    await returnMedicines({ prisma, ctx: people.nurse.ctx, idem: idem(MEDICATION_RETURN_SCOPE, { id: a.id, ...back }), caller: people.nurse.caller, id: a.id, body: back });
    await note("SE-F", a, "ABSCONDED");
  } else skip("SE-F");

  // SE-G: a death 10 days ago with a closed review, and a LAMA 9 days ago with an open, overdue one.
  if (todo("SE-G1")) {
    const a = await admit("SE-G1", bedOf(6), { backdateDays: 11 });
    const at = ago(10 * DAY);
    let rec = await die(a, at, cause("Variceal haemorrhage", "Decompensated cirrhosis"));
    rec = await certify(rec);
    rec = await relatives(rec, new Date(at.getTime() + 30 * 60_000));
    await bodyLeft(rec, new Date(at.getTime() + 4 * HOUR), "MORTUARY");
    const [r] = await prisma.$queryRaw`SELECT id::text AS id, version FROM case_review WHERE end_record_id = ${rec.id}::uuid`;
    const form = {
      version: r.version,
      meetingDate: addDays(today, -2),
      attendees: "Dr Mahesh Dangwal, Dr Surendra Panwar, Garima Rana",
      findings: "An expected death from end-stage liver disease; the bleeding was managed as per protocol and the family was counselled early.",
      deathClassification: "EXPECTED",
      lamaMainReason: null,
      lamaPreventable: null,
      referralAppropriate: null,
      referralGap: null,
      actions: [
        { text: "Share the bleeding protocol with the ward nurses at the next meeting", ownerId: people.hod.staffId, dueDate: addDays(today, -5) },
        { text: "Review how early end-of-life talks are started in the ward", ownerId: people.anil.staffId, dueDate: addDays(today, -2) },
      ],
    };
    const closed = (await closeReview({ prisma, ctx: people.quality.ctx, caller: people.quality.caller, id: r.id, body: form, now: now() })).review;
    const first = closed.actions.find((x) => x.owner.staffId === people.hod.staffId);
    await markReviewActionDone({ prisma, ctx: people.hod.ctx, caller: people.hod.caller, id: first.id, body: { version: 0, note: "Presented at the ward meeting on Monday" }, now: now() });
    await note("SE-G1", a, "DEATH");
  } else skip("SE-G1");
  if (todo("SE-G2")) {
    const a = await admit("SE-G2", bedOf(7), { backdateDays: 10 });
    const rec = await lama(a, ago(9 * DAY), { reasonCategory: "FAMILY_REASONS", reasonText: "A family emergency at home", signerName: "Sanjay Negi", signerRelation: "FATHER" });
    await left(rec);
    await note("SE-G2", a, "LAMA");
  } else skip("SE-G2");

  return { skipped: false, cases };
}
