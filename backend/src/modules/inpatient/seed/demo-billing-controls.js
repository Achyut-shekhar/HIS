// The billing controls cases of slice 28 (E11): the approval limits (BL1, written by the migration and only checked here), CN-A to CN-D (inpatient concessions), IB-A (an interim bill
// made by the system on day 7), NB-A (Not billed) and LIM-A (an approval limit change waiting for the medical superintendent). Only the demo seed (src/demo-seed.js) calls this, after
// the billing and insurance cases. Six new synthetic patients (their admission requests come from the OPD seed, found here by note) are admitted through the real services into six
// new general beds (M-46 to M-51); the concessions, the limit change and the interim bill go through the real services too. What the live rules allow only "now" (the arrival in
// the ward, the ledger rows for a stay's charges and the taking back of a charge) is planted as the database owner (env.MIGRATION_DATABASE_URL); without it the seed skips with a
// reason. Nothing of any earlier case is touched. Re-runs add nothing: each case is found by the state of its request, the limit change by its reason.
//
//   CN-A   a cash admission in the ward with a concession of 12,000 rupees waiting for the billing head (within the 25,000 limit of an admission).
//   CN-B   a cash admission with a concession of 40,000 rupees waiting; it is above the billing head's limit, so the medical superintendent decides.
//   CN-C   a cash admission whose final bill was made, then a concession was approved: the bill reads "Not current".
//   CN-D   an insurer admission at the final approval, with a concession on the patient's part (approved).
//   IB-A   an admission on day 7 of its stay with an interim bill made by the system.
//   NB-A   a lab test done whose charge was taken back (Not billed, "Done, charge taken back") and an ECG with no price for 3 days (waiting too long).
//   LIM-A  a change to the billing head's concession limit, proposed by the billing head and waiting for the medical superintendent.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { eligibilityRequest, caseEventRequest } from "@his/shared/contracts/insurance";
import { addDays, hospitalDate } from "@his/shared/dates";
import {
  INSURANCE_STEP_SCOPE,
  CONCESSION_SCOPE,
  IP_BILL_SCOPE,
  LIMIT_CHANGE_SCOPE,
  concessionsOf,
  createDemoInsuranceApprovals,
  currentSession,
  makeIpBill,
  makeSystemInterim,
  openSession,
  proposeConcession,
  proposeLimitChange,
  DEPOSIT_SCOPE,
  takeDeposit,
  recordInsuranceStep,
  saveInsuranceEligibility,
} from "#modules/billing/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { actorFromAuth } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { ALLOT_SCOPE, CONSENT_SCOPE, ESTIMATE_SCOPE, RECEIVE_SCOPE, START_SCOPE, allotBed, receivePatient, recordConsent, recordEstimate, startAdmission } from "../features/admissions/admissions.service.js";
import { dischargeFactsForBilling } from "../features/discharge/discharge.billing-facts.js";
import { ADVICE_SCOPE, CLEARANCE_SCOPE, SUMMARY_SCOPE, adviseDischarge, recordNursingClearance, recordPharmacyClearance, signSummary, startSummary } from "../features/discharge/discharge.service.js";
import { PLACE_ORDERS_SCOPE, placeOrders } from "../features/ip-orders/ip-orders.service.js";
import { ALLERGY_REVIEW_SCOPE, reviewAllergies } from "../features/rounds/rounds.service.js";
import { plant, sectionsOf } from "./demo-billing-insurance.js";
import { DEMO_CONTROL_REQUESTS } from "./demo-requests.js";
import { ensureBeds } from "./seed-reference.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const USERS = { desk: "manoj.rautela", cashier: "rohit.bisht", head: "sunita.pant", exec: "amit.thapa", nurse: "pushpa.bisht", pharmacist: "neha.negi", anil: "anil.joshi" };
const KEYS = DEMO_CONTROL_REQUESTS.map((r) => r.key);
/** The beds of the six cases, in the order of the keys (slice 27 uses M-36 to M-45). */
const BEDS = Array.from({ length: KEYS.length }, (_, i) => `M-${46 + i}`);
const HOUR = 3_600_000;
const now = () => new Date();
const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
const PANEL_OF = Object.freeze({ "CN-D": "INS-HIMGIRI" });
const ORDER_CODES = ["LAB-CBC", "LAB-CRP", "LAB-LFT", "PROC-ECG", "PROC-NEBULISE", "PROC-DRESSING"];
/** LIM-A, found again by its reason. */
const LIM_REASON = "Admissions with long stays and heavy bills are now common; the billing head asks for a higher limit for concessions on one admission";
const LIM_MAX_PAISE = 5_000_000;

/** Seeds the cases. Returns { skipped: true, reason } or { skipped: false, limits, limitChange, cases: [{ key, skipped, reason? | admissionId, admissionNo, ... }] }. */
export async function seedDemoBillingControls(prisma, { env = {}, opd, wardLab = null } = {}) {
  if (!opd) throw new TypeError("seedDemoBillingControls needs the opd functions: seedDemoBillingControls(prisma, { opd })");
  try {
    return await run(prisma, { env, opd, wardLab });
  } catch (err) {
    if (err?.code && err?.extra) throw new Error(`seedDemoBillingControls stopped: ${err.status} ${err.code} ${err.title} ${JSON.stringify(err.extra.errors ?? err.extra.reasons ?? [])}`, { cause: err });
    throw err;
  }
}

/** Rows of a stay's charges, as the owner: the ledger of an admission is only ever written by the services of every source (a visit, an order, a census line), which is slow to stage. */
async function plantCharge(url, admissionId, paise, description) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  try {
    await owner.query("ALTER TABLE charge DISABLE TRIGGER charge_guard");
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await owner.query(
      `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, price_list_id, amount_paise, quantity, service_date, description)
       SELECT a.patient_id, a.encounter_id, 'OT_ITEM_USE', $2::uuid, 'CHARGE', e.price_list_id, $3::bigint, 1, hospital_today(), $4
         FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1::uuid`,
      [admissionId, randomUUID(), paise, description],
    );
    await owner.query("COMMIT");
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await owner.query("ALTER TABLE charge ENABLE TRIGGER charge_guard");
    await owner.end();
  }
}

/** NB-A: the blood count's charge is taken back after its result (a REVERSAL row) and the ECG has no price for 3 days (its charge becomes an exception). */
async function plantNotBilled(url, admissionId) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  const off = [["charge", "charge_guard"], ["charge", "charge_exception_priced"], ["charge_exception", "charge_exception_guard"], ["charge_exception", "his_stamp"]];
  try {
    for (const [t, g] of off) await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER ${g}`);
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    const items = (
      await owner.query(
        `SELECT i.id::text AS id, s.code FROM clinical_order_item i JOIN billable_service s ON s.id = i.service_id JOIN admission a ON a.encounter_id = i.encounter_id
          WHERE a.id = $1::uuid AND s.code IN ('LAB-CBC', 'PROC-ECG')`,
        [admissionId],
      )
    ).rows;
    const cbc = items.find((i) => i.code === "LAB-CBC");
    const ecg = items.find((i) => i.code === "PROC-ECG");
    if (!cbc || !ecg) throw new Error("seedDemoBillingControls: the orders of NB-A are missing");
    await owner.query(
      `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, description, quantity, service_date)
       SELECT patient_id, encounter_id, source_type, source_id, 'REVERSAL', service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, description, quantity, service_date
         FROM charge WHERE source_type = 'OPD_ORDER_ITEM' AND source_id = $1::uuid AND entry_type = 'CHARGE'`,
      [cbc.id],
    );
    await owner.query(
      `INSERT INTO charge_exception (patient_id, encounter_id, source_type, source_id, service_id, doctor_staff_id, price_list_id, service_date, reason, quantity, created_at)
       SELECT patient_id, encounter_id, source_type, source_id, service_id, doctor_staff_id, price_list_id, service_date, 'NOT_IN_LIST', quantity, now() - interval '3 days'
         FROM charge WHERE source_type = 'OPD_ORDER_ITEM' AND source_id = $1::uuid AND entry_type = 'CHARGE'`,
      [ecg.id],
    );
    await owner.query("DELETE FROM charge WHERE source_type = 'OPD_ORDER_ITEM' AND source_id = $1::uuid", [ecg.id]);
    await owner.query("COMMIT");
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    for (const [t, g] of [...off].reverse()) await owner.query(`ALTER TABLE ${t} ENABLE TRIGGER ${g}`);
    await owner.end();
  }
}

async function run(prisma, { env, opd, wardLab }) {
  const url = env.MIGRATION_DATABASE_URL ?? null;
  if (!url) return { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const at0 = new Date();
  const today = hospitalDate(at0);
  const limits = (await prisma.$queryRaw`SELECT count(*)::int AS n FROM billing_approval_limit WHERE valid_to IS NULL`)[0].n;
  if (limits === 0) return { skipped: true, reason: "NO_LIMITS" };
  const found = await prisma.$queryRaw`SELECT note, id::text AS id, status::text AS status FROM admission_request WHERE note = ANY(${DEMO_CONTROL_REQUESTS.map((r) => r.note)}::text[])`;
  const requestOf = new Map(DEMO_CONTROL_REQUESTS.map((r) => [r.key, found.find((f) => f.note === r.note) ?? null]));
  const todo = (key) => requestOf.get(key)?.status === "REQUESTED";
  const [pendingLimit] = await prisma.$queryRaw`SELECT 1 AS one FROM billing_limit_change WHERE reason = ${LIM_REASON}`;
  const limitTodo = !pendingLimit;
  if (!KEYS.some(todo) && !limitTodo) return { skipped: true, reason: "ALREADY_THERE", limits };
  if (KEYS.some(todo) && !wardLab) throw new Error("seedDemoBillingControls: the lab seed is needed to release the blood counts");

  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: "NO_DEMO_USER" };
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at0));
    people[key] = { userId: u.id, staffId: u.staffId, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms, permissions: perms }, permissions: perms };
  }
  const actorOf = (who) => actorFromAuth({ userId: who.userId, sessionId: null, permissions: who.permissions, reauthAt: at0, authenticatedAt: at0 });
  const approvals = createDemoInsuranceApprovals();
  const decide = async (who, requestId) => {
    const row = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: requestId }, select: { payloadHash: true } });
    await approvals.decide({ prisma, actor: actorOf(who), id: requestId, action: "approve", expectedPayloadHash: row.payloadHash, now: now() });
  };

  // LIM-A: the billing head proposes a higher concession limit for himself; the medical superintendent decides.
  let limitChange = { skipped: true, reason: "ALREADY_THERE" };
  if (limitTodo) {
    const body = { roleCode: "billing_head", scope: "CONCESSION", maxPaise: LIM_MAX_PAISE, reason: LIM_REASON };
    const out = await proposeLimitChange({ prisma, ctx: people.head.ctx, idem: idem(LIMIT_CHANGE_SCOPE, body), approvals, body });
    limitChange = { skipped: false, approvalRequestId: out.approvalRequestId };
  }
  if (!KEYS.some(todo)) return { skipped: false, limits, limitChange, cases: KEYS.map((key) => ({ key, skipped: true, reason: requestOf.get(key) ? "ALREADY_THERE" : "NO_REQUEST" })) };

  const medUnit = await prisma.unit.findUnique({ where: { code: "WARD-MED" }, select: { id: true } });
  const services = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM billable_service WHERE code = ANY(${ORDER_CODES}::text[]) AND active`).map((s) => [s.code, s.id]));
  const lists = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM price_list WHERE active`).map((l) => [l.code, l.id]));
  if (!medUnit || services.size < ORDER_CODES.length) return { skipped: true, reason: "NO_WARD_OR_SERVICES", limits, limitChange };
  if (!lists.has("INS-HIMGIRI")) return { skipped: true, reason: "NO_PANELS", limits, limitChange };
  await ensureBeds(prisma, [{ unitId: medUnit.id, bedClass: "GENERAL", codes: BEDS }]);
  const free = await prisma.$queryRaw`SELECT b.id::text AS id, b.code FROM bed b WHERE b.code = ANY(${BEDS}::text[]) AND b.state = 'VACANT_CLEAN' AND b.active ORDER BY b.code`;
  if (free.length < BEDS.length) return { skipped: true, reason: "NO_FREE_BEDS", limits, limitChange };
  const bedOf = (key) => free[KEYS.indexOf(key)];

  if (!(await currentSession(prisma, people.cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: people.cashier.ctx, idem: idem("billing.cashier_session_open", body), body, today });
  }

  const common = (who) => ({ prisma, ctx: who.ctx, caller: who.caller, now: now(), today: hospitalDate(now()) });
  const admissionVersion = async (id) => (await prisma.$queryRaw`SELECT version FROM admission WHERE id = ${id}::uuid`)[0].version;
  const billCaller = { permissions: people.exec.permissions, staffId: people.exec.staffId, userId: people.exec.userId };

  const admit = async (key) => {
    const panel = PANEL_OF[key] ?? null;
    const body = {
      admissionRequestId: requestOf.get(key).id,
      payer: panel ? { kind: "PANEL", priceListId: lists.get(panel), reference: `POL-${8100 + KEYS.indexOf(key) * 41}` } : null,
      departmentId: null,
      consultantStaffId: null,
    };
    const a = (await startAdmission({ ...common(people.desk), idem: idem(START_SCOPE, body), body })).admission;
    a.key = key;
    const est = { bedClass: "GENERAL", expectedDays: 3, extras: [] };
    await recordEstimate({ ...common(people.desk), idem: idem(ESTIMATE_SCOPE, { id: a.id, ...est }), id: a.id, body: est });
    if (!panel) {
      // a cash stay takes the minimum deposit before the bed
      const dep = { admissionId: a.id, amountPaise: 500_000, mode: "CASH", reference: null };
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
  const order = async (a, codes, { release = true } = {}) => {
    await review(a);
    const [{ encounterId }] = await prisma.$queryRaw`SELECT encounter_id::text AS "encounterId" FROM admission WHERE id = ${a.id}::uuid`;
    const body = { items: codes.map((code) => ({ serviceId: services.get(code), priority: "ROUTINE", note: null })) };
    const res = await placeOrders({ prisma, ctx: people.anil.ctx, idem: idem(PLACE_ORDERS_SCOPE, { id: a.id, ...body }), caller: people.anil.caller, id: a.id, body, now: now(), opd });
    const labs = res.orders.items.filter((i) => i.service.code === "LAB-CBC");
    if (release && labs.length > 0) await wardLab(prisma, { now: () => now(), items: labs.map((i) => ({ admissionId: a.id, encounterId, code: i.service.code, itemId: i.id, version: i.version, plan: "RELEASE" })) });
  };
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
  /** A concession proposed by the billing executive; returns the request id. */
  const propose = async (a, amountPaise, reasonCode = "FINANCIAL_HARDSHIP") => {
    const body = { amountPaise, reasonCode, note: null };
    const out = await proposeConcession({ prisma, ctx: people.exec.ctx, idem: idem(CONCESSION_SCOPE, { admissionId: a.id, ...body }), approvals, admissionId: a.id, body });
    return out.approvalRequestId;
  };
  const caseOf = async (a) => (await prisma.$queryRaw`SELECT id::text AS id, version, price_list_id::text AS "priceListId" FROM ins_case WHERE admission_id = ${a.id}::uuid AND status <> 'CANCELLED'`)[0];
  const step = async (a, body) => {
    const c = await caseOf(a);
    const parsed = caseEventRequest.parse({ ...body, version: c.version });
    await recordInsuranceStep({ prisma, ctx: people.exec.ctx, caller: billCaller, idem: idem(INSURANCE_STEP_SCOPE, { caseId: c.id, ...parsed }), id: c.id, body: parsed, now: now() });
  };

  const cases = [];
  const note = async (key, a, extra = {}) => {
    const [row] = await prisma.$queryRaw`SELECT a.status::text AS status, a.admission_no AS "admissionNo", a.id::text AS "admissionId" FROM admission a WHERE a.id = ${a.id}::uuid`;
    cases.push({ key, skipped: false, ...row, ...extra });
  };
  const skip = (key) => cases.push({ key, skipped: true, reason: requestOf.get(key) ? "ALREADY_THERE" : "NO_REQUEST" });

  // CN-A: 30,000 rupees of charges, a concession of 12,000 waiting for the billing head.
  if (todo("CN-A")) {
    const a = await admit("CN-A");
    await plantCharge(url, a.id, 3_000_000, "Ward charges for the stay");
    const requestId = await propose(a, 1_200_000);
    await plant(url, { admissionId: a.id, arrivalBackHours: 30 });
    await note("CN-A", a, { approvalRequestId: requestId });
  } else skip("CN-A");

  // CN-B: 60,000 rupees of charges, a concession of 40,000 waiting: above the billing head's limit.
  if (todo("CN-B")) {
    const a = await admit("CN-B");
    await plantCharge(url, a.id, 6_000_000, "Ward charges for the stay");
    const requestId = await propose(a, 4_000_000, "MANAGEMENT");
    await plant(url, { admissionId: a.id, arrivalBackHours: 52 });
    await note("CN-B", a, { approvalRequestId: requestId });
  } else skip("CN-B");

  // CN-C: the final bill made, then a concession approved: the bill is not current.
  if (todo("CN-C")) {
    const a = await admit("CN-C");
    await plantCharge(url, a.id, 2_000_000, "Ward charges for the stay");
    await readyToBill(a, "Acute gastroenteritis with dehydration", "Admitted with vomiting and loose motions; fluids and antibiotics; recovered on the second day.");
    await finalBill(a);
    const requestId = await propose(a, 300_000);
    await decide(people.head, requestId);
    await plant(url, { admissionId: a.id, arrivalBackHours: 40 });
    await note("CN-C", a, { approvalRequestId: requestId });
  } else skip("CN-C");

  // CN-D: an insurer stay at the final approval; a concession on the patient's part, approved by the billing head.
  if (todo("CN-D")) {
    const a = await admit("CN-D");
    const c = await caseOf(a);
    const [p] = await prisma.$queryRaw`SELECT p.full_name AS name FROM patient p JOIN admission x ON x.patient_id = p.id WHERE x.id = ${a.id}::uuid`;
    const elig = eligibilityRequest.parse({
      version: c.version,
      payerId: c.priceListId,
      policyNumber: `HG-2026-${4700 + KEYS.indexOf("CN-D")}`,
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
    await saveInsuranceEligibility({ prisma, ctx: people.exec.ctx, caller: billCaller, id: c.id, body: elig, now: now() });
    await step(a, {
      kind: "PREAUTH_SENT",
      occurredAt: ago(30),
      requestedPaise: 5_000_000,
      provisionalDiagnosis: "Lower respiratory tract infection",
      diagnosisCode: "J18.9",
      plannedTreatment: "Intravenous antibiotics, oxygen as needed and daily review",
      expectedDays: 3,
      reference: `PA/2026/${3300 + KEYS.indexOf("CN-D")}`,
      howSent: "PORTAL",
      documents: ["PREAUTH_FORM", "ID_AND_CARD_COPIES", "ESTIMATE"],
    });
    await step(a, { kind: "APPROVED", occurredAt: ago(26), approvedPaise: 3_000_000, reference: `AP/2026/${5400 + KEYS.indexOf("CN-D")}` });
    await order(a, ["LAB-CBC", "PROC-ECG", "PROC-NEBULISE"]);
    await plantCharge(url, a.id, 4_000_000, "Ward charges for the stay");
    await readyToBill(a, "Community-acquired pneumonia", "Admitted with fever and a cough; treated with intravenous antibiotics and oxygen; the fever settled on the third day.");
    await finalBill(a);
    const net = Number((await prisma.$queryRaw`SELECT admission_net_charges_paise(${a.id}::uuid)::text AS net`)[0].net);
    const approvedPaise = Math.floor((net * 3) / 4);
    const nonPayablePaise = Math.floor(net / 20);
    await step(a, { kind: "FINAL_SENT", occurredAt: ago(3), reference: null, howSent: "PORTAL", documents: ["DISCHARGE_SUMMARY", "LAB_REPORTS"] });
    await step(a, {
      kind: "FINAL_RECEIVED",
      occurredAt: ago(1),
      approvedPaise,
      reference: `FA/2026/${6500 + KEYS.indexOf("CN-D")}`,
      coPayPaise: net - approvedPaise - nonPayablePaise,
      nonPayablePaise,
      note: null,
    });
    const { position } = await concessionsOf({ prisma, caller: billCaller, admissionId: a.id });
    const amount = Math.max(100, Math.floor(position.patientPaysPaise / 2 / 100) * 100);
    const requestId = await propose(a, amount);
    await decide(people.head, requestId);
    await plant(url, { admissionId: a.id, caseId: c.id, arrivalBackHours: 40, events: { ELIGIBILITY: 32 }, statusSinceFrom: "FINAL_RECEIVED" });
    await note("CN-D", a, { approvalRequestId: requestId, concessionPaise: amount });
  } else skip("CN-D");

  // IB-A: day 7 of the stay (the arrival 6 days back) and the interim bill made by the system as the daily job makes it.
  if (todo("IB-A")) {
    const a = await admit("IB-A");
    await plantCharge(url, a.id, 1_800_000, "Ward charges for the stay");
    await plant(url, { admissionId: a.id, arrivalBackHours: 6 * 24 });
    const [{ days }] = await prisma.$queryRaw`SELECT interim_every_days AS days FROM billing_setting`;
    const out = await withTx(prisma, { userId: SYSTEM_USER_ID, sessionId: null, requestId: null }, (tx) => makeSystemInterim(tx, { admissionId: a.id, runDate: today, everyDays: days, now: now() }));
    await note("IB-A", a, { interimMade: out.made, ...(out.made ? { dayNumber: out.dayNumber } : { reason: out.reason }) });
  } else skip("IB-A");

  // NB-A: a blood count done and its charge taken back (Not billed, tab 2); an ECG with no price for 3 days (tab 3).
  if (todo("NB-A")) {
    const a = await admit("NB-A");
    await order(a, ["LAB-CBC", "PROC-ECG"]);
    await plantNotBilled(url, a.id);
    await plant(url, { admissionId: a.id, arrivalBackHours: 76 });
    await note("NB-A", a);
  } else skip("NB-A");

  return { skipped: false, limits, limitChange, cases };
}
