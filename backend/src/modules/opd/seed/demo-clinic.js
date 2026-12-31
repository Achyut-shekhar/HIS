// A small kit for demo seeds of other modules that need real OPD visits (the lab's demo cases): a visit with a doctor,
// orders, payment of orders, cancelling an item and finishing a visit, each through the real services as the demo
// users (the clerk registers, the cashier takes money, the doctor consults), so every guard and audit row is the real one.
// Also the tidy-up of the demo seed: no doctor is left with more than one patient "in consultation" at once.
// Only the demo seed (demo-seed.js) and the lab's demo seed call these (his_dev, behind assertDemoDatabase).
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { currentSession, openSession } from "#modules/billing/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { reviewAllergies, saveDraft, signNote } from "../features/consultation/consultation.service.js";
import { putOutcome } from "../features/outcome/outcome.service.js";
import { cancelItem, payOrders, placeOrders } from "../features/orders/orders.service.js";
import { stepVisit } from "../features/queue/queue.service.js";
import { payVisit } from "../features/visits/payment.service.js";
import { createVisit } from "../features/visits/visits.service.js";

const DOCTORS = Object.freeze({ anil: { username: "anil.joshi", employeeNo: "EMP-1003" }, priya: { username: "priya.semwal", employeeNo: "EMP-1012" }, rajesh: { username: "rajesh.nautiyal", employeeNo: "EMP-1013" } });
const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

/**
 * The kit: { today, consult, order, payItems, cancel, conclude, concludeOpen }.
 *   consult(who, patientId, { panel: { code, reference } | null }) -> the visit, called in with allergies reviewed ("anil" or "priya"; "rajesh" only concludes);
 *   order(who, visit, [{ code, priority, note }]) -> [{ id, version, code }];
 *   payItems(visit, itemIds): the cashier takes the cash for those items;
 *   cancel(who, item, reason): the doctor cancels an item that has no receipt;
 *   conclude(who, visit): signs a note, records no outcome needed, finishes the visit.
 */
export async function demoClinic(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const clerk = await userOf("kavita.rawat");
  const cashier = await userOf("rohit.bisht");
  const doctors = {};
  for (const [who, d] of Object.entries(DOCTORS)) {
    const staff = await prisma.staff.findUnique({ where: { employeeNo: d.employeeNo }, select: { id: true } });
    if (!staff) throw new Error(`The demo staff ${d.employeeNo} is missing: run the demo seed from the start`);
    doctors[who] = { ctx: await userOf(d.username), staffId: staff.id };
  }
  const department = await prisma.department.findUnique({ where: { code: "MEDICINE" }, select: { id: true } });
  const consultation = await prisma.billableService.findUnique({ where: { code: "CONS-GEN" }, select: { id: true } });
  if (!department || !consultation) throw new Error("demoClinic: the demo departments and services must be seeded first");
  const serviceIds = new Map((await prisma.billableService.findMany({ select: { id: true, code: true } })).map((s) => [s.code, s.id]));
  const panels = new Map((await prisma.priceList.findMany({ select: { id: true, code: true } })).map((p) => [p.code, p.id]));

  if (!(await currentSession(prisma, cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: cashier, idem: idem("billing.cashier_session_open", body), body, today });
  }

  async function consult(who, patientId, { panel = null } = {}) {
    const d = doctors[who];
    const payer = panel ? { kind: "PANEL", priceListId: panels.get(panel.code), reference: panel.reference } : { kind: "CASH" };
    const body = { departmentId: department.id, doctorStaffId: d.staffId, serviceId: consultation.id, visitType: "NEW", payer };
    let visit = (await createVisit({ prisma, ctx: clerk, idem: idem("opd.visit_create", { patientId, ...body }), patientId, body, now: at, today, withAmount: true })).visit;
    if (visit.status === "REGISTERED") {
      const pay = { mode: "CASH", reference: null, expectedAmountPaise: visit.fee.amountPaise };
      visit = (await payVisit({ prisma, ctx: cashier, idem: idem("opd.visit_payment", { visitId: visit.id, ...pay }), visitId: visit.id, body: pay, today, withAmount: true })).visit;
    }
    visit = await stepVisit({ prisma, ctx: d.ctx, step: "call", staffId: d.staffId, id: visit.id, body: { version: visit.version }, today, withAmount: false });
    const snapshot = await patientAllergySnapshot(prisma, patientId);
    let digest = snapshot.listDigest;
    if (snapshot.state === "UNKNOWN") digest = (await recordNoneKnown({ prisma, ctx: d.ctx, patientId, body: { version: 0 } })).listDigest;
    const review = { listDigest: digest };
    await reviewAllergies({ prisma, ctx: d.ctx, idem: idem("opd.allergy_review", { visitId: visit.id, ...review }), visitId: visit.id, staffId: d.staffId, body: review });
    return visit;
  }

  async function order(who, visit, items) {
    const d = doctors[who];
    for (const i of items) if (!serviceIds.has(i.code)) throw new Error(`demoClinic: no service ${i.code}`);
    const body = { items: items.map((i) => ({ serviceId: serviceIds.get(i.code), priority: i.priority ?? "ROUTINE", ...(i.note ? { note: i.note } : {}) })) };
    const out = await placeOrders({ prisma, ctx: d.ctx, idem: idem("opd.place_orders", { visitId: visit.id, ...body }), visitId: visit.id, staffId: d.staffId, body, today, withAmount: false });
    return out.orders.items.filter((i) => items.some((x) => x.code === i.service.code)).map((i) => ({ id: i.id, version: i.version, code: i.service.code }));
  }

  async function payItems(visit, itemIds) {
    const rows = await prisma.$queryRaw`
      SELECT COALESCE(sum(amount_paise), 0)::text AS total FROM charge
       WHERE source_type = 'OPD_ORDER_ITEM' AND entry_type = 'CHARGE' AND source_id = ANY(${itemIds}::uuid[])`;
    const body = { orderItemIds: itemIds, mode: "CASH", reference: null, expectedAmountPaise: Number(rows[0].total) };
    await payOrders({ prisma, ctx: cashier, idem: idem("opd.order_payment", { visitId: visit.id, ...body }), visitId: visit.id, body, today });
  }

  async function cancel(who, item, reason) {
    const d = doctors[who];
    await cancelItem({ prisma, ctx: d.ctx, itemId: item.id, staffId: d.staffId, body: { reason, version: item.version }, withAmount: false });
  }

  /** Signs a note (the draft saved if there is none), records "no follow-up" if there is no outcome, finishes. */
  async function conclude(who, visit, { complaints = "Review of symptoms" } = {}) {
    const d = doctors[who];
    const note = await prisma.consultationNote.findUnique({ where: { encounterId: visit.id }, select: { status: true, version: true } });
    if (note?.status !== "SIGNED") {
      const draft = await saveDraft({
        prisma,
        ctx: d.ctx,
        visitId: visit.id,
        staffId: d.staffId,
        body: { complaints, history: null, examination: null, advice: null, diagnoses: [{ code: "J06.9", qualifier: null, isPrincipal: true }], version: note?.version ?? 0 },
      });
      await signNote({ prisma, ctx: d.ctx, visitId: visit.id, staffId: d.staffId, body: { version: draft.note.version, amendmentReason: null } });
    }
    if (!(await prisma.visitOutcome.findUnique({ where: { encounterId: visit.id }, select: { id: true } }))) {
      await putOutcome({ prisma, ctx: d.ctx, visitId: visit.id, staffId: d.staffId, body: { version: 0, note: null, kind: "NONE" }, now: at });
    }
    const current = await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id }, select: { version: true } });
    await stepVisit({ prisma, ctx: d.ctx, step: "finish", staffId: d.staffId, id: visit.id, body: { version: current.version }, today, withAmount: false });
  }

  return { today, consult, order, payItems, cancel, conclude, doctors };
}

/**
 * The demo tidy-up: a doctor sees one patient at a time, so every doctor left with several visits "in consultation"
 * keeps the one called in last; the others are finished (a signed note, no follow-up needed). Runs after every other
 * demo seed has made its orders, prescriptions and dispenses. Returns { finished }.
 */
export async function seedDemoTidy(prisma, { now = () => new Date() } = {}) {
  const today = hospitalDate(now());
  const rows = await prisma.$queryRaw`
    SELECT e.id::text AS id, st.employee_no AS "employeeNo",
           row_number() OVER (PARTITION BY e.doctor_staff_id ORDER BY e.called_at DESC, e.id DESC) AS rank
      FROM encounter e JOIN staff st ON st.id = e.doctor_staff_id
     WHERE e.status = 'IN_CONSULTATION' AND e.service_date = ${today}::date AND e.type = 'OPD'`;
  const extra = rows.filter((r) => Number(r.rank) > 1);
  if (extra.length === 0) return { finished: 0 };
  const clinic = await demoClinic(prisma, { now });
  const whoOf = new Map(Object.entries(DOCTORS).map(([who, d]) => [d.employeeNo, who]));
  for (const r of extra) await clinic.conclude(whoOf.get(r.employeeNo), { id: r.id });
  return { finished: extra.length };
}
