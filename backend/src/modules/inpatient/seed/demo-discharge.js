// The planned-discharge cases DC-A to DC-F for his_dev (slice 24, D14). Only the demo seed (src/demo-seed.js) calls this, after the ICU cases. Six new synthetic
// patients (their admission requests come from the OPD seed, found here by note) are admitted through the real services as the people the workflow names, into the
// free general beds; nothing of N1 to N10, R6, E or the OT and ICU cases is touched. Every case is made in one run; a second run adds nothing (the requests are no
// longer waiting) and a run with too few free beds, patients or demo users skips with a reason. Everything is done "now": nothing is planted in the past.
//
//   DC-A  advised; the summary drafted by the resident (not signed); the nursing clearance recorded, the pharmacy's not.
//   DC-B  cash, deposit waived to a token amount; everything up to the final bill with an amount due; the settlement and the gate pass are still to do.
//   DC-C  as DC-B, then settled in cash, the gate pass issued, "Patient left" recorded: the stay ended, the bed to clean, then cleaned by housekeeping.
//   DC-D  advised; the final bill refused (a test still to collect, with the clearances and summary done).
//   DC-E  a TPA patient: the final bill made, a "Payer will pay" discharge credit proposed and waiting for the billing head.
//   DC-F  cash: a deposit larger than the bill; the final bill made and the refund of the rest requested (a request per deposit receipt, waiting for the billing head).
// The lab's release of the blood counts is the lab seed's (passed in as `wardLab`), the OPD services come in as `opd`: the same as the other ward seeds.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import {
  CREDIT_SCOPE,
  DEPOSIT_SCOPE,
  IP_BILL_SCOPE,
  REFUND_REQUEST_SCOPE,
  SETTLEMENT_SCOPE,
  collectSettlement,
  createDemoMoneyApprovals,
  currentSession,
  dischargeCreditKind,
  makeIpBill,
  openSession,
  proposeCredit,
  requestRefund,
  takeDeposit,
} from "#modules/billing/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { actorFromAuth } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { ALLOT_SCOPE, CONSENT_SCOPE, ESTIMATE_SCOPE, RECEIVE_SCOPE, START_SCOPE, allotBed, receivePatient, recordConsent, recordEstimate, startAdmission } from "../features/admissions/admissions.service.js";
import { cleaningDone, startCleaning } from "../features/beds/beds.service.js";
import { depositWaiverKind } from "../features/deposit-waivers/deposit-waiver.kind.js";
import { WAIVER_SCOPE, proposeWaiver } from "../features/deposit-waivers/deposit-waivers.service.js";
import { ADVICE_SCOPE, CLEARANCE_SCOPE, SUMMARY_SCOPE, adviseDischarge, recordNursingClearance, recordPharmacyClearance, signSummary, startSummary } from "../features/discharge/discharge.service.js";
import { dischargeFactsForBilling } from "../features/discharge/discharge.billing-facts.js";
import { GATE_PASS_SCOPE, issueGatePass, recordDeparture } from "../features/discharge/departure.service.js";
import { PLACE_ORDERS_SCOPE, placeOrders } from "../features/ip-orders/ip-orders.service.js";
import { ALLERGY_REVIEW_SCOPE, reviewAllergies } from "../features/rounds/rounds.service.js";
import { DEMO_DISCHARGE_REQUESTS } from "./demo-requests.js";
import { ensureBeds } from "./seed-reference.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const USERS = {
  desk: "manoj.rautela", cashier: "rohit.bisht", head: "sunita.pant", exec: "amit.thapa", nurse: "pushpa.bisht", housekeeper: "dharmendra.negi",
  pharmacist: "neha.negi", "EMP-1003": "anil.joshi", "EMP-1012": "priya.semwal", "EMP-1013": "rajesh.nautiyal",
};
const ROOMS = ["M-05", "M-06", "O-03", "O-04", "O-05", "O-06"];
/** Two spare general beds of the Medicine ward, added only when a his_dev seeded by an older version holds one of ROOMS (reserved or occupied by an earlier seed) and fewer than six are free. */
const SPARE_ROOMS = ["M-60", "M-61"];

const typed = (diagnosis, course) => ({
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

/** Seeds the six cases. Returns { skipped: true, reason } or { skipped: false, cases: [{ key, admissionNo, status }] }. */
export async function seedDemoDischarge(prisma, { now = () => new Date(), opd, wardLab = null } = {}) {
  if (!opd) throw new TypeError("seedDemoDischarge needs the opd functions: seedDemoDischarge(prisma, { opd })");
  try {
    return await run(prisma, { now, opd, wardLab });
  } catch (err) {
    if (err?.code && err?.extra) throw new Error(`seedDemoDischarge stopped: ${err.status} ${err.code} ${err.title} ${JSON.stringify(err.extra.errors ?? err.extra.reasons ?? [])}`, { cause: err });
    throw err;
  }
}

async function run(prisma, { now, opd, wardLab }) {
  const at = now();
  const today = hospitalDate(at);
  const found = await prisma.$queryRaw`SELECT note, id::text AS id, status::text AS status FROM admission_request WHERE note = ANY(${DEMO_DISCHARGE_REQUESTS.map((r) => r.note)}::text[])`;
  if (found.length < DEMO_DISCHARGE_REQUESTS.length) return { skipped: true, reason: "NO_REQUESTS" };
  if (found.every((r) => r.status !== "REQUESTED")) return { skipped: true, reason: "ALREADY_THERE" };
  if (found.some((r) => r.status !== "REQUESTED")) return { skipped: true, reason: "PARTLY_THERE" };
  const requestOf = Object.fromEntries(DEMO_DISCHARGE_REQUESTS.map((r) => [r.key, found.find((f) => f.note === r.note).id]));

  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: "NO_DEMO_USER" };
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at));
    people[key] = { userId: u.id, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms }, permissions: perms };
  }
  // A corporate panel: an insurer or TPA admission has an insurance case and takes Payer will pay only from it (slice 27), which DC-E does not have.
  const tpa = await prisma.priceList.findUnique({ where: { code: "CORP-RAJPUR" }, select: { id: true } });
  const freeBeds = (codes) => prisma.$queryRaw`
    SELECT b.id::text AS id, b.code, b.version FROM bed b JOIN bed_class c ON c.id = b.bed_class_id
     WHERE b.code = ANY(${codes}::text[]) AND b.state = 'VACANT_CLEAN' AND b.active AND c.code = 'GENERAL'
     ORDER BY b.code`;
  let free = await freeBeds(ROOMS);
  if (tpa && free.length < DEMO_DISCHARGE_REQUESTS.length) {
    const medUnit = await prisma.unit.findUnique({ where: { code: "WARD-MED" }, select: { id: true } });
    if (medUnit) {
      await ensureBeds(prisma, [{ unitId: medUnit.id, bedClass: "GENERAL", codes: SPARE_ROOMS }]);
      free = [...free, ...(await freeBeds(SPARE_ROOMS))];
    }
  }
  if (!tpa || free.length < DEMO_DISCHARGE_REQUESTS.length) return { skipped: true, reason: "NO_FREE_BEDS" };
  const labCodes = ["LAB-CBC", "LAB-CRP"];
  const services = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM billable_service WHERE code = ANY(${labCodes}::text[])`).map((s) => [s.code, s.id]));
  if (services.size < labCodes.length) return { skipped: true, reason: "NO_LAB_SERVICES" };

  const actorOf = (who) => actorFromAuth({ userId: who.userId, sessionId: null, permissions: who.permissions, reauthAt: at, authenticatedAt: at });
  const approvals = createDemoMoneyApprovals();
  approvals.registerKind(depositWaiverKind);
  approvals.registerKind(dischargeCreditKind);
  if (!(await currentSession(prisma, people.cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: people.cashier.ctx, idem: idem("billing.cashier_session_open", body), body, today });
  }

  const common = (who) => ({ prisma, ctx: who.ctx, caller: who.caller, now: at, today });
  const admissionVersion = async (id) => (await prisma.$queryRaw`SELECT version FROM admission WHERE id = ${id}::uuid`)[0].version;
  const consultantOf = (key) => people[DEMO_DISCHARGE_REQUESTS.find((r) => r.key === key).consultant];

  const admit = async (key, bed, { panel = false, deposit = 0, waive = false } = {}) => {
    const body = { admissionRequestId: requestOf[key], payer: panel ? { kind: "PANEL", priceListId: tpa.id, reference: "POL-5530" } : null, departmentId: null, consultantStaffId: null };
    const a = (await startAdmission({ ...common(people.desk), idem: idem(START_SCOPE, body), body })).admission;
    const est = { bedClass: "GENERAL", expectedDays: 3, extras: [] };
    await recordEstimate({ ...common(people.desk), idem: idem(ESTIMATE_SCOPE, { id: a.id, ...est }), id: a.id, body: est });
    if (deposit > 0) {
      const dep = { admissionId: a.id, amountPaise: deposit, mode: "CASH", reference: null };
      await takeDeposit({ prisma, ctx: people.cashier.ctx, idem: idem(DEPOSIT_SCOPE, dep), body: dep, today });
    }
    if (waive) {
      const w = { version: await admissionVersion(a.id), reason: "The family will pay the rest at discharge; the patient is a known patient of the hospital" };
      const out = await proposeWaiver({ ...common(people.desk), idem: idem(WAIVER_SCOPE, { id: a.id, ...w }), approvals, id: a.id, body: w });
      const row = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: out.approvalId }, select: { payloadHash: true } });
      await approvals.decide({ prisma, actor: actorOf(people.head), id: out.approvalId, action: "approve", expectedPayloadHash: row.payloadHash, now: at });
    }
    const consent = { formNo: `GC-${a.admissionNo.slice(-6)}`, signer: { kind: "PATIENT" }, language: "ENGLISH", signedAt: new Date(at.getTime() - 5 * 60_000).toISOString() };
    await recordConsent({ ...common(people.desk), idem: idem(CONSENT_SCOPE, { id: a.id, ...consent }), id: a.id, body: consent });
    const allot = { bedId: bed.id, version: await admissionVersion(a.id), classDifferenceReason: null };
    await allotBed({ ...common(people.desk), idem: idem(ALLOT_SCOPE, { id: a.id, ...allot }), id: a.id, body: allot });
    const receive = {
      version: await admissionVersion(a.id),
      assessment: {
        temperature: { value: 37.2, unit: "C" }, pulse: 80, systolic: 120, diastolic: 78, respiratoryRate: 17, spo2: 98, pain: 1, consciousness: "ALERT", mobility: "INDEPENDENT", fallRisk: "LOW",
        pressureRisk: "LOW", diet: "NORMAL", dietNote: null, belongings: "One bag with clothes", identityChecked: true, allergiesReviewed: true,
      },
    };
    await receivePatient({ ...common(people.nurse), idem: idem(RECEIVE_SCOPE, { id: a.id, ...receive }), id: a.id, body: receive });
    return a;
  };

  const order = async (a, key, code) => {
    const who = consultantOf(key);
    const [{ patientId, encounterId }] = await prisma.$queryRaw`SELECT patient_id::text AS "patientId", encounter_id::text AS "encounterId" FROM admission WHERE id = ${a.id}::uuid`;
    let snap = await patientAllergySnapshot(prisma, patientId);
    if (snap.state === "UNKNOWN") snap = await recordNoneKnown({ prisma, ctx: who.ctx, patientId, body: { version: 0 } });
    const review = { listDigest: snap.listDigest };
    await reviewAllergies({ prisma, ctx: who.ctx, idem: idem(ALLERGY_REVIEW_SCOPE, { id: a.id, ...review }), caller: who.caller, id: a.id, body: review, opd });
    const body = { items: [{ serviceId: services.get(code), priority: "ROUTINE", note: null }] };
    const res = await placeOrders({ prisma, ctx: who.ctx, idem: idem(PLACE_ORDERS_SCOPE, { id: a.id, ...body }), caller: who.caller, id: a.id, body, now: at, opd });
    const item = res.orders.items.find((i) => i.service.code === code);
    return { admissionId: a.id, encounterId, code, itemId: item.id, version: item.version, plan: "RELEASE" };
  };
  const releaseAll = async (items) => {
    if (items.length === 0) return;
    if (!wardLab) throw new Error("seedDemoDischarge: the lab seed is needed to release the blood counts");
    await wardLab(prisma, { now: () => at, items });
  };

  const advise = async (a, key) => {
    const body = { expectedDepartureAt: new Date(at.getTime() + 3 * 3_600_000).toISOString(), note: null };
    await adviseDischarge({ prisma, ctx: consultantOf(key).ctx, idem: idem(ADVICE_SCOPE, { id: a.id, ...body }), caller: consultantOf(key).caller, id: a.id, body, now: at });
  };
  const draft = async (a, resident, diagnosis, course) => {
    const body = { sections: typed(diagnosis, course) };
    const out = await startSummary({ prisma, ctx: resident.ctx, idem: idem(SUMMARY_SCOPE, { id: a.id, ...body }), caller: resident.caller, id: a.id, body, now: at });
    return out.summary.head;
  };
  const sign = async (head, key) => signSummary({ prisma, ctx: consultantOf(key).ctx, caller: consultantOf(key).caller, id: head.id, body: { version: head.version }, now: at });
  const nursing = (a) => recordNursingClearance({ prisma, ctx: people.nurse.ctx, idem: idem(CLEARANCE_SCOPE, { id: a.id, kind: "NURSING" }), caller: people.nurse.caller, id: a.id });
  const pharmacy = (a) => recordPharmacyClearance({ prisma, ctx: people.pharmacist.ctx, idem: idem(CLEARANCE_SCOPE, { id: a.id, kind: "PHARMACY" }), caller: people.pharmacist.caller, id: a.id });
  const finalBill = async (a) => {
    const out = await makeIpBill({ prisma, ctx: people.head.ctx, idem: idem(`${IP_BILL_SCOPE}_final`, { admissionId: a.id }), admissionId: a.id, kind: "FINAL", now: at, facts: dischargeFactsForBilling });
    return out.billId;
  };
  const ready = async (a, key, diagnosis, course, { pharmacyToo = true } = {}) => {
    await advise(a, key);
    await sign(await draft(a, consultantOf(key), diagnosis, course), key);
    await nursing(a);
    if (pharmacyToo) await pharmacy(a);
  };

  const cases = [];
  const note = async (key, a) => {
    const [row] = await prisma.$queryRaw`SELECT status::text AS status, admission_no AS "admissionNo" FROM admission WHERE id = ${a.id}::uuid`;
    cases.push({ key, ...row });
  };
  const bedOf = (i) => free[i];

  // DC-A: advised; the summary drafted by the resident; the nursing clearance only.
  const a = await admit("DC-A", bedOf(0), { deposit: 500_000 });
  await advise(a, "DC-A");
  await draft(a, people["EMP-1012"], "Community-acquired pneumonia", "Admitted with fever and cough; treated with antibiotics and fluids; the fever settled on the third day.");
  await nursing(a);
  await note("DC-A", a);

  // DC-B: up to the final bill, an amount due.
  const b = await admit("DC-B", bedOf(1), { deposit: 10_000, waive: true });
  const bItems = [await order(b, "DC-B", "LAB-CBC")];
  await releaseAll(bItems);
  await ready(b, "DC-B", "Acute gastroenteritis with dehydration", "Admitted with loose motions and vomiting; rehydrated with fluids; eating well now.");
  await finalBill(b);
  await note("DC-B", b);

  // DC-C: settled, the gate pass issued, the patient left, the bed cleaned.
  const c = await admit("DC-C", bedOf(2), { deposit: 10_000, waive: true });
  await releaseAll([await order(c, "DC-C", "LAB-CBC")]);
  await ready(c, "DC-C", "Fracture of the forearm", "A cast was applied under local anaesthesia; the pain settled; the fingers are warm and pink.");
  const cBill = await finalBill(c);
  const due = (await prisma.$queryRaw`SELECT admission_balance_paise(${c.id}::uuid)::text AS balance`)[0].balance;
  const settle = { finalBillId: cBill, amountPaise: Number(-BigInt(due)), mode: "CASH", reference: null };
  await collectSettlement({ prisma, ctx: people.cashier.ctx, idem: idem(SETTLEMENT_SCOPE, { admissionId: c.id, ...settle }), admissionId: c.id, body: settle, now: at });
  const pass = (await issueGatePass({ prisma, ctx: people.cashier.ctx, idem: idem(GATE_PASS_SCOPE, { id: c.id, finalBillId: cBill }), caller: people.cashier.caller, id: c.id, body: { finalBillId: cBill }, now: at })).gatePass;
  const left = await recordDeparture({ prisma, ctx: people.nurse.ctx, caller: people.nurse.caller, id: c.id, body: { gatePassNumber: pass.number }, now: at });
  const bed = (await prisma.$queryRaw`SELECT version FROM bed WHERE id = ${left.bed.id}::uuid`)[0];
  await startCleaning({ ...common(people.housekeeper), id: left.bed.id, body: { version: bed.version } });
  const cleaning = (await prisma.$queryRaw`SELECT version FROM bed WHERE id = ${left.bed.id}::uuid`)[0];
  await cleaningDone({ ...common(people.housekeeper), id: left.bed.id, body: { version: cleaning.version } });
  await note("DC-C", c);

  // DC-D: the final bill is refused: a test is still to collect.
  const d = await admit("DC-D", bedOf(3), { deposit: 500_000 });
  await order(d, "DC-D", "LAB-CRP");
  await ready(d, "DC-D", "Lower respiratory tract infection", "Treated with antibiotics; the cough is settling; the blood tests are awaited.");
  await note("DC-D", d);

  // DC-E: a panel patient; the discharge credit waits for the billing head.
  const e = await admit("DC-E", bedOf(4), { panel: true });
  await releaseAll([await order(e, "DC-E", "LAB-CBC")]);
  await ready(e, "DC-E", "Pneumonia", "Treated with intravenous antibiotics; afebrile for two days; walking without breathlessness.");
  const eBill = await finalBill(e);
  const credit = { finalBillId: eBill, reason: "PAYER_WILL_PAY", payerReference: "POL-5530", note: "The panel has been informed and will settle the bill" };
  await proposeCredit({ prisma, ctx: people.exec.ctx, idem: idem(CREDIT_SCOPE, { admissionId: e.id, ...credit }), approvals, admissionId: e.id, body: credit });
  await note("DC-E", e);

  // DC-F: a deposit larger than the bill; the refund of the rest is requested.
  const f = await admit("DC-F", bedOf(5), { deposit: 500_000 });
  await releaseAll([await order(f, "DC-F", "LAB-CBC")]);
  await ready(f, "DC-F", "Fracture of the ankle", "A cast was applied; the swelling has gone down; walking with crutches.");
  const fBill = await finalBill(f);
  const refund = { finalBillId: fBill, note: "The deposit left after the bill is returned to the patient" };
  await requestRefund({ prisma, ctx: people.exec.ctx, idem: idem(REFUND_REQUEST_SCOPE, { admissionId: f.id, ...refund }), approvals, admissionId: f.id, body: refund });
  await note("DC-F", f);

  return { skipped: false, cases };
}
