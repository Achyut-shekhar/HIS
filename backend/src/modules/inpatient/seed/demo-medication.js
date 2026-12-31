// Demo medicines for his_dev (slice 20, M12). Only the demo seed (src/demo-seed.js) calls this, after the ward care (seedDemoWardCare) and the demo
// stock. It works on the demo admissions in the ward (the N6, N7 and N9 cases of slice 16, found by the note of their admission request); if one is
// not IN_WARD, or any medicine order exists already, it says so and skips. Every step goes through the real services as the person the workflow names:
// the consultants order, the pharmacists (neha.negi, and rakesh.kimothi for the second check) verify and dispense, the ward nurse (pushpa.bisht)
// charts and returns. What the live rules allow only "now" (an order that began two days ago, doses charted yesterday) is planted as the database
// owner afterwards (plantMedication); without the owner connection (env.MIGRATION_DATABASE_URL) the past is skipped and the result says so.
//
//   N6 (Dr Priya Semwal, cash)   Paracetamol 500 mg four times a day, verified and dispensed; seven past doses: given on time with both scans, given
//                                late with a reason, given with the scan override "scanner not working", held (nil by mouth), refused, a missed dose
//                                closed with a reason, and the latest missed dose still open (the previous shift). Cetirizine: stopped, one return
//                                waiting for the pharmacy's check, another checked (some back on the shelf, some discarded) with its credit.
//   N7 (Dr Anil Joshi, TPA)      Ceftriaxone waiting for verification; insulin verified by
//                                the first pharmacist and waiting for the second; ondansetron STAT, verified and dispensed, due now.
//   N9 (Dr Rajesh Nautiyal)      Ibuprofen verified and dispensed; diclofenac (a recorded intolerance: an allergy override) rejected by the pharmacy (a MAJOR
//                                interaction override); heparin with a
//                                MAJOR interaction override waiting for verification; morphine for severe pain, second-checked by the second
//                                pharmacist and dispensed (a narcotic register row); paracetamol when needed, given once with its indication.
// "Due now" is the STAT dose: the regular doses are due only when the seed runs near their hours.
import { randomUUID } from "node:crypto";
import { administerMedicationRequest, checkReturnRequest, medicationReturnRequest, placeMedicationOrderRequest } from "@his/shared/contracts/medication";
import { generateSlots, slotState } from "@his/shared/medication-rules";
import { actorFromAuth, createApprovals } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { addAllergy, patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { WARD_DISPENSE_SCOPE, checkMedicationReturn, createWardDispense, highAlertCheckKind, rejectMedicationOrder, verifyMedicationOrder } from "#modules/pharmacy/index.js";
import { DEMO_ADMISSION_REQUESTS } from "./demo-requests.js";
import { ADMINISTER_SCOPE, administer } from "../features/medication/administration.service.js";
import { plantMedication } from "../features/medication/medication.plant.js";
import { PLACE_MEDICATION_ORDER_SCOPE, placeOrder, stopOrder } from "../features/medication/medication.service.js";
import * as medRepo from "../features/medication/medication.repo.js";
import { MEDICATION_RETURN_SCOPE, returnMedicines } from "../features/medication-returns/medication-returns.service.js";
import { reviewAllergies, ALLERGY_REVIEW_SCOPE } from "../features/rounds/rounds.service.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const KEYS = ["N6", "N7", "N9"];
const USERS = { nurse: "pushpa.bisht", priya: "priya.semwal", anil: "anil.joshi", rajesh: "rajesh.nautiyal", neha: "neha.negi", rakesh: "rakesh.kimothi" };
const MIN = 60_000;
const HOUR = 3_600_000;

async function findAdmissions(db) {
  const rows = await db.$queryRaw`
    SELECT a.id::text AS id, a.admission_no AS "admissionNo", a.encounter_id::text AS "encounterId", a.patient_id::text AS "patientId", p.uhid, r.note, a.status::text AS status
      FROM admission a JOIN admission_request r ON r.id = a.admission_request_id JOIN patient p ON p.id = a.patient_id
     WHERE r.note = ANY(${DEMO_ADMISSION_REQUESTS.filter((q) => KEYS.includes(q.key)).map((q) => q.note)}::text[])`;
  const byNote = new Map(rows.map((r) => [r.note, r]));
  return new Map(KEYS.map((k) => [k, byNote.get(DEMO_ADMISSION_REQUESTS.find((q) => q.key === k).note) ?? null]));
}

export async function seedDemoMedication(prisma, { now = () => new Date(), env = {}, opd } = {}) {
  if (!opd) throw new TypeError("seedDemoMedication needs the opd functions: seedDemoMedication(prisma, { opd })");
  const at = now();
  const admissions = await findAdmissions(prisma);
  if (KEYS.some((k) => admissions.get(k)?.status !== "IN_WARD")) return { skipped: true, reason: "NO_ADMISSIONS_IN_WARD" };
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM ip_med_order`;
  if (n > 0) return { skipped: true, reason: "ALREADY_THERE" };

  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: `MISSING_LOGIN_${username}` };
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at));
    people[key] = { userId: u.id, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms }, auth: { userId: u.id, staffId: u.staffId, permissions: perms, sessionId: null, reauthAt: at, authenticatedAt: at } };
  }
  const items = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM drug_item`).map((i) => [i.code, i.id]));
  const need = ["PARA-500", "CET-10", "CEFTRI-1G", "INSULIN-R", "ONDAN-4INJ", "IBU-400", "DICLO-50", "HEPARIN-5K", "MORPH-10"];
  if (need.some((c) => !items.has(c))) return { skipped: true, reason: "NO_INPATIENT_DRUGS" };
  const [stocked] = await prisma.$queryRaw`SELECT count(DISTINCT i.code)::int AS n FROM drug_batch b JOIN drug_item i ON i.id = b.item_id WHERE i.code = ANY(${need}::text[])`;
  if (stocked.n < need.length) return { skipped: true, reason: "NO_STOCK" };

  const approvals = createApprovals();
  approvals.registerKind(highAlertCheckKind);
  const ctxOf = (who) => ({ ...who.ctx });
  const body = (code, over = {}) => ({ itemId: items.get(code), dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null, allergyOverrideReason: null, doseOverrideReason: null, interactionOverrides: [], ...over });

  const a = (k) => admissions.get(k);
  /** The inpatient allergy review as the consultant: records "no known allergies" for a patient with no list, then reviews the digest. */
  const review = async (who, k) => {
    let snap = await patientAllergySnapshot(prisma, a(k).patientId);
    if (snap.state === "UNKNOWN") snap = await recordNoneKnown({ prisma, ctx: who.ctx, patientId: a(k).patientId, body: { version: 0 } });
    const b = { listDigest: snap.listDigest };
    await reviewAllergies({ prisma, ctx: who.ctx, idem: idem(ALLERGY_REVIEW_SCOPE, { id: a(k).id, ...b }), caller: who.caller, id: a(k).id, body: b, opd });
  };
  const order = async (who, k, code, over = {}) => {
    const b = placeMedicationOrderRequest.parse(body(code, over));
    const out = await placeOrder({ prisma, ctx: ctxOf(who), idem: idem(PLACE_MEDICATION_ORDER_SCOPE, { id: a(k).id, ...b }), caller: who.caller, id: a(k).id, body: b, now: at, opd });
    return out.order;
  };
  const verify = async (order) => verifyMedicationOrder({ prisma, ctx: ctxOf(people.neha), auth: people.neha.auth, orderId: order.id, body: { version: order.version }, now: at, approvals });
  const secondCheck = async (approvalId) => {
    const [row] = await prisma.$queryRaw`SELECT payload_hash AS "payloadHash" FROM approval_request WHERE id = ${approvalId}::uuid`;
    return approvals.decide({ prisma, actor: actorFromAuth(people.rakesh.auth), id: approvalId, action: "approve", note: null, expectedPayloadHash: row.payloadHash, now: at });
  };
  const dispense = async (k, lines) => {
    const b = { admissionId: a(k).id, lines: lines.map((l) => ({ batchId: null, ...l })) };
    return (await createWardDispense({ prisma, ctx: ctxOf(people.neha), idem: idem(WARD_DISPENSE_SCOPE, b), body: b, now: at })).dispense;
  };
  const chart = (orderId, b) => administer({ prisma, ctx: ctxOf(people.nurse), idem: idem(ADMINISTER_SCOPE, { id: orderId, ...b }), caller: people.nurse.caller, orderId, body: administerMedicationRequest.parse({ scheduledFor: null, administeredAt: null, ...b }), now: at });
  const giveBack = (k, b) => {
    const parsed = medicationReturnRequest.parse({ lineId: null, labelCode: null, note: null, ...b });
    return returnMedicines({ prisma, ctx: ctxOf(people.nurse), idem: idem(MEDICATION_RETURN_SCOPE, { id: a(k).id, ...parsed }), caller: people.nurse.caller, id: a(k).id, body: parsed });
  };
  const result = { skipped: false, orders: 0, planted: { skipped: true, reason: env.MIGRATION_DATABASE_URL ? "NOT_NEEDED" : "NO_OWNER_CONNECTION" } };
  const placed = (n = 1) => {
    result.orders += n;
  };

  // ---- N7 (Dr Anil Joshi)
  await review(people.anil, "N7");
  await order(people.anil, "N7", "CEFTRI-1G", { dose: 1000, route: "IV", frequency: "OD", days: 5, instructions: "First dose slowly; watch for a reaction for 30 minutes" });
  placed();
  const insulin = await order(people.anil, "N7", "INSULIN-R", { dose: 8, route: "SC", frequency: "TDS", days: 3, instructions: "Before meals; check the blood sugar first" });
  placed();
  const waiting = await verify(insulin);
  if (!waiting.approvalId) throw new Error("seedDemoMedication: the insulin order should wait for a second check");
  const ondansetron = await order(people.anil, "N7", "ONDAN-4INJ", { dose: 4, route: "IV", frequency: "STAT", days: null, instructions: "Slowly over 2 minutes" });
  placed();
  await verify(ondansetron);
  await dispense("N7", [{ orderId: ondansetron.id, quantity: 1 }]);

  // ---- N9 (Dr Rajesh Nautiyal)
  // A recorded diclofenac intolerance, so the diclofenac order below carries an allergy override (added before the allergy list is reviewed)
  await addAllergy({ prisma, ctx: people.rajesh.ctx, idem: idem("patients.allergy_add", { id: a("N9").patientId, s: "Diclofenac" }), patientId: a("N9").patientId, body: { substance: "Diclofenac", reaction: "Stomach upset", severity: "MILD" } });
  await review(people.rajesh, "N9");
  const ibuprofen = await order(people.rajesh, "N9", "IBU-400", { dose: 1, frequency: "TDS", days: 5, instructions: "After food" });
  placed();
  await verify(ibuprofen);
  await dispense("N9", [{ orderId: ibuprofen.id, quantity: 15 }]);
  const diclofenac = await order(people.rajesh, "N9", "DICLO-50", { dose: 1, frequency: "BD", days: 3, allergyOverrideReason: "Intolerance only (stomach upset); has taken it with food before", interactionOverrides: [{ otherOrderId: ibuprofen.id, reason: "Pain not controlled with ibuprofen alone" }] });
  placed();
  await rejectMedicationOrder({ prisma, ctx: ctxOf(people.neha), auth: people.neha.auth, orderId: diclofenac.id, body: { version: diclofenac.version, reason: "Two NSAIDs together: ibuprofen is already ordered. Choose one, or stop ibuprofen first." }, now: at });
  await order(people.rajesh, "N9", "HEPARIN-5K", { dose: 5000, route: "SC", frequency: "BD", days: 5, interactionOverrides: [{ otherOrderId: ibuprofen.id, reason: "Thromboprophylaxis after the fracture; platelets and bleeding watched daily" }] });
  placed();
  const morphine = await order(people.rajesh, "N9", "MORPH-10", { dose: 2, route: "IV", frequency: "SOS", days: 2, indication: "Severe pain not relieved by paracetamol", minIntervalHours: 4 });
  placed();
  const morphineWait = await verify(morphine);
  await secondCheck(morphineWait.approvalId);
  await dispense("N9", [{ orderId: morphine.id, quantity: 3 }]);
  const sos = await order(people.rajesh, "N9", "PARA-500", { dose: 1, frequency: "SOS", days: 3, indication: "Temperature above 38.5 or mild pain", minIntervalHours: 6 });
  placed();
  await verify(sos);
  const sosLine = (await dispense("N9", [{ orderId: sos.id, quantity: 6 }])).lines[0];
  await chart(sos.id, { outcome: "GIVEN", administeredAt: at.toISOString(), wristbandCode: a("N9").uhid, labelCode: sosLine.labelCode, timingReason: null });

  // ---- N6 (Dr Priya Semwal): the regular order with its past doses, and the stopped order with its returns
  await review(people.priya, "N6");
  const para = await order(people.priya, "N6", "PARA-500", { dose: 1, frequency: "QID", days: 7, instructions: "After food" });
  placed();
  await verify(para);
  const paraLine = (await dispense("N6", [{ orderId: para.id, quantity: 28 }])).lines[0];
  const cet = await order(people.priya, "N6", "CET-10", { dose: 1, frequency: "OD", days: 5 });
  placed();
  await verify(cet);
  const cetLine1 = (await dispense("N6", [{ orderId: cet.id, quantity: 3 }])).lines[0];
  const cetLine2 = (await dispense("N6", [{ orderId: cet.id, quantity: 3 }])).lines[0];
  await stopOrder({ prisma, ctx: ctxOf(people.priya), caller: people.priya.caller, orderId: cet.id, body: { version: (await versionOf(prisma, cet.id)), reason: "Symptoms resolved" }, now: at });
  await giveBack("N6", { lineId: cetLine1.id, units: 2, reason: "ORDER_STOPPED" });
  const second = await giveBack("N6", { lineId: cetLine2.id, units: 3, reason: "ORDER_STOPPED", note: "Stopped by the doctor; strip opened" });
  await checkMedicationReturn({ prisma, ctx: ctxOf(people.neha), id: second.return.id, body: checkReturnRequest.parse({ version: second.return.version, restocked: 2, discarded: 1, discardReason: "OPENED" }), now: at });

  // ---- The past (needs the owner connection): the paracetamol order began two days ago, with its doses
  const url = env.MIGRATION_DATABASE_URL;
  if (url) {
    const times = await medRepo.frequencyTimes(prisma);
    const start = new Date(at.getTime() - 50 * HOUR);
    const stop = new Date(start.getTime() + 7 * 24 * HOUR);
    const slots = generateSlots({ frequency: "QID", startAt: start.toISOString(), stopAt: stop.toISOString(), from: start.toISOString(), to: at.toISOString(), times });
    const closed = slots.filter((s) => slotState({ scheduledFor: s, frequency: "QID", now: at }) === "MISSED").reverse(); // latest first
    const ops = [{ type: "order-times", userId: people.priya.userId, orderId: para.id, startAt: start.toISOString(), stopAt: stop.toISOString(), orderedAt: new Date(start.getTime() - 5 * MIN).toISOString(), verifiedAt: new Date(start.getTime() + 10 * MIN).toISOString() }];
    const rec = (slot, minutesAfter, over) => {
      const administeredAt = new Date(Date.parse(slot) + minutesAfter * MIN).toISOString();
      ops.push({ type: "administration", userId: people.nurse.userId, orderId: para.id, scheduledFor: slot, administeredAt, recordedAt: new Date(Date.parse(administeredAt) + 3 * MIN).toISOString(), ...over });
    };
    const scans = { lineId: paraLine.id, wristbandCode: a("N6").uhid, labelCode: paraLine.labelCode, doseMilli: 1000 };
    // closed[0] stays missed and open (the latest closed shift's dose); then, going back in time:
    if (closed[1]) rec(closed[1], 20, { outcome: "MISSED", note: "Not given: patient in the X-ray department" });
    if (closed[2]) rec(closed[2], 15, { outcome: "REFUSED", note: "Says the tablet makes him feel sick" });
    if (closed[3]) rec(closed[3], 10, { outcome: "HELD", heldReason: "NIL_BY_MOUTH", note: "Nil by mouth for the scan" });
    if (closed[4]) rec(closed[4], 8, { outcome: "GIVEN", lineId: null, doseMilli: null, scanOverrideReason: "SCANNER_NOT_WORKING", scanOverrideNote: "Scanner down; checked the wristband by name and number" });
    if (closed[5]) rec(closed[5], 95, { outcome: "GIVEN", ...scans, timingReason: "GIVEN_LATE", timingNote: "Patient was in the bathroom; given when he returned" });
    if (closed[6]) rec(closed[6], 5, { outcome: "GIVEN", ...scans });
    result.planted = { skipped: false, rows: await plantMedication({ url, ops }), open: closed[0] ?? null };
  }
  return result;
}

async function versionOf(prisma, orderId) {
  const [r] = await prisma.$queryRaw`SELECT version FROM ip_med_order WHERE id = ${orderId}::uuid`;
  return r.version;
}
