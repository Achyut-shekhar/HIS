// Demo OPD orders for his_dev (spec slice 5, section 6). Only the demo seed
// (demo-seed.js) calls this, after the billing seed has made the services and
// prices. Everything goes through the real services as the demo users (the
// front office clerk registers the visit, the cashier takes the fee and the
// order payments, the doctor calls the patient in, reviews allergies, orders
// and cancels), so every guard and audit row is the real one.
//
// Six visits for today, each with a different demo patient (one doctor takes
// one visit per patient per day):
//   1 cash, two priced items, nothing paid                 -> "orders due" list
//   2 cash, two priced items, one paid                     -> a part paid, the rest due
//   3 cash, two priced items, both paid                    -> a paid bill
//   4 TPA panel, a priced item                             -> panel (no cash due)
//   5 cash: a cancelled item (a REVERSAL), a free item, an unpriced one
//   6 corporate panel: a priced item and one not in its list
// "Unpaid orders from an earlier day" cannot be planted: the database stamps
// the charge date, the call-in and the receipt with its own clock, so such a
// visit only exists once a day has passed after running this seed.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { currentSession, openSession } from "#modules/billing/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { cancelItem, placeOrders, payOrders } from "../features/orders/orders.service.js";
import { reviewAllergies } from "../features/consultation/consultation.service.js";
import { stepVisit } from "../features/queue/queue.service.js";
import { payVisit } from "../features/visits/payment.service.js";
import { createVisit } from "../features/visits/visits.service.js";

const DOCTOR = "EMP-1003";
const CONSULTATION = "CONS-GEN";
const CORPORATE = "CORP-RAJPUR";
const TPA = "TPA-ALAKNANDA";
const VISIT_COUNT = 6;

/** Seeds the orders. Returns { skipped: true } when orders already exist, else { skipped: false, visits, items }. */
export async function seedDemoOrders(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  if ((await prisma.clinicalOrder.count()) > 0) return { skipped: true };

  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const clerk = await userOf("kavita.rawat");
  const cashier = await userOf("rohit.bisht");
  const doctor = await userOf("anil.joshi");
  const doctorStaff = await prisma.staff.findUnique({ where: { employeeNo: DOCTOR }, select: { id: true } });
  const department = await prisma.department.findUnique({ where: { code: "MEDICINE" }, select: { id: true } });
  const codes = ["LAB-CBC", "LAB-URINE", "RAD-XR-CHEST", "PROC-DRESSING", "PROC-DRESSING-MINOR", "LAB-STAIN", CONSULTATION];
  const services = new Map((await prisma.billableService.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } })).map((s) => [s.code, s.id]));
  const lists = new Map((await prisma.priceList.findMany({ where: { code: { in: [CORPORATE, TPA] } }, select: { id: true, code: true } })).map((p) => [p.code, p.id]));
  if (!doctorStaff || !department || codes.some((c) => !services.has(c)) || lists.size !== 2) {
    throw new Error("seedDemoOrders: the demo staff, departments, services and panels must be seeded first");
  }
  const patients = await prisma.patient.findMany({ where: { deceasedAt: null }, orderBy: { uhid: "asc" }, take: VISIT_COUNT, select: { id: true } });
  if (patients.length < VISIT_COUNT) throw new Error("seedDemoOrders: the demo patients must be seeded first");

  const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

  // The cashier needs an open session to take money.
  if (!(await currentSession(prisma, cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: cashier, idem: idem("billing.cashier_session_open", body), body, today });
  }

  /** A visit with the doctor: registered, fee taken if due, called in, allergies reviewed. */
  async function consult(patientId, payer) {
    const body = { departmentId: department.id, doctorStaffId: doctorStaff.id, serviceId: services.get(CONSULTATION), visitType: "NEW", payer };
    const created = await createVisit({ prisma, ctx: clerk, idem: idem("opd.visit_create", { patientId, ...body }), patientId, body, now: at, today, withAmount: true });
    let visit = created.visit;
    if (visit.status === "REGISTERED") {
      const pay = { mode: "CASH", reference: null, expectedAmountPaise: visit.fee.amountPaise };
      visit = (await payVisit({ prisma, ctx: cashier, idem: idem("opd.visit_payment", { visitId: visit.id, ...pay }), visitId: visit.id, body: pay, today, withAmount: true })).visit;
    }
    visit = await stepVisit({ prisma, ctx: doctor, step: "call", staffId: doctorStaff.id, id: visit.id, body: { version: visit.version }, today, withAmount: false });
    const snapshot = await patientAllergySnapshot(prisma, patientId);
    let digest = snapshot.listDigest;
    if (snapshot.state === "UNKNOWN") {
      const view = await recordNoneKnown({ prisma, ctx: doctor, patientId, body: { version: 0 } });
      digest = view.listDigest;
    }
    const review = { listDigest: digest };
    await reviewAllergies({ prisma, ctx: doctor, idem: idem("opd.allergy_review", { visitId: visit.id, ...review }), visitId: visit.id, staffId: doctorStaff.id, body: review });
    return visit;
  }

  const place = async (visit, names) => {
    // An imaging order carries its clinical question (slice 12).
    const body = { items: names.map((n) => ({ serviceId: services.get(n), priority: "ROUTINE", ...(n.startsWith("RAD-") ? { note: "Cough for two weeks, rule out consolidation" } : {}) })) };
    const out = await placeOrders({ prisma, ctx: doctor, idem: idem("opd.place_orders", { visitId: visit.id, ...body }), visitId: visit.id, staffId: doctorStaff.id, body, today, withAmount: false });
    return out.orders.items;
  };
  const payFor = async (visit, itemIds) => {
    // The amount the cashier's screen would show: the ticked items' cash charges.
    const rows = await prisma.$queryRaw`
      SELECT COALESCE(sum(amount_paise), 0)::text AS total FROM charge
       WHERE source_type = 'OPD_ORDER_ITEM' AND entry_type = 'CHARGE' AND source_id = ANY(${itemIds}::uuid[])`;
    const body = { orderItemIds: itemIds, mode: "CASH", reference: null, expectedAmountPaise: Number(rows[0].total) };
    await payOrders({ prisma, ctx: cashier, idem: idem("opd.order_payment", { visitId: visit.id, ...body }), visitId: visit.id, body, today });
  };

  let items = 0;
  const v1 = await consult(patients[0].id, { kind: "CASH" });
  items += (await place(v1, ["LAB-CBC", "RAD-XR-CHEST"])).length;

  const v2 = await consult(patients[1].id, { kind: "CASH" });
  const i2 = await place(v2, ["LAB-CBC", "LAB-URINE"]);
  await payFor(v2, [i2[0].id]);
  items += i2.length;

  const v3 = await consult(patients[2].id, { kind: "CASH" });
  const i3 = await place(v3, ["LAB-CBC", "LAB-URINE"]);
  await payFor(v3, i3.map((i) => i.id));
  items += i3.length;

  const v4 = await consult(patients[3].id, { kind: "PANEL", priceListId: lists.get(TPA), reference: "ALK-CLAIM-0001" });
  items += (await place(v4, ["LAB-CBC"])).length;

  const v5 = await consult(patients[4].id, { kind: "CASH" });
  const i5 = await place(v5, ["LAB-URINE", "PROC-DRESSING-MINOR", "LAB-STAIN", "RAD-XR-CHEST"]);
  const urine = i5.find((i) => i.service.code === "LAB-URINE");
  await cancelItem({ prisma, ctx: doctor, itemId: urine.id, staffId: doctorStaff.id, body: { reason: "Ordered by mistake", version: urine.version }, withAmount: false });
  items += i5.length;

  const v6 = await consult(patients[5].id, { kind: "PANEL", priceListId: lists.get(CORPORATE), reference: "RJP-EMP-0001" });
  items += (await place(v6, ["LAB-CBC", "PROC-DRESSING"])).length;

  return { skipped: false, visits: VISIT_COUNT, items };
}
