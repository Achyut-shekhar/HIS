// The ended stays behind the medical records cases MR-A to MR-G (slice 26, E13). Only the demo seed (src/demo-seed.js) calls this, after the stay-end cases; the
// medical records part (receiving the file, the coding, closing, the reopening proposal, the lab amendment and the releases) is records/seed/demo-records.js, which
// finds these stays by their request note. Seven new synthetic patients (six requests come from the OPD seed, found here by note; MR-D's from an emergency case
// marked MLC, made by emergency/seed/demo-mlc-admission.js) are admitted through the real services into seven new beds and their stays are ended through the real
// services as the people the workflow names. What the live rules allow only "now" (the arrival in the ward, and the time the stay ended) is planted as the database
// owner (env.MIGRATION_DATABASE_URL), and without it the seed skips with a reason. Nothing of N1 to N10, R6, E, A to M, OT-A to OT-E, ICU-A to ICU-D, DC-A to DC-F
// or SE-A to SE-G is touched. Re-runs add nothing: each case is found by the state of its request.
//
//   MR-A  a planned discharge that ended 2 days ago, a round note and a released blood count: complete once the file is in (the officer to code and close).
//   MR-B  a planned discharge that ended 9 days ago with no round note written (the doctor's item): overdue.
//   MR-C  a natural death 4 days ago: the certificate signed, relatives informed, the body handed over, the death summary never written.
//   MR-D  a discharge 1 day ago of an injury admitted from an emergency case marked MLC (a motorcycle rider thrown on the road).
//   MR-E  a LAMA 5 days ago with a released blood count (the report is amended after the record is closed, by the records part).
//   MR-F  a LAMA 6 days ago.
//   MR-G  a LAMA 30 days ago.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { hospitalDate } from "@his/shared/dates";
import { writeRoundNoteRequest } from "@his/shared/contracts/ward-care";
import { DEPOSIT_SCOPE, IP_BILL_SCOPE, SETTLEMENT_SCOPE, collectSettlement, createDemoMoneyApprovals, currentSession, makeIpBill, openSession, takeDeposit } from "#modules/billing/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { actorFromAuth } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { ALLOT_SCOPE, CONSENT_SCOPE, ESTIMATE_SCOPE, RECEIVE_SCOPE, START_SCOPE, allotBed, receivePatient, recordConsent, recordEstimate, startAdmission } from "../features/admissions/admissions.service.js";
import { depositWaiverKind } from "../features/deposit-waivers/deposit-waiver.kind.js";
import { WAIVER_SCOPE, proposeWaiver } from "../features/deposit-waivers/deposit-waivers.service.js";
import { dischargeFactsForBilling } from "../features/discharge/discharge.billing-facts.js";
import { ADVICE_SCOPE, CLEARANCE_SCOPE, SUMMARY_SCOPE, adviseDischarge, recordNursingClearance, recordPharmacyClearance, signSummary, startSummary } from "../features/discharge/discharge.service.js";
import { GATE_PASS_SCOPE, issueGatePass, recordDeparture } from "../features/discharge/departure.service.js";
import { PLACE_ORDERS_SCOPE, placeOrders } from "../features/ip-orders/ip-orders.service.js";
import { ALLERGY_REVIEW_SCOPE, ROUND_SCOPE, reviewAllergies, writeRound } from "../features/rounds/rounds.service.js";
import * as death from "../features/stay-ends/death.service.js";
import * as ends from "../features/stay-ends/stay-ends.service.js";
import { ensureBeds } from "./seed-reference.js";
import { DEMO_RECORD_REQUESTS } from "./demo-requests.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const USERS = { desk: "manoj.rautela", cashier: "rohit.bisht", head: "sunita.pant", nurse: "pushpa.bisht", pharmacist: "neha.negi", anil: "anil.joshi", priya: "priya.semwal" };
/** The beds of the seven cases, in the order of the keys below (the stay-end cases use M-21 to M-28). */
const BEDS = Array.from({ length: 7 }, (_, i) => `M-${29 + i}`);
const KEYS = ["MR-A", "MR-B", "MR-C", "MR-D", "MR-E", "MR-F", "MR-G"];
const CONSULTANT = { "MR-A": "anil", "MR-B": "priya", "MR-C": "anil", "MR-D": "anil", "MR-E": "priya", "MR-F": "anil", "MR-G": "priya" };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = () => new Date();

const sectionsOf = (diagnosis, course) => ({
  finalDiagnoses: [diagnosis],
  bedsideProcedures: [],
  includedResults: [],
  course,
  condition: "IMPROVED",
  conditionText: null,
  medicines: [{ medicine: "Paracetamol 500 mg", dose: "1 tablet", route: "ORAL", frequency: "SOS", durationDays: 3, instructions: "Only if there is fever" }],
  followUpDate: null,
  followUpDepartmentId: null,
  followUpDoctorId: null,
  followUpInstructions: "Come back to the outpatient clinic if the fever returns",
  adviceDiet: "Normal diet, plenty of fluids",
  adviceActivity: null,
  adviceWarningSigns: "Fever, breathlessness or vomiting",
});

/** Seeds the cases. Returns { skipped: true, reason } or { skipped: false, cases: [{ key, skipped, reason? | admissionId, admissionNo, labItemId, kind }] }. */
export async function seedDemoRecordStays(prisma, { now: clock = () => new Date(), env = {}, opd, wardLab = null, mlcRequestNote = null } = {}) {
  if (!opd) throw new TypeError("seedDemoRecordStays needs the opd functions: seedDemoRecordStays(prisma, { opd })");
  try {
    return await run(prisma, { clock, env, opd, wardLab, mlcRequestNote });
  } catch (err) {
    if (err?.code && err?.extra) throw new Error(`seedDemoRecordStays stopped: ${err.status} ${err.code} ${err.title} ${JSON.stringify(err.extra.errors ?? err.extra.reasons ?? [])}`, { cause: err });
    throw err;
  }
}

/**
 * Moves a stay into the past as the database owner, in one transaction with the guards of the tables moved off for the statements and on again before the commit:
 * the arrival (ward arrival, bed stay start) back by `arrivalBackDays`, and the end (the end row, the end record's end, the bed stay's end) back by `endBackDays`.
 * Only times of rows move; nothing is added or removed. Everything else (CHECKs, the deferred checks, the audit triggers) stays in force.
 */
async function plantPast(url, admissionId, { arrivalBackDays = 0, endBackDays = 0 }) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  const guarded = ["admission", "bed_stay", "admission_end", "ip_end_record"];
  try {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    for (const t of guarded) await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER ${t}_guard`);
    const arrival = `${arrivalBackDays * 24} hours`;
    const end = `${endBackDays * 24} hours`;
    if (arrivalBackDays > 0) {
      await owner.query("UPDATE admission SET started_at = started_at - $2::interval, allotted_at = allotted_at - $2::interval, ward_arrived_at = ward_arrived_at - $2::interval WHERE id = $1::uuid", [admissionId, arrival]);
      await owner.query("UPDATE bed_stay SET started_at = started_at - $2::interval WHERE admission_id = $1::uuid", [admissionId, arrival]);
    }
    if (endBackDays > 0) {
      await owner.query("UPDATE bed_stay SET ended_at = ended_at - $2::interval WHERE admission_id = $1::uuid AND ended_at IS NOT NULL", [admissionId, end]);
      await owner.query("UPDATE admission_end SET ended_at = ended_at - $2::interval WHERE admission_id = $1::uuid", [admissionId, end]);
      await owner.query("UPDATE ip_end_record SET ended_at = ended_at - $2::interval WHERE admission_id = $1::uuid AND ended_at IS NOT NULL", [admissionId, end]);
    }
    await owner.query("SET CONSTRAINTS ALL IMMEDIATE");
    for (const t of [...guarded].reverse()) await owner.query(`ALTER TABLE ${t} ENABLE TRIGGER ${t}_guard`);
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
  const wanted = [...DEMO_RECORD_REQUESTS.map((r) => ({ key: r.key, note: r.note })), ...(mlcRequestNote ? [{ key: "MR-D", note: mlcRequestNote }] : [])];
  const found = await prisma.$queryRaw`SELECT note, id::text AS id, status::text AS status FROM admission_request WHERE note = ANY(${wanted.map((r) => r.note)}::text[])`;
  if (found.length === 0) return { skipped: true, reason: "NO_REQUESTS" };
  const requestOf = new Map(wanted.map((r) => [r.key, found.find((f) => f.note === r.note) ?? null]));
  const todo = (key) => requestOf.get(key)?.status === "REQUESTED";
  if (!KEYS.some(todo)) return { skipped: true, reason: "ALREADY_THERE" };

  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: "NO_DEMO_USER" };
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at0));
    people[key] = { userId: u.id, staffId: u.staffId, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms }, permissions: perms };
  }
  const medUnit = await prisma.unit.findUnique({ where: { code: "WARD-MED" }, select: { id: true } });
  const services = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM billable_service WHERE code = 'LAB-CBC'`).map((s) => [s.code, s.id]));
  if (!medUnit || services.size < 1) return { skipped: true, reason: "NO_WARD_OR_SERVICES" };
  if (!wardLab) throw new Error("seedDemoRecordStays: the lab seed is needed to release the blood counts");

  await ensureBeds(prisma, [{ unitId: medUnit.id, bedClass: "GENERAL", codes: BEDS }]);
  const free = await prisma.$queryRaw`SELECT b.id::text AS id, b.code FROM bed b WHERE b.code = ANY(${BEDS}::text[]) AND b.state = 'VACANT_CLEAN' AND b.active ORDER BY b.code`;
  if (free.length < BEDS.length) return { skipped: true, reason: "NO_FREE_BEDS" };
  const bedOf = (key) => free[KEYS.indexOf(key)];

  const actorOf = (who) => actorFromAuth({ userId: who.userId, sessionId: null, permissions: who.permissions, reauthAt: at0, authenticatedAt: at0 });
  const moneyApprovals = createDemoMoneyApprovals();
  moneyApprovals.registerKind(depositWaiverKind);
  if (!(await currentSession(prisma, people.cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: people.cashier.ctx, idem: idem("billing.cashier_session_open", body), body, today });
  }

  const common = (who) => ({ prisma, ctx: who.ctx, caller: who.caller, now: now(), today: hospitalDate(now()) });
  const admissionVersion = async (id) => (await prisma.$queryRaw`SELECT version FROM admission WHERE id = ${id}::uuid`)[0].version;
  const doctorOf = (key) => people[CONSULTANT[key]];

  const admit = async (key, { deposit = 500_000, waive = false } = {}) => {
    const body = { admissionRequestId: requestOf.get(key).id, payer: null, departmentId: null, consultantStaffId: null };
    const a = (await startAdmission({ ...common(people.desk), idem: idem(START_SCOPE, body), body })).admission;
    const est = { bedClass: "GENERAL", expectedDays: 3, extras: [] };
    await recordEstimate({ ...common(people.desk), idem: idem(ESTIMATE_SCOPE, { id: a.id, ...est }), id: a.id, body: est });
    if (deposit > 0) {
      const dep = { admissionId: a.id, amountPaise: deposit, mode: "CASH", reference: null };
      await takeDeposit({ prisma, ctx: people.cashier.ctx, idem: idem(DEPOSIT_SCOPE, dep), body: dep, today: hospitalDate(now()) });
    }
    if (waive) {
      const w = { version: await admissionVersion(a.id), reason: "The family will pay the rest at discharge; the patient is a known patient of the hospital" };
      const out = await proposeWaiver({ ...common(people.desk), idem: idem(WAIVER_SCOPE, { id: a.id, ...w }), approvals: moneyApprovals, id: a.id, body: w });
      const row = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: out.approvalId }, select: { payloadHash: true } });
      await moneyApprovals.decide({ prisma, actor: actorOf(people.head), id: out.approvalId, action: "approve", expectedPayloadHash: row.payloadHash, now: now() });
    }
    const consent = { formNo: `GC-${a.admissionNo.slice(-6)}`, signer: { kind: "PATIENT" }, language: "ENGLISH", signedAt: new Date(Date.now() - 5 * 60_000).toISOString() };
    await recordConsent({ ...common(people.desk), idem: idem(CONSENT_SCOPE, { id: a.id, ...consent }), id: a.id, body: consent });
    const allot = { bedId: bedOf(key).id, version: await admissionVersion(a.id), classDifferenceReason: null };
    await allotBed({ ...common(people.desk), idem: idem(ALLOT_SCOPE, { id: a.id, ...allot }), id: a.id, body: allot });
    const receive = {
      version: await admissionVersion(a.id),
      assessment: {
        temperature: { value: 37.6, unit: "C" }, pulse: 88, systolic: 122, diastolic: 80, respiratoryRate: 18, spo2: 96, pain: 2, consciousness: "ALERT", mobility: "INDEPENDENT", fallRisk: "LOW",
        pressureRisk: "LOW", diet: "NORMAL", dietNote: null, belongings: "One bag with clothes", identityChecked: true, allergiesReviewed: true,
      },
    };
    await receivePatient({ ...common(people.nurse), idem: idem(RECEIVE_SCOPE, { id: a.id, ...receive }), id: a.id, body: receive });
    return a;
  };

  /** The consultant's allergy review of the stay (the orders and the first round note need it), once. */
  const reviewed = new Set();
  const review = async (key, a) => {
    if (reviewed.has(a.id)) return;
    const who = doctorOf(key);
    const [{ patientId }] = await prisma.$queryRaw`SELECT patient_id::text AS "patientId" FROM admission WHERE id = ${a.id}::uuid`;
    let snap = await patientAllergySnapshot(prisma, patientId);
    if (snap.state === "UNKNOWN") snap = await recordNoneKnown({ prisma, ctx: who.ctx, patientId, body: { version: 0 } });
    const body = { listDigest: snap.listDigest };
    await reviewAllergies({ prisma, ctx: who.ctx, idem: idem(ALLERGY_REVIEW_SCOPE, { id: a.id, ...body }), caller: who.caller, id: a.id, body, opd });
    reviewed.add(a.id);
  };
  /** A signed round note (written and signed in one step). */
  const roundNote = async (key, a, assessment, plan) => {
    const who = doctorOf(key);
    await review(key, a);
    const body = writeRoundNoteRequest.parse({ findings: null, assessment, plan });
    await writeRound({ prisma, ctx: who.ctx, idem: idem(ROUND_SCOPE, { id: a.id, ...body }), caller: who.caller, id: a.id, body, opd });
  };
  /** A blood count ordered by the consultant and released by the lab (through the lab seed's real steps); the item id is kept for the records part. */
  const labReleased = async (key, a) => {
    const who = doctorOf(key);
    await review(key, a);
    const [{ encounterId }] = await prisma.$queryRaw`SELECT encounter_id::text AS "encounterId" FROM admission WHERE id = ${a.id}::uuid`;
    const body = { items: [{ serviceId: services.get("LAB-CBC"), priority: "ROUTINE", note: null }] };
    const res = await placeOrders({ prisma, ctx: who.ctx, idem: idem(PLACE_ORDERS_SCOPE, { id: a.id, ...body }), caller: who.caller, id: a.id, body, now: now(), opd });
    const item = res.orders.items.find((i) => i.service.code === "LAB-CBC");
    await wardLab(prisma, { now: () => now(), items: [{ admissionId: a.id, encounterId, code: "LAB-CBC", itemId: item.id, version: item.version, plan: "RELEASE" }] });
    return item.id;
  };

  /** A planned discharge up to the patient leaving, as DC-C: advice, the signed summary, the clearances, the final bill, the cash settlement, the gate pass, "Patient left". */
  const discharge = async (key, a, diagnosis, course) => {
    const who = doctorOf(key);
    const advice = { expectedDepartureAt: new Date(Date.now() + 3 * HOUR).toISOString(), note: null };
    await adviseDischarge({ prisma, ctx: who.ctx, idem: idem(ADVICE_SCOPE, { id: a.id, ...advice }), caller: who.caller, id: a.id, body: advice, now: now() });
    const draft = { sections: sectionsOf(diagnosis, course) };
    const out = await startSummary({ prisma, ctx: who.ctx, idem: idem(SUMMARY_SCOPE, { id: a.id, ...draft }), caller: who.caller, id: a.id, body: draft, now: now() });
    await signSummary({ prisma, ctx: who.ctx, caller: who.caller, id: out.summary.head.id, body: { version: out.summary.head.version }, now: now() });
    await recordNursingClearance({ prisma, ctx: people.nurse.ctx, idem: idem(CLEARANCE_SCOPE, { id: a.id, kind: "NURSING" }), caller: people.nurse.caller, id: a.id });
    await recordPharmacyClearance({ prisma, ctx: people.pharmacist.ctx, idem: idem(CLEARANCE_SCOPE, { id: a.id, kind: "PHARMACY" }), caller: people.pharmacist.caller, id: a.id });
    const bill = await makeIpBill({ prisma, ctx: people.head.ctx, idem: idem(`${IP_BILL_SCOPE}_final`, { admissionId: a.id }), admissionId: a.id, kind: "FINAL", now: now(), facts: dischargeFactsForBilling });
    const due = (await prisma.$queryRaw`SELECT admission_balance_paise(${a.id}::uuid)::text AS balance`)[0].balance;
    if (BigInt(due) < 0n) {
      const settle = { finalBillId: bill.billId, amountPaise: Number(-BigInt(due)), mode: "CASH", reference: null };
      await collectSettlement({ prisma, ctx: people.cashier.ctx, idem: idem(SETTLEMENT_SCOPE, { admissionId: a.id, ...settle }), admissionId: a.id, body: settle, now: now() });
    }
    const pass = (await issueGatePass({ prisma, ctx: people.cashier.ctx, idem: idem(GATE_PASS_SCOPE, { id: a.id, finalBillId: bill.billId }), caller: people.cashier.caller, id: a.id, body: { finalBillId: bill.billId }, now: now() })).gatePass;
    await recordDeparture({ prisma, ctx: people.nurse.ctx, caller: people.nurse.caller, id: a.id, body: { gatePassNumber: pass.number }, now: now() });
  };

  const lama = async (key, a, eventAt) => {
    const doctor = doctorOf(key);
    const body = {
      counsellingDone: true,
      counselledById: null,
      risksExplained: "Explained that leaving now risks the illness worsening and the need for treatment in an intensive care unit.",
      reasonCategory: "FAMILY_REASONS",
      reasonText: "A family matter at home needs the relatives back",
      formSignedBy: "RELATIVE",
      patientUnableToSign: false,
      signerName: "Bharat Singh Rawat",
      signerRelation: "SON",
      witnessStaffId: (doctor === people.priya ? people.anil : people.priya).staffId,
      formSignedAt: eventAt.toISOString(),
      paperFormNo: null,
    };
    const rec = (await ends.recordLama({ ...common(doctor), idem: idem(ends.LAMA_SCOPE, { id: a.id, ...body }), id: a.id, body })).endRecord;
    await ends.recordEndDeparture({ ...common(people.nurse), id: rec.id, body: { version: rec.version }, opd });
  };

  const cases = [];
  const note = async (key, a, kind, labItemId = null) => {
    const [row] = await prisma.$queryRaw`SELECT status::text AS status, admission_no AS "admissionNo", id::text AS "admissionId" FROM admission WHERE id = ${a.id}::uuid`;
    cases.push({ key, skipped: false, kind, labItemId, ...row });
  };
  const skip = (key) => cases.push({ key, skipped: true, reason: requestOf.get(key) ? "ALREADY_THERE" : "NO_REQUEST" });

  // MR-A: a complete planned discharge that ended 2 days ago.
  if (todo("MR-A")) {
    const a = await admit("MR-A", { deposit: 10_000, waive: true });
    const labItemId = await labReleased("MR-A", a);
    await roundNote("MR-A", a, "Pneumonia, improving: afebrile for 48 hours, the chest is clearer.", "Complete the antibiotics, review in the clinic in one week.");
    await discharge("MR-A", a, "Community-acquired pneumonia", "Admitted with fever and a cough for five days; treated with intravenous antibiotics and oxygen; the fever settled on the third day.");
    await plantPast(url, a.id, { arrivalBackDays: 4, endBackDays: 2 });
    await note("MR-A", a, "DISCHARGED", labItemId);
  } else skip("MR-A");

  // MR-B: a discharge that ended 9 days ago with no round note written.
  if (todo("MR-B")) {
    const a = await admit("MR-B", { deposit: 10_000, waive: true });
    const labItemId = await labReleased("MR-B", a);
    await discharge("MR-B", a, "Acute gastroenteritis with dehydration", "Admitted with loose motions and vomiting; rehydrated with fluids; eating well at discharge.");
    await plantPast(url, a.id, { arrivalBackDays: 11, endBackDays: 9 });
    await note("MR-B", a, "DISCHARGED", labItemId);
  } else skip("MR-B");

  // MR-C: a natural death 4 days ago; the death summary was never written.
  if (todo("MR-C")) {
    const a = await admit("MR-C", { deposit: 500_000 });
    await roundNote("MR-C", a, "Breathless with a falling blood pressure; chest infection with sepsis.", "Oxygen, intravenous antibiotics and fluids; monitor closely.");
    await plantPast(url, a.id, { arrivalBackDays: 5 });
    const died = new Date(Date.now() - 4 * DAY - 6 * HOUR);
    const doctor = doctorOf("MR-C");
    const deathBody = {
      timeOfDeath: died.toISOString(),
      resuscitationAttempted: true,
      resuscitationNote: "Resuscitated for 30 minutes without a response",
      cause: { immediate: { text: "Septic shock", interval: "2 days" }, antecedentB: { text: "Pneumonia", interval: "5 days" }, antecedentC: null, otherConditions: null, mannerOfDeath: "NATURAL" },
      medicoLegal: false,
      medicoLegalNote: null,
    };
    let rec = (await death.recordDeath({ ...common(doctor), idem: idem(death.DEATH_SCOPE, { id: a.id, ...deathBody }), id: a.id, body: deathBody, opd })).endRecord;
    rec = (await death.signCertificate({ ...common(doctor), idem: idem(death.CERTIFICATE_SIGN_SCOPE, { id: rec.id }), id: rec.id, body: { version: rec.version } })).endRecord;
    const relBody = { noRelativeKnown: false, name: "Bharat Singh Rawat", relation: "SON", phone: "9876500011", informedAt: new Date(died.getTime() + 20 * 60_000).toISOString(), informedById: null, note: null };
    rec = (await death.relativesInformed({ ...common(people.nurse), idem: idem(death.RELATIVES_SCOPE, { id: rec.id, ...relBody }), id: rec.id, body: relBody })).endRecord;
    const leftAt = new Date(died.getTime() + 3 * HOUR);
    const handover = { handedTo: "RELATIVES", relativeName: "Bharat Singh Rawat", relativeRelation: "SON", idProofType: "AADHAAR", idProofLast4: "4821", relativePhone: "9876500011", handedAt: leftAt.toISOString(), witnessStaffId: people.priya.staffId };
    const bodyLeft = { version: rec.version, leftAt: leftAt.toISOString(), destination: "HANDED_OVER", handover };
    await death.bodyLeft({ ...common(people.nurse), idem: idem(death.BODY_LEFT_SCOPE, { id: rec.id, ...bodyLeft }), id: rec.id, body: bodyLeft });
    await plantPast(url, a.id, { endBackDays: 4 });
    await note("MR-C", a, "DEATH");
  } else skip("MR-C");

  // MR-D: an injury admission from an emergency case marked MLC, discharged yesterday.
  if (todo("MR-D")) {
    const a = await admit("MR-D", { deposit: 10_000 });
    const labItemId = await labReleased("MR-D", a);
    await roundNote("MR-D", a, "Head injury with a scalp wound: alert, no vomiting, the wound dressed.", "Observe for 48 hours; the police have been informed; review before discharge.");
    await discharge("MR-D", a, "Head injury with a scalp wound after a road traffic collision", "Admitted after a motorcycle collision with a lacerated scalp wound and a left forearm injury; observed for two days without any deterioration; the wound was dressed.");
    await plantPast(url, a.id, { arrivalBackDays: 3, endBackDays: 1 });
    await note("MR-D", a, "DISCHARGED", labItemId);
  } else skip("MR-D");

  // MR-E, MR-F and MR-G: a LAMA 5, 6 and 30 days ago.
  for (const [key, days, withLab] of [["MR-E", 5, true], ["MR-F", 6, false], ["MR-G", 30, false]]) {
    if (!todo(key)) {
      skip(key);
      continue;
    }
    const a = await admit(key, { deposit: 500_000 });
    await plantPast(url, a.id, { arrivalBackDays: days + 1 });
    const labItemId = withLab ? await labReleased(key, a) : null;
    await roundNote(key, a, "Responding slowly to treatment; the family is worried about the stay.", "Continue the antibiotics and review again in the evening.");
    await lama(key, a, new Date(Date.now() - days * DAY));
    await plantPast(url, a.id, { endBackDays: days });
    await note(key, a, "LAMA", labItemId);
  }

  void today;
  return { skipped: false, cases };
}
