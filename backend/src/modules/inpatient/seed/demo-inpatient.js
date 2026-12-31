// Demo wards, beds and admissions for his_dev (slice 16, spec AD14). Only the demo seed (src/demo-seed.js) calls these.
//
//   seedDemoWards      the six ward units, the bed classes with their deposit rules (the room services come from billing's
//                      seedDemoRoomServices) and the beds. Platform data: written as the system user, like the demo departments.
//   seedDemoInpatient  the admissions, through the real services as the named people (the admission desk starts, estimates, records
//                      consent, allots and prints; the cashier takes deposits; the billing head decides a waiver or a deposit refund;
//                      the ward nurses receive and block; the doctors and the desk transfer; the housekeeping supervisor cleans).
//
// Wards: medical (8 beds), orthopaedic (6), semi-private (4), private (4), HDU (4), ICU (6). The cases, each with the person who
// makes it true:
//   N1  started, estimate given, a part deposit taken: short of the class minimum
//   N2  started, estimate given, no deposit; the desk asked for a waiver and the billing head has not decided
//   N3  a waiver approved, consent recorded, a general bed allotted: waiting for the ward nurse
//   N4  deposit met, consent recorded, a private room reserved (not yet allotted)
//   N5  a TPA patient (no deposit), consent recorded, a bed allotted: waiting for the ward nurse
//   N6  in the medical ward, wristband printed and reprinted; a transfer to a private room waits for a bed
//   N7  a TPA patient in the medical ward; a transfer to the HDU has its bed held
//   N9  in the orthopaedic ward; a transfer to a nearer bed is done (the old bed is to clean)
//   N10 started, deposit taken, then cancelled: the deposit's refund waits for the billing head
//   R6  an OPD patient (urgent, ICU) in the ICU, deposit paid by UPI
//   E   the emergency case admitted to the ICU: no deposit needed, in the ICU
// Beds: one is held for N4 (reserved), one blocked, one cleaned after being blocked (to clean, then cleaning), and the others are
// vacant or occupied. A reservation expires after four hours of the database's clock, so an expired one cannot be planted.
// Re-runs add nothing: nothing is added when any admission exists.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { createDemoMoneyApprovals, currentSession, openSession, proposeRefund, REFUND_SCOPE, takeDeposit, DEPOSIT_SCOPE } from "#modules/billing/index.js";
import { actorFromAuth } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import {
  ALLOT_SCOPE,
  CONSENT_SCOPE,
  ESTIMATE_SCOPE,
  RECEIVE_SCOPE,
  START_SCOPE,
  WRISTBAND_SCOPE,
  allotBed,
  cancelAdmission,
  printWristband,
  receivePatient,
  recordConsent,
  recordEstimate,
  reserveBed,
  startAdmission,
} from "../features/admissions/admissions.service.js";
import { blockBed, startCleaning, unblockBed } from "../features/beds/beds.service.js";
import { depositWaiverKind } from "../features/deposit-waivers/deposit-waiver.kind.js";
import { WAIVER_SCOPE, proposeWaiver } from "../features/deposit-waivers/deposit-waivers.service.js";
import { REQUEST_SCOPE, holdBed, receiveTransfer, requestTransfer } from "../features/transfers/transfers.service.js";
import { DEMO_ADMISSION_REQUESTS } from "./demo-requests.js";
import { ensureBeds, seedInpatientReference } from "./seed-reference.js";

/** The ward units: code, name, kind, department and the bed class and bed codes of each. */
export const DEMO_WARD_UNITS = Object.freeze(
  [
    { code: "WARD-MED", name: "Medical ward", kind: "WARD", departmentCode: "MEDICINE", bedClass: "GENERAL", prefix: "M", beds: 8 },
    { code: "WARD-ORTHO", name: "Orthopaedic ward", kind: "WARD", departmentCode: "ORTHOPAEDICS", bedClass: "GENERAL", prefix: "O", beds: 6 },
    { code: "WARD-SEMI", name: "Semi-private rooms", kind: "WARD", departmentCode: null, bedClass: "SEMI_PRIVATE", prefix: "S", beds: 4 },
    { code: "WARD-PRIV", name: "Private rooms", kind: "WARD", departmentCode: null, bedClass: "PRIVATE", prefix: "P", beds: 4 },
    { code: "HDU", name: "High dependency unit", kind: "ICU", departmentCode: null, bedClass: "HDU", prefix: "H", beds: 4 },
    { code: "ICU", name: "Intensive care unit", kind: "ICU", departmentCode: null, bedClass: "ICU", prefix: "I", beds: 6 },
  ].map((u) => Object.freeze(u)),
);
export const bedCodesOf = (u) => Array.from({ length: u.beds }, (_, i) => `${u.prefix}-${String(i + 1).padStart(2, "0")}`);

/** Adds the ward units (platform data). Returns the codes added. */
export async function seedDemoWardUnits(prisma) {
  const added = [];
  await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    for (const u of DEMO_WARD_UNITS) {
      const [have] = await tx.$queryRaw`SELECT 1 AS one FROM unit WHERE code = ${u.code}`;
      if (have) continue;
      const department = u.departmentCode ? await tx.department.findUnique({ where: { code: u.departmentCode }, select: { id: true } }) : null;
      if (u.departmentCode && !department) throw new Error(`seedDemoWardUnits: the department ${u.departmentCode} is missing: run the demo seed from the start`);
      await tx.unit.create({ data: { code: u.code, name: u.name, kind: u.kind, departmentId: department?.id ?? null }, select: { id: true } });
      added.push(u.code);
    }
  });
  return added;
}

/** Adds the bed classes, their deposit rules and the beds. Returns { classes, rules, beds, missingServices }. */
export async function seedDemoWards(prisma) {
  const reference = await seedInpatientReference(prisma);
  if (reference.missingServices.length > 0) throw new Error(`seedDemoWards: the room services ${reference.missingServices.join(", ")} are missing: seedDemoRoomServices runs first`);
  const units = new Map((await prisma.unit.findMany({ select: { id: true, code: true } })).map((u) => [u.code, u.id]));
  const beds = await ensureBeds(
    prisma,
    DEMO_WARD_UNITS.map((u) => {
      if (!units.has(u.code)) throw new Error(`seedDemoWards: the unit ${u.code} is missing: seedDemoWardUnits runs first`);
      return { unitId: units.get(u.code), bedClass: u.bedClass, codes: bedCodesOf(u) };
    }),
  );
  return { classes: reference.classes, rules: reference.rules, beds };
}

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

/** Seeds the admissions. Returns { skipped: true } or { skipped: false, admissions: [{ key, status, admissionNo }] }. */
export async function seedDemoInpatient(prisma, { now = () => new Date() } = {}) {
  try {
    return await run(prisma, { now });
  } catch (err) {
    // Say which step stopped the seed (codes and field names only, never a value).
    if (err?.code && err?.extra) throw new Error(`seedDemoInpatient stopped: ${err.status} ${err.code} ${err.title} ${JSON.stringify(err.extra.errors ?? [])}`, { cause: err });
    throw err;
  }
}

async function run(prisma, { now }) {
  const at = now();
  const today = hospitalDate(at);
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM admission`;
  if (n > 0) return { skipped: true };

  const people = {};
  for (const [key, username] of Object.entries({
    desk: "manoj.rautela", cashier: "rohit.bisht", head: "sunita.pant", exec: "amit.thapa", nurse1: "pushpa.bisht", nurse2: "lalita.rawat",
    housekeeper: "dharmendra.negi", priya: "priya.semwal", rajesh: "rajesh.nautiyal",
  })) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at));
    people[key] = { ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms: permissions }, permissions };
  }
  const actorOf = (who) => actorFromAuth({ userId: who.ctx.userId, sessionId: null, permissions: who.permissions, reauthAt: at, authenticatedAt: at });
  const approvals = createDemoMoneyApprovals();
  approvals.registerKind(depositWaiverKind); // the seed's own engine; the API's registry is frozen

  if (!(await currentSession(prisma, people.cashier.ctx.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: people.cashier.ctx, idem: idem("billing.cashier_session_open", body), body, today });
  }

  const tpa = await prisma.priceList.findUnique({ where: { code: "TPA-ALAKNANDA" }, select: { id: true } });
  if (!tpa) throw new Error("seedDemoInpatient: the demo panels must be seeded first");
  const beds = new Map((await prisma.bed.findMany({ select: { id: true, code: true } })).map((b) => [b.code, b.id]));
  if (beds.size < 32) throw new Error("seedDemoInpatient: the beds must be set up first (seedDemoWards)");
  const bedVersion = async (code) => (await prisma.$queryRaw`SELECT version FROM bed WHERE id = ${beds.get(code)}::uuid`)[0].version;
  const admissionVersion = async (id) => (await prisma.$queryRaw`SELECT version FROM admission WHERE id = ${id}::uuid`)[0].version;

  // The waiting requests: the ones the OPD seeds made (N1..N10), the urgent ICU one from outcomes, and the emergency case's.
  const byNote = new Map((await prisma.$queryRaw`SELECT note, id::text AS id FROM admission_request WHERE status = 'REQUESTED' AND note IS NOT NULL`).map((r) => [r.note, r.id]));
  const requestOf = {};
  for (const r of DEMO_ADMISSION_REQUESTS) {
    requestOf[r.key] = byNote.get(r.note);
    if (!requestOf[r.key]) throw new Error(`seedDemoInpatient: the admission request ${r.key} is missing (seedDemoAdmissionRequests runs first)`);
  }
  const icuRequests = await prisma.$queryRaw`
    SELECT r.id::text AS id, se.type::text AS type FROM admission_request r JOIN encounter se ON se.id = r.source_encounter_id
     WHERE r.status = 'REQUESTED' AND r.ward_type = 'ICU' ORDER BY r.requested_at`;
  requestOf.R6 = icuRequests.find((r) => r.type === "OPD")?.id;
  requestOf.E = icuRequests.find((r) => r.type === "EMERGENCY")?.id;
  if (!requestOf.R6 || !requestOf.E) throw new Error("seedDemoInpatient: the urgent ICU request and the emergency admission request must be there first");

  // ---- the steps
  const common = (who) => ({ prisma, ctx: who.ctx, caller: who.caller, now: at, today });
  const start = async (key, { panel = false } = {}) => {
    const body = { admissionRequestId: requestOf[key], payer: panel ? { kind: "PANEL", priceListId: tpa.id, reference: "POL-7741" } : null, departmentId: null, consultantStaffId: null };
    return (await startAdmission({ ...common(people.desk), idem: idem(START_SCOPE, body), body })).admission;
  };
  const estimate = async (a, bedClass, expectedDays) => {
    const body = { bedClass, expectedDays, extras: [] };
    await recordEstimate({ ...common(people.desk), idem: idem(ESTIMATE_SCOPE, { id: a.id, ...body }), id: a.id, body });
  };
  const consent = async (a) => {
    const body = { formNo: `GC-${a.admissionNo.slice(-6)}`, signer: { kind: "PATIENT" }, language: "ENGLISH", signedAt: new Date(at.getTime() - 5 * 60_000).toISOString() };
    await recordConsent({ ...common(people.desk), idem: idem(CONSENT_SCOPE, { id: a.id, ...body }), id: a.id, body });
  };
  const deposit = async (a, amountPaise, mode = "CASH", reference = null) => {
    const body = { admissionId: a.id, amountPaise, mode, reference };
    await takeDeposit({ prisma, ctx: people.cashier.ctx, idem: idem(DEPOSIT_SCOPE, body), body, today });
  };
  const allot = async (a, bedCode) => {
    const body = { bedId: beds.get(bedCode), version: await admissionVersion(a.id), classDifferenceReason: null };
    await allotBed({ ...common(people.desk), idem: idem(ALLOT_SCOPE, { id: a.id, ...body }), id: a.id, body });
  };
  const assessment = (over = {}) => ({
    temperature: { value: 37.4, unit: "C" }, pulse: 82, systolic: 118, diastolic: 76, respiratoryRate: 18, spo2: 97, pain: 2,
    consciousness: "ALERT", mobility: "ASSISTED", fallRisk: "LOW", pressureRisk: "LOW", diet: "NORMAL", dietNote: null, belongings: "One bag with clothes",
    identityChecked: true, allergiesReviewed: true, ...over,
  });
  const receive = async (nurse, a, over = {}) => {
    const body = { version: await admissionVersion(a.id), assessment: assessment(over) };
    await receivePatient({ ...common(nurse), idem: idem(RECEIVE_SCOPE, { id: a.id, ...body }), id: a.id, body });
  };
  const waiver = async (a, reason) => {
    const body = { version: await admissionVersion(a.id), reason };
    const out = await proposeWaiver({ ...common(people.desk), idem: idem(WAIVER_SCOPE, { id: a.id, ...body }), approvals, id: a.id, body });
    return out.approvalId;
  };
  const approve = async (approvalId) => {
    const row = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId }, select: { payloadHash: true } });
    await approvals.decide({ prisma, actor: actorOf(people.head), id: approvalId, action: "approve", expectedPayloadHash: row.payloadHash, now: at });
  };
  const keep = [];
  const note = async (key, a) => {
    const [row] = await prisma.$queryRaw`SELECT status::text AS status, admission_no AS "admissionNo" FROM admission WHERE id = ${a.id}::uuid`;
    keep.push({ key, status: row.status, admissionNo: row.admissionNo });
  };

  const GENERAL_MIN = 500_000;
  // N1 started, a part deposit.
  const n1 = await start("N1");
  await estimate(n1, "GENERAL", 4);
  await deposit(n1, 200_000);
  await note("N1", n1);

  // N2 started, a waiver waiting for the billing head.
  const n2 = await start("N2");
  await estimate(n2, "SEMI_PRIVATE", 3);
  await waiver(n2, "Family cannot arrange the deposit tonight; the patient is a long-standing patient of the hospital");
  await note("N2", n2);

  // N3 a waiver approved, consent, a bed allotted.
  const n3 = await start("N3");
  await estimate(n3, "GENERAL", 5);
  await deposit(n3, 100_000);
  await approve(await waiver(n3, "Deposit will be paid when the family returns from the bank on the next working day"));
  await consent(n3);
  await allot(n3, "M-03");
  await note("N3", n3);

  // N4 deposit met, consent, a private room held.
  const n4 = await start("N4");
  await estimate(n4, "PRIVATE", 3);
  await deposit(n4, 2_000_000, "UPI", "UPI/4412907781");
  await consent(n4);
  await reserveBed({ ...common(people.desk), idem: idem("inpatient.bed_reserve", { id: n4.id }), id: n4.id, body: { bedId: beds.get("P-01") } });
  await note("N4", n4);

  // N5 a TPA patient: no deposit; a bed allotted.
  const n5 = await start("N5", { panel: true });
  await estimate(n5, "GENERAL", 3);
  await consent(n5);
  await allot(n5, "M-04");
  await note("N5", n5);

  // N6 in the medical ward; the wristband printed and reprinted.
  const n6 = await start("N6");
  await estimate(n6, "GENERAL", 4);
  await deposit(n6, GENERAL_MIN);
  await consent(n6);
  await allot(n6, "M-01");
  await receive(people.nurse1, n6);
  const band = (reason) => {
    const body = { reason };
    return printWristband({ ...common(people.desk), idem: idem(WRISTBAND_SCOPE, { id: n6.id, ...body }), id: n6.id, body });
  };
  await band(null);
  await band("The band was cut by the nurse when a drip was started on the wrist");
  await note("N6", n6);

  // N7 a TPA patient in the medical ward.
  const n7 = await start("N7", { panel: true });
  await estimate(n7, "GENERAL", 6);
  await consent(n7);
  await allot(n7, "M-02");
  await receive(people.nurse1, n7, { spo2: 90, respiratoryRate: 24, pulse: 104, consciousness: "VOICE", mobility: "BEDBOUND", fallRisk: "HIGH" });
  await note("N7", n7);

  // N9 in the orthopaedic ward.
  const n9 = await start("N9");
  await estimate(n9, "GENERAL", 7);
  await deposit(n9, GENERAL_MIN, "UPI", "UPI/9027715530");
  await consent(n9);
  await allot(n9, "O-01");
  await receive(people.nurse1, n9, { mobility: "BEDBOUND", pressureRisk: "HIGH", pain: 7 });
  await note("N9", n9);

  // N10 cancelled; its deposit's refund waits for the billing head.
  const n10 = await start("N10");
  await estimate(n10, "GENERAL", 3);
  await deposit(n10, GENERAL_MIN);
  await cancelAdmission({ ...common(people.desk), id: n10.id, body: { version: await admissionVersion(n10.id), reason: "The family decided on treatment elsewhere" } });
  const receiptId = (await prisma.$queryRaw`SELECT id::text AS id FROM receipt WHERE encounter_id = (SELECT encounter_id FROM admission WHERE id = ${n10.id}::uuid) AND kind = 'DEPOSIT'`)[0].id;
  const refundBody = { depositReceiptId: receiptId, reasonCode: "OTHER", note: "Admission cancelled by the family; the deposit is returned in full" };
  await proposeRefund({ prisma, ctx: people.exec.ctx, idem: idem(REFUND_SCOPE, refundBody), approvals, actor: actorOf(people.exec), body: refundBody, today });
  await note("N10", n10);

  // R6 the urgent ICU request from OPD, deposit by UPI.
  const r6 = await start("R6");
  await estimate(r6, "ICU", 3);
  await deposit(r6, 3_000_000, "UPI", "UPI/7731880246");
  await consent(r6);
  await allot(r6, "I-01");
  await receive(people.nurse2, r6, { spo2: 88, pulse: 118, respiratoryRate: 28, consciousness: "PAIN", mobility: "BEDBOUND", diet: "NIL_BY_MOUTH" });
  await note("R6", r6);

  // E the emergency case admitted to the ICU: no deposit needed.
  const e = await start("E");
  await estimate(e, "ICU", 2);
  await consent(e);
  await allot(e, "I-02");
  await receive(people.nurse2, e, { spo2: 91, pulse: 112, consciousness: "VOICE", mobility: "BEDBOUND", diet: "NIL_BY_MOUTH" });
  await note("E", e);

  // ---- transfers
  const transfer = async (who, a, body) => {
    const out = await requestTransfer({ ...common(who), idem: idem(REQUEST_SCOPE, { id: a.id, ...body }), admissionId: a.id, body });
    return out.transfer;
  };
  const hold = async (t, bedCode) => {
    const [row] = await prisma.$queryRaw`SELECT version FROM transfer WHERE id = ${t.id}::uuid`;
    const body = { bedId: beds.get(bedCode), version: row.version, classDifferenceReason: null };
    await holdBed({ ...common(people.desk), id: t.id, body });
    return (await prisma.$queryRaw`SELECT version FROM transfer WHERE id = ${t.id}::uuid`)[0].version;
  };
  const units = new Map((await prisma.unit.findMany({ select: { id: true, code: true } })).map((u) => [u.code, u.id]));
  // N6 to a private room: a request waiting for a bed. N7 to the HDU: a bed held (a different class, so the desk gives the reason).
  await transfer(people.priya, n6, { wardType: "PRIVATE", unitId: units.get("WARD-PRIV"), reason: "The family asked for a private room", urgency: "ROUTINE" });
  const t7 = await transfer(people.priya, n7, { wardType: "HDU", unitId: units.get("HDU"), reason: "Oxygen need is rising; closer monitoring needed", urgency: "URGENT" });
  await hold(t7, "H-01");
  // N9 to a bed nearer the nursing station: done, so the old bed is left to clean.
  const t9 = await transfer(people.rajesh, n9, { wardType: "GENERAL", unitId: units.get("WARD-ORTHO"), reason: "Nearer the nursing station while on traction", urgency: "ROUTINE" });
  const v9 = await hold(t9, "O-02");
  await receiveTransfer({ ...common(people.nurse1), id: t9.id, body: { version: v9, wristbandChecked: true } });

  // ---- beds: one blocked, one blocked then released and being cleaned (O-01 is already waiting to be cleaned)
  await blockBed({ ...common(people.nurse1), id: beds.get("M-08"), body: { version: await bedVersion("M-08"), reason: "Mattress being replaced" } });
  await blockBed({ ...common(people.nurse1), id: beds.get("M-07"), body: { version: await bedVersion("M-07"), reason: "Oxygen outlet under repair" } });
  await unblockBed({ ...common(people.nurse1), id: beds.get("M-07"), body: { version: await bedVersion("M-07") } });
  await startCleaning({ ...common(people.housekeeper), id: beds.get("M-07"), body: { version: await bedVersion("M-07") } });

  return { skipped: false, admissions: keep };
}
