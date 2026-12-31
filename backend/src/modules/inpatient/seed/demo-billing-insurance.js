// The billing and insurance cases of slice 27 (E10): PK-A and PK-B (packages), INS-A to INS-G (the cashless insurance steps, one case at each point of the road) and PAY-A (a
// cash admission with no charges yet, for Change payer). Only the demo seed (src/demo-seed.js) calls this, after the medical records cases. Ten new synthetic patients (their
// admission requests come from the OPD seed, found here by note) are admitted through the real services as the people the workflow names, into ten new general beds; the
// packages and their prices are billing/seed/demo-packages.js (run before this). What the live rules allow only "now" (the arrival in the ward, the time a stay ended, the day
// a claim was sent and the day the patient left) is planted as the database owner (env.MIGRATION_DATABASE_URL); without it the seed skips with a reason. Nothing of N1 to N10, R6,
// E, A to M, OT-A to OT-E, ICU-A to ICU-D, DC-A to DC-F, SE-A to SE-G or MR-A to MR-G is touched. Re-runs add nothing: each case is found by the state of its request.
//
//   PK-A   a cash patient, the hernia package active (price frozen), a blood count and a liver test inside it and an ECG and a dressing outside; an interim bill with the limits used.
//   PK-B   a patient on the state scheme with the fracture package proposed to the billing head and waiting.
//   INS-A  a TPA admission, eligibility checked, the pre-authorisation sent 5 hours ago, no answer yet.
//   INS-B  an insurer admission, the pre-authorisation sent and the insurer's question open.
//   INS-C  a TPA admission, approved for less than the running bill (Enhancement needed).
//   INS-D  an insurer admission, the final bill made and the final approval received: the patient's part is still to collect at the cashier.
//   INS-E  an insurer stay that ended 8 days ago, the final approval received and Payer will pay approved, the claim not sent although the insurer's 5 days are past (Upload overdue).
//   INS-F  an insurer stay that ended 46 days ago, the claim sent 45 days ago and nothing received (ageing 31 to 60 days).
//   INS-G  a TPA stay that ended 21 days ago, the claim sent 20 days ago, part paid and two deductions, a write-off of the rest waiting for the billing head.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { attachPackageRequest } from "@his/shared/contracts/packages";
import { caseEventRequest, eligibilityRequest } from "@his/shared/contracts/insurance";
import { addDays, hospitalDate } from "@his/shared/dates";
import {
  DEPOSIT_SCOPE,
  DEMO_PACKAGES,
  IP_BILL_SCOPE,
  INSURANCE_CLOSE_SCOPE,
  INSURANCE_STEP_SCOPE,
  PACKAGE_ATTACH_SCOPE,
  SETTLEMENT_SCOPE,
  closeInsuranceClaim,
  collectSettlement,
  createDemoInsuranceApprovals,
  currentSession,
  makeIpBill,
  openSession,
  proposeAttach,
  proposeCreditFromCase,
  recordInsuranceStep,
  saveInsuranceEligibility,
  setPayerRule,
  takeDeposit,
} from "#modules/billing/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { actorFromAuth } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { ALLOT_SCOPE, CONSENT_SCOPE, ESTIMATE_SCOPE, RECEIVE_SCOPE, START_SCOPE, allotBed, receivePatient, recordConsent, recordEstimate, startAdmission } from "../features/admissions/admissions.service.js";
import { dischargeFactsForBilling } from "../features/discharge/discharge.billing-facts.js";
import { ADVICE_SCOPE, CLEARANCE_SCOPE, SUMMARY_SCOPE, adviseDischarge, recordNursingClearance, recordPharmacyClearance, signSummary, startSummary } from "../features/discharge/discharge.service.js";
import { GATE_PASS_SCOPE, issueGatePass, recordDeparture } from "../features/discharge/departure.service.js";
import { PLACE_ORDERS_SCOPE, placeOrders } from "../features/ip-orders/ip-orders.service.js";
import { ALLERGY_REVIEW_SCOPE, reviewAllergies } from "../features/rounds/rounds.service.js";
import { ensureBeds } from "./seed-reference.js";
import { DEMO_INSURANCE_REQUESTS } from "./demo-requests.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const USERS = { desk: "manoj.rautela", cashier: "rohit.bisht", head: "sunita.pant", exec: "amit.thapa", nurse: "pushpa.bisht", pharmacist: "neha.negi", anil: "anil.joshi" };
const KEYS = DEMO_INSURANCE_REQUESTS.map((r) => r.key);
/** The beds of the ten cases, in the order of the keys (the medical records cases use M-29 to M-35). */
const BEDS = Array.from({ length: KEYS.length }, (_, i) => `M-${36 + i}`);
const HOUR = 3_600_000;
const now = () => new Date();
const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
/** The claim upload days of each panel (BI19): the TPA keeps the default 7, the insurer asks for 5 and the state scheme allows 15. */
const UPLOAD_DAYS = Object.freeze({ "TPA-ALAKNANDA": 7, "INS-HIMGIRI": 5, "GOVT-DAY": 15 });
const PANEL_OF = Object.freeze({ "PK-B": "GOVT-DAY", "INS-A": "TPA-ALAKNANDA", "INS-B": "INS-HIMGIRI", "INS-C": "TPA-ALAKNANDA", "INS-D": "INS-HIMGIRI", "INS-E": "INS-HIMGIRI", "INS-F": "INS-HIMGIRI", "INS-G": "TPA-ALAKNANDA" });
const ORDER_CODES = ["LAB-CBC", "LAB-CRP", "LAB-LFT", "PROC-ECG", "PROC-NEBULISE", "PROC-DRESSING"];

export const sectionsOf = (diagnosis, course) => ({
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

/** Seeds the cases. Returns { skipped: true, reason } or { skipped: false, rules: [price list codes given their upload days], cases: [{ key, skipped, reason? | admissionId, admissionNo, caseId, caseStatus }] }. */
export async function seedDemoBillingInsurance(prisma, { now: clock = () => new Date(), env = {}, opd, wardLab = null } = {}) {
  if (!opd) throw new TypeError("seedDemoBillingInsurance needs the opd functions: seedDemoBillingInsurance(prisma, { opd })");
  try {
    return await run(prisma, { clock, env, opd, wardLab });
  } catch (err) {
    if (err?.code && err?.extra) throw new Error(`seedDemoBillingInsurance stopped: ${err.status} ${err.code} ${err.title} ${JSON.stringify(err.extra.errors ?? err.extra.reasons ?? [])}`, { cause: err });
    throw err;
  }
}

/**
 * Moves a case into the past as the database owner, in one transaction with the guards of the tables moved off for the statements and on again before the commit: the arrival
 * (admission, bed stay) back by `arrivalBackHours`; the end (bed stay, end row, gate pass) back by `endBackHours`; each case step of `events` ({ KIND: hours ago }); and the
 * case's `status_since` to the time of the step `statusSinceFrom`. Only times of rows move; nothing is added or removed. Everything else (CHECKs, deferred checks, audit) stays in force.
 */
export async function plant(url, { admissionId, caseId = null, arrivalBackHours = 0, endBackHours = 0, events = {}, statusSinceFrom = null }) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  const guarded = ["admission", "bed_stay", "admission_end", "ip_end_record", "ip_gate_pass", "ins_case_event", "ins_case"];
  try {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    for (const t of guarded) await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER ${t}_guard`);
    if (arrivalBackHours > 0) {
      const back = `${arrivalBackHours} hours`;
      await owner.query("UPDATE admission SET started_at = started_at - $2::interval, allotted_at = allotted_at - $2::interval, ward_arrived_at = ward_arrived_at - $2::interval WHERE id = $1::uuid", [admissionId, back]);
      await owner.query("UPDATE bed_stay SET started_at = started_at - $2::interval WHERE admission_id = $1::uuid", [admissionId, back]);
    }
    if (endBackHours > 0) {
      const back = `${endBackHours} hours`;
      await owner.query("UPDATE bed_stay SET ended_at = ended_at - $2::interval WHERE admission_id = $1::uuid AND ended_at IS NOT NULL", [admissionId, back]);
      await owner.query("UPDATE admission_end SET ended_at = ended_at - $2::interval WHERE admission_id = $1::uuid", [admissionId, back]);
      await owner.query("UPDATE ip_end_record SET ended_at = ended_at - $2::interval WHERE admission_id = $1::uuid AND ended_at IS NOT NULL", [admissionId, back]);
      await owner.query("UPDATE ip_gate_pass SET issued_at = issued_at - $2::interval, used_at = used_at - $2::interval WHERE admission_id = $1::uuid", [admissionId, back]);
    }
    if (caseId) {
      for (const [kind, hours] of Object.entries(events)) {
        await owner.query("UPDATE ins_case_event SET occurred_at = now() - $3::interval WHERE case_id = $1::uuid AND kind = $2", [caseId, kind, `${hours} hours`]);
      }
      if (statusSinceFrom) {
        await owner.query("UPDATE ins_case SET status_since = (SELECT occurred_at FROM ins_case_event WHERE case_id = $1::uuid AND kind = $2 ORDER BY seq DESC LIMIT 1) WHERE id = $1::uuid", [caseId, statusSinceFrom]);
      }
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

async function run(prisma, { clock, env, opd, wardLab }) {
  const url = env.MIGRATION_DATABASE_URL ?? null;
  if (!url) return { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const at0 = clock();
  const today = hospitalDate(at0);
  const found = await prisma.$queryRaw`SELECT note, id::text AS id, status::text AS status FROM admission_request WHERE note = ANY(${DEMO_INSURANCE_REQUESTS.map((r) => r.note)}::text[])`;
  if (found.length === 0) return { skipped: true, reason: "NO_REQUESTS" };
  const requestOf = new Map(DEMO_INSURANCE_REQUESTS.map((r) => [r.key, found.find((f) => f.note === r.note) ?? null]));
  const todo = (key) => requestOf.get(key)?.status === "REQUESTED";
  if (!KEYS.some(todo)) return { skipped: true, reason: "ALREADY_THERE" };
  if (!wardLab) throw new Error("seedDemoBillingInsurance: the lab seed is needed to release the blood counts");

  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: "NO_DEMO_USER" };
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at0));
    people[key] = { userId: u.id, staffId: u.staffId, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms }, permissions: perms };
  }
  const medUnit = await prisma.unit.findUnique({ where: { code: "WARD-MED" }, select: { id: true } });
  const services = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM billable_service WHERE code = ANY(${ORDER_CODES}::text[]) AND active`).map((s) => [s.code, s.id]));
  const lists = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM price_list WHERE active`).map((l) => [l.code, l.id]));
  if (!medUnit || services.size < ORDER_CODES.length) return { skipped: true, reason: "NO_WARD_OR_SERVICES" };
  if (!Object.keys(UPLOAD_DAYS).every((c) => lists.has(c)) || !lists.has("CASH")) return { skipped: true, reason: "NO_PANELS" };
  const packages = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM billing_package WHERE status = 'ACTIVE'`).map((p) => [p.code, p.id]));
  if (!packages.has(DEMO_PACKAGES.HERNIA.code) || !packages.has(DEMO_PACKAGES.FRACTURE.code)) return { skipped: true, reason: "NO_PACKAGES" };

  await ensureBeds(prisma, [{ unitId: medUnit.id, bedClass: "GENERAL", codes: BEDS }]);
  const free = await prisma.$queryRaw`SELECT b.id::text AS id, b.code FROM bed b WHERE b.code = ANY(${BEDS}::text[]) AND b.state = 'VACANT_CLEAN' AND b.active ORDER BY b.code`;
  if (free.length < BEDS.length) return { skipped: true, reason: "NO_FREE_BEDS" };
  const bedOf = (key) => free[KEYS.indexOf(key)];

  const actorOf = (who) => actorFromAuth({ userId: who.userId, sessionId: null, permissions: who.permissions, reauthAt: at0, authenticatedAt: at0 });
  const approvals = createDemoInsuranceApprovals();
  const decide = async (who, requestId) => {
    const row = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: requestId }, select: { payloadHash: true } });
    await approvals.decide({ prisma, actor: actorOf(who), id: requestId, action: "approve", expectedPayloadHash: row.payloadHash, now: now() });
  };
  if (!(await currentSession(prisma, people.cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: people.cashier.ctx, idem: idem("billing.cashier_session_open", body), body, today });
  }

  // The claim upload days of each panel (BI19): set once, as the billing head.
  const rules = [];
  for (const [code, days] of Object.entries(UPLOAD_DAYS)) {
    const [have] = await prisma.$queryRaw`SELECT 1 AS one FROM ins_payer_rule WHERE price_list_id = ${lists.get(code)}::uuid`;
    if (have) continue;
    await setPayerRule({ prisma, ctx: people.head.ctx, priceListId: lists.get(code), body: { claimUploadDays: days, note: "Agreed with the payer for claims of this panel" } });
    rules.push(code);
  }

  const common = (who) => ({ prisma, ctx: who.ctx, caller: who.caller, now: now(), today: hospitalDate(now()) });
  const admissionVersion = async (id) => (await prisma.$queryRaw`SELECT version FROM admission WHERE id = ${id}::uuid`)[0].version;
  const billCaller = { permissions: people.exec.permissions, staffId: people.exec.staffId };

  const admit = async (key, { deposit = 0 } = {}) => {
    const panel = PANEL_OF[key] ?? null;
    const body = {
      admissionRequestId: requestOf.get(key).id,
      payer: panel ? { kind: "PANEL", priceListId: lists.get(panel), reference: `POL-${7000 + KEYS.indexOf(key) * 37}` } : null,
      departmentId: null,
      consultantStaffId: null,
    };
    const a = (await startAdmission({ ...common(people.desk), idem: idem(START_SCOPE, body), body })).admission;
    const est = { bedClass: "GENERAL", expectedDays: 3, extras: [] };
    await recordEstimate({ ...common(people.desk), idem: idem(ESTIMATE_SCOPE, { id: a.id, ...est }), id: a.id, body: est });
    if (deposit > 0) {
      const dep = { admissionId: a.id, amountPaise: deposit, mode: "CASH", reference: null };
      await takeDeposit({ prisma, ctx: people.cashier.ctx, idem: idem(DEPOSIT_SCOPE, dep), body: dep, today: hospitalDate(now()) });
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

  const reviewed = new Set();
  const review = async (a) => {
    if (reviewed.has(a.id)) return;
    const [{ patientId }] = await prisma.$queryRaw`SELECT patient_id::text AS "patientId" FROM admission WHERE id = ${a.id}::uuid`;
    let snap = await patientAllergySnapshot(prisma, patientId);
    if (snap.state === "UNKNOWN") snap = await recordNoneKnown({ prisma, ctx: people.anil.ctx, patientId, body: { version: 0 } });
    const body = { listDigest: snap.listDigest };
    await reviewAllergies({ prisma, ctx: people.anil.ctx, idem: idem(ALLERGY_REVIEW_SCOPE, { id: a.id, ...body }), caller: people.anil.caller, id: a.id, body, opd });
    reviewed.add(a.id);
  };
  /** The consultant's orders (each service once a day); the blood tests are collected and released by the lab, so the final bill is not held for them. */
  const order = async (a, codes) => {
    await review(a);
    const [{ encounterId }] = await prisma.$queryRaw`SELECT encounter_id::text AS "encounterId" FROM admission WHERE id = ${a.id}::uuid`;
    const body = { items: codes.map((code) => ({ serviceId: services.get(code), priority: "ROUTINE", note: null })) };
    const res = await placeOrders({ prisma, ctx: people.anil.ctx, idem: idem(PLACE_ORDERS_SCOPE, { id: a.id, ...body }), caller: people.anil.caller, id: a.id, body, now: now(), opd });
    const items = res.orders.items.filter((i) => codes.includes(i.service.code));
    const labs = items.filter((i) => i.service.code === "LAB-CBC"); // the lab seed holds a definition and values for the blood count only
    if (labs.length > 0) await wardLab(prisma, { now: () => now(), items: labs.map((i) => ({ admissionId: a.id, encounterId, code: i.service.code, itemId: i.id, version: i.version, plan: "RELEASE" })) });
  };

  // ---- the insurance desk
  const caseOf = async (a) => (await prisma.$queryRaw`SELECT id::text AS id, version, status, price_list_id::text AS "priceListId" FROM ins_case WHERE admission_id = ${a.id}::uuid AND status <> 'CANCELLED'`)[0];
  const eligibility = async (a) => {
    const c = await caseOf(a);
    const [p] = await prisma.$queryRaw`SELECT p.full_name AS name FROM patient p JOIN admission x ON x.patient_id = p.id WHERE x.id = ${a.id}::uuid`;
    const body = eligibilityRequest.parse({
      version: c.version,
      payerId: c.priceListId,
      policyNumber: `HG-2026-${4500 + KEYS.indexOf(a.key)}`,
      memberName: p.name,
      relationship: "SELF",
      policyValidUntil: addDays(today, 240),
      policyWarningAcknowledged: false,
      idProof: { type: "AADHAAR", last4: "4821" },
      sumInsuredPaise: 30_000_000,
      coPayPercent: 10,
      eligibleBedClass: "GENERAL",
      consentSignedOn: today,
    });
    await saveInsuranceEligibility({ prisma, ctx: people.exec.ctx, caller: billCaller, id: c.id, body, now: now() });
  };
  /** One step of the case, as the billing executive: the case's version is read fresh. */
  const step = async (a, body) => {
    const c = await caseOf(a);
    const parsed = caseEventRequest.parse({ ...body, version: c.version });
    await recordInsuranceStep({ prisma, ctx: people.exec.ctx, caller: billCaller, idem: idem(INSURANCE_STEP_SCOPE, { caseId: c.id, ...parsed }), id: c.id, body: parsed, now: now() });
  };
  const preauth = (a, hoursAgo, requestedPaise) =>
    step(a, {
      kind: "PREAUTH_SENT",
      occurredAt: ago(hoursAgo),
      requestedPaise,
      provisionalDiagnosis: "Lower respiratory tract infection",
      diagnosisCode: "J18.9",
      plannedTreatment: "Intravenous antibiotics, oxygen as needed and daily review",
      expectedDays: 3,
      reference: `PA/2026/${3100 + KEYS.indexOf(a.key)}`,
      howSent: "PORTAL",
      documents: ["PREAUTH_FORM", "ID_AND_CARD_COPIES", "ESTIMATE"],
    });
  const approved = (a, hoursAgo, approvedPaise) => step(a, { kind: "APPROVED", occurredAt: ago(hoursAgo), approvedPaise, reference: `AP/2026/${5200 + KEYS.indexOf(a.key)}` });

  // ---- the discharge, up to what each case needs
  const readyToBill = async (a, diagnosis, course) => {
    const advice = { expectedDepartureAt: new Date(Date.now() + 3 * HOUR).toISOString(), note: null };
    await adviseDischarge({ prisma, ctx: people.anil.ctx, idem: idem(ADVICE_SCOPE, { id: a.id, ...advice }), caller: people.anil.caller, id: a.id, body: advice, now: now() });
    const draft = { sections: sectionsOf(diagnosis, course) };
    const out = await startSummary({ prisma, ctx: people.anil.ctx, idem: idem(SUMMARY_SCOPE, { id: a.id, ...draft }), caller: people.anil.caller, id: a.id, body: draft, now: now() });
    await signSummary({ prisma, ctx: people.anil.ctx, caller: people.anil.caller, id: out.summary.head.id, body: { version: out.summary.head.version }, now: now() });
    await recordNursingClearance({ prisma, ctx: people.nurse.ctx, idem: idem(CLEARANCE_SCOPE, { id: a.id, kind: "NURSING" }), caller: people.nurse.caller, id: a.id });
    await recordPharmacyClearance({ prisma, ctx: people.pharmacist.ctx, idem: idem(CLEARANCE_SCOPE, { id: a.id, kind: "PHARMACY" }), caller: people.pharmacist.caller, id: a.id });
  };
  const finalBill = async (a) => (await makeIpBill({ prisma, ctx: people.head.ctx, idem: idem(`${IP_BILL_SCOPE}_final`, { admissionId: a.id }), admissionId: a.id, kind: "FINAL", now: now(), facts: dischargeFactsForBilling })).billId;
  const netOf = async (a) => BigInt((await prisma.$queryRaw`SELECT admission_net_charges_paise(${a.id}::uuid)::text AS net`)[0].net);
  /** The final bill sent and the payer's final approval received, for three quarters of the bill: the patient's part is the rest. */
  const finalApproval = async (a, billId, { sentHoursAgo, receivedHoursAgo }) => {
    const net = Number(await netOf(a));
    const approvedPaise = Math.floor((net * 3) / 4);
    const nonPayablePaise = Math.floor(net / 20);
    await step(a, { kind: "FINAL_SENT", occurredAt: ago(sentHoursAgo), reference: null, howSent: "PORTAL", documents: ["DISCHARGE_SUMMARY", "LAB_REPORTS"] });
    await step(a, {
      kind: "FINAL_RECEIVED",
      occurredAt: ago(receivedHoursAgo),
      approvedPaise,
      reference: `FA/2026/${6300 + KEYS.indexOf(a.key)}`,
      coPayPaise: net - approvedPaise - nonPayablePaise,
      nonPayablePaise,
      note: null,
    });
    return { net, approvedPaise, billId };
  };
  /** The patient's part collected, Payer will pay proposed from the case and approved by the billing head, the gate pass, and the patient leaving. */
  const settleAndLeave = async (a, billId) => {
    const c = await caseOf(a);
    const [{ balance, approved: approvedPaise }] = await prisma.$queryRaw`SELECT admission_balance_paise(${a.id}::uuid)::text AS balance, (SELECT final_approved_paise::text FROM ins_case WHERE id = ${c.id}::uuid) AS approved`;
    const due = Number(-BigInt(balance));
    const patientPart = due - Math.min(Number(approvedPaise), due);
    if (patientPart > 0) {
      const settle = { finalBillId: billId, amountPaise: patientPart, mode: "CASH", reference: null };
      await collectSettlement({ prisma, ctx: people.cashier.ctx, idem: idem(SETTLEMENT_SCOPE, { admissionId: a.id, ...settle }), admissionId: a.id, body: settle, now: now() });
    }
    const credit = (await proposeCreditFromCase({ prisma, ctx: people.exec.ctx, idem: idem("billing.insurance_payer_credit", { caseId: c.id, finalBillId: billId }), approvals, caseId: c.id, body: { finalBillId: billId, note: "The insurer's final approval is on the case" } })).credit;
    await decide(people.head, credit.approvalRequestId);
    const pass = (await issueGatePass({ prisma, ctx: people.cashier.ctx, idem: idem(GATE_PASS_SCOPE, { id: a.id, finalBillId: billId }), caller: people.cashier.caller, id: a.id, body: { finalBillId: billId }, now: now() })).gatePass;
    await recordDeparture({ prisma, ctx: people.nurse.ctx, caller: people.nurse.caller, id: a.id, body: { gatePassNumber: pass.number }, now: now() });
  };

  const cases = [];
  const note = async (key, a) => {
    const [row] = await prisma.$queryRaw`SELECT a.status::text AS status, a.admission_no AS "admissionNo", a.id::text AS "admissionId", (SELECT c.id::text FROM ins_case c WHERE c.admission_id = a.id AND c.status <> 'CANCELLED') AS "caseId",
                                                 (SELECT c.status FROM ins_case c WHERE c.admission_id = a.id AND c.status <> 'CANCELLED') AS "caseStatus" FROM admission a WHERE a.id = ${a.id}::uuid`;
    cases.push({ key, skipped: false, ...row });
  };
  const skip = (key) => cases.push({ key, skipped: true, reason: requestOf.get(key) ? "ALREADY_THERE" : "NO_REQUEST" });
  const start = async (key, opts) => {
    const a = await admit(key, opts);
    a.key = key;
    return a;
  };

  // PK-A: a cash patient; the hernia package attached (the billing head approves), charges inside and outside it, an interim bill with the limits used.
  if (todo("PK-A")) {
    const a = await start("PK-A", { deposit: 500_000 });
    await order(a, ["LAB-CBC", "LAB-LFT", "PROC-ECG", "PROC-DRESSING"]);
    const body = attachPackageRequest.parse({ packageId: packages.get(DEMO_PACKAGES.HERNIA.code), reason: "The family chose the hernia repair package at the counter before the operation" });
    const out = await proposeAttach({ prisma, ctx: people.exec.ctx, idem: idem(PACKAGE_ATTACH_SCOPE, { admissionId: a.id, ...body }), approvals, admissionId: a.id, body });
    await decide(people.head, out.approvalRequestId);
    await makeIpBill({ prisma, ctx: people.head.ctx, idem: idem(`${IP_BILL_SCOPE}_interim`, { admissionId: a.id }), admissionId: a.id, kind: "INTERIM", now: now(), facts: dischargeFactsForBilling });
    await note("PK-A", a);
  } else skip("PK-A");

  // PK-B: a state scheme patient; the fracture package proposed and waiting for the billing head.
  if (todo("PK-B")) {
    const a = await start("PK-B");
    const body = attachPackageRequest.parse({ packageId: packages.get(DEMO_PACKAGES.FRACTURE.code), reason: "The scheme covers the fixation as a package: attach it before the operation" });
    await proposeAttach({ prisma, ctx: people.exec.ctx, idem: idem(PACKAGE_ATTACH_SCOPE, { admissionId: a.id, ...body }), approvals, admissionId: a.id, body });
    await note("PK-B", a);
  } else skip("PK-B");

  // INS-A: eligibility, the pre-authorisation sent 5 hours ago, no answer.
  if (todo("INS-A")) {
    const a = await start("INS-A");
    await eligibility(a);
    await preauth(a, 5, 6_000_000);
    await plant(url, { admissionId: a.id, caseId: (await caseOf(a)).id, arrivalBackHours: 8, events: { ELIGIBILITY: 6 }, statusSinceFrom: "PREAUTH_SENT" });
    await note("INS-A", a);
  } else skip("INS-A");

  // INS-B: the insurer's question is open.
  if (todo("INS-B")) {
    const a = await start("INS-B");
    await eligibility(a);
    await preauth(a, 30, 5_500_000);
    await step(a, { kind: "QUERY_RECEIVED", occurredAt: ago(2), question: "Please send the record of the last treatment for the same illness and the dates of the earlier admission", reference: null });
    await plant(url, { admissionId: a.id, caseId: (await caseOf(a)).id, arrivalBackHours: 40, events: { ELIGIBILITY: 32 }, statusSinceFrom: "QUERY_RECEIVED" });
    await note("INS-B", a);
  } else skip("INS-B");

  // INS-C: approved for ₹500 while the running bill is higher (Enhancement needed).
  if (todo("INS-C")) {
    const a = await start("INS-C");
    await eligibility(a);
    await preauth(a, 30, 4_000_000);
    await approved(a, 26, 50_000);
    await order(a, ["LAB-CBC", "LAB-CRP", "PROC-ECG"]);
    await plant(url, { admissionId: a.id, caseId: (await caseOf(a)).id, arrivalBackHours: 40, events: { ELIGIBILITY: 32 }, statusSinceFrom: "APPROVED" });
    await note("INS-C", a);
  } else skip("INS-C");

  // INS-D: the final bill made and the final approval received; the patient's part is still to collect.
  if (todo("INS-D")) {
    const a = await start("INS-D");
    await eligibility(a);
    await preauth(a, 30, 5_000_000);
    await approved(a, 26, 3_000_000);
    await order(a, ["LAB-CBC", "PROC-ECG", "PROC-NEBULISE", "PROC-DRESSING"]);
    await readyToBill(a, "Community-acquired pneumonia", "Admitted with fever and a cough; treated with intravenous antibiotics and oxygen; the fever settled on the third day.");
    const billId = await finalBill(a);
    await finalApproval(a, billId, { sentHoursAgo: 3, receivedHoursAgo: 1 });
    await plant(url, { admissionId: a.id, caseId: (await caseOf(a)).id, arrivalBackHours: 40, events: { ELIGIBILITY: 32 }, statusSinceFrom: "FINAL_RECEIVED" });
    await note("INS-D", a);
  } else skip("INS-D");

  // INS-E, INS-F and INS-G: stays that ended; the claim is not sent (INS-E), sent 45 days ago (INS-F), or sent 20 days ago and part paid (INS-G).
  for (const [key, spec] of [
    ["INS-E", { arrival: 11 * 24, end: 8 * 24, events: { ELIGIBILITY: 11 * 24, PREAUTH_SENT: 11 * 24 - 2, APPROVED: 10 * 24, FINAL_SENT: 8 * 24 + 6, FINAL_RECEIVED: 8 * 24 + 3 }, since: "FINAL_RECEIVED" }],
    ["INS-F", { arrival: 51 * 24, end: 46 * 24, events: { ELIGIBILITY: 51 * 24, PREAUTH_SENT: 51 * 24 - 2, APPROVED: 50 * 24, FINAL_SENT: 46 * 24 + 6, FINAL_RECEIVED: 46 * 24 + 3, CLAIM_SUBMITTED: 45 * 24 }, since: "CLAIM_SUBMITTED" }],
    ["INS-G", { arrival: 25 * 24, end: 21 * 24, events: { ELIGIBILITY: 25 * 24, PREAUTH_SENT: 25 * 24 - 2, APPROVED: 24 * 24, FINAL_SENT: 21 * 24 + 6, FINAL_RECEIVED: 21 * 24 + 3, CLAIM_SUBMITTED: 20 * 24 }, since: "CLAIM_SUBMITTED" }],
  ]) {
    if (!todo(key)) {
      skip(key);
      continue;
    }
    const a = await start(key);
    await eligibility(a);
    await preauth(a, 30, 5_000_000);
    await approved(a, 26, 3_000_000);
    await order(a, ["LAB-CBC", "PROC-ECG", "PROC-NEBULISE", "PROC-DRESSING"]);
    await readyToBill(a, "Community-acquired pneumonia", "Admitted with fever and a cough; treated with intravenous antibiotics and oxygen; the fever settled on the third day.");
    const billId = await finalBill(a);
    await finalApproval(a, billId, { sentHoursAgo: 3, receivedHoursAgo: 1 });
    await settleAndLeave(a, billId);
    if (key !== "INS-E") {
      await step(a, { kind: "CLAIM_SUBMITTED", occurredAt: ago(0.1), claimNumber: `CL/2026/${8100 + KEYS.indexOf(key)}`, howSent: "PORTAL", documents: ["CLAIM_FORM", "DISCHARGE_SUMMARY"] });
    }
    if (key === "INS-G") {
      const c = await caseOf(a);
      const [{ credit }] = await prisma.$queryRaw`SELECT ins_case_credit_paise(${c.id}::uuid)::text AS credit`;
      const total = Number(credit);
      const received = Math.floor((total * 6) / 10);
      const first = Math.floor(total / 20);
      const second = Math.floor(total / 25);
      await step(a, { kind: "PAYMENT_RECEIVED", amountPaise: received, receivedOn: today, paymentReference: `UTR-2026-${9100 + KEYS.indexOf(key)}` });
      await step(a, { kind: "DEDUCTION", occurredAt: ago(0.1), amountPaise: first, reasonCode: "NON_PAYABLE_ITEMS", note: "Consumables the policy does not pay" });
      await step(a, { kind: "DEDUCTION", occurredAt: ago(0.1), amountPaise: second, reasonCode: "TARIFF_DIFFERENCE", note: "The payer's rate for the tests is lower than the hospital's" });
      const out = total - received - first - second;
      const now2 = await caseOf(a);
      await closeInsuranceClaim({
        prisma,
        ctx: people.exec.ctx,
        caller: billCaller,
        idem: idem(INSURANCE_CLOSE_SCOPE, { caseId: c.id, out }),
        approvals,
        id: c.id,
        body: { version: now2.version, writeOff: { amountPaise: out, reason: "The payer will not pay the rest after two reminders; the billing head is asked to write it off" } },
        now: now(),
      });
    }
    await plant(url, { admissionId: a.id, caseId: (await caseOf(a)).id, arrivalBackHours: spec.arrival, endBackHours: spec.end, events: spec.events, statusSinceFrom: spec.since });
    await note(key, a);
  }

  // PAY-A: a cash admission with no charges yet, for Change payer.
  if (todo("PAY-A")) {
    const a = await start("PAY-A", { deposit: 500_000 });
    await note("PAY-A", a);
  } else skip("PAY-A");

  void today;
  return { skipped: false, rules, cases };
}
