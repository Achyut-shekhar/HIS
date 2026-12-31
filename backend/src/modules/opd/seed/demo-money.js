// Demo discounts and refunds for his_dev (spec slice 10a, section 6). Only the demo seed (demo-seed.js) calls this,
// after the orders seed. Everything goes through the real services as the demo users (the clerk registers, the
// billing executive proposes, the billing head approves through the approvals engine, the cashier collects and pays
// out, the doctor orders), so every guard and audit row is the real one.
//
// Five visits for today, each with a patient the demo doctor has no visit for yet today:
//   1 cash fee, discount approved, the payable collected     -> a discount already collected (visit WAITING)
//   2 cash fee, discount proposed, nothing decided           -> a pending discount (the fee cannot be collected yet)
//   3 paid test, refund proposed                              -> a refund awaiting approval
//   4 paid test, refund approved (test cancelled, charge reversed) -> a refund awaiting payment
//   5 paid test, refund approved and paid in cash             -> a paid refund (the cashier's expected cash is lower by it)
// A refund of a fee for a visit closed as not seen needs a visit of an earlier day, which the database's own clock
// forbids planting (see demo-left-open.js): the not-seen case has its refund once a day has passed.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import {
  createDemoMoneyApprovals,
  currentSession,
  DISCOUNT_SCOPE,
  openSession,
  payRefund,
  proposeDiscount,
  proposeRefund,
  REFUND_PAY_SCOPE,
  REFUND_SCOPE,
} from "#modules/billing/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { actorFromAuth } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { reviewAllergies } from "../features/consultation/consultation.service.js";
import { placeOrders, payOrders } from "../features/orders/orders.service.js";
import { stepVisit } from "../features/queue/queue.service.js";
import { payVisit } from "../features/visits/payment.service.js";
import { createVisit } from "../features/visits/visits.service.js";

const DOCTOR = "EMP-1003";
const CONSULTATION = "CONS-GEN";
const TEST = "LAB-URINE";

/** Seeds them. Returns { skipped: true } when a demo discount exists, else { skipped: false, visits, discounts, refunds }. */
export async function seedDemoMoney(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  if ((await prisma.billingDiscount.count()) > 0) return { skipped: true };

  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, staffId: u.staffId, sessionId: null, requestId: null };
  };
  const clerk = await userOf("kavita.rawat");
  const cashier = await userOf("rohit.bisht");
  const doctor = await userOf("anil.joshi");
  const exec = await userOf("amit.thapa");
  const head = await userOf("sunita.pant");
  /** The engine's actor for a demo login, with the codes it truly holds and a login that has just confirmed itself. */
  const actorOf = async (who, codes) => {
    const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: who.userId, staffId: who.staffId }, at));
    const missing = codes.filter((c) => permissions.get(c)?.all !== true);
    if (missing.length > 0) throw new Error(`The demo login of ${who.userId} does not hold ${missing.join(", ")} hospital-wide: run the platform seed first`);
    return actorFromAuth({ userId: who.userId, sessionId: null, permissions, reauthAt: at, authenticatedAt: at });
  };
  const doctorStaff = await prisma.staff.findUnique({ where: { employeeNo: DOCTOR }, select: { id: true } });
  const department = await prisma.department.findUnique({ where: { code: "MEDICINE" }, select: { id: true } });
  const services = new Map((await prisma.billableService.findMany({ where: { code: { in: [CONSULTATION, TEST] } }, select: { id: true, code: true } })).map((s) => [s.code, s.id]));
  if (!doctorStaff || !department || services.size !== 2) throw new Error("seedDemoMoney: the demo staff, departments and services must be seeded first");
  const free = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.deceased_at IS NULL AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.doctor_staff_id = ${doctorStaff.id}::uuid AND e.service_date = ${today}::date)
     ORDER BY p.uhid LIMIT 5`;
  if (free.length < 5) throw new Error("seedDemoMoney: five demo patients without a visit today are needed");

  const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
  const approvals = createDemoMoneyApprovals();
  const proposer = await actorOf(exec, ["billing.discount.propose", "billing.discount.read", "billing.refund.propose", "billing.refund.read"]);
  const approver = await actorOf(head, ["billing.discount.approve", "billing.refund.approve"]);

  if (!(await currentSession(prisma, cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: cashier, idem: idem("billing.cashier_session_open", body), body, today });
  }

  const newVisit = async (patientId) => {
    const body = { departmentId: department.id, doctorStaffId: doctorStaff.id, serviceId: services.get(CONSULTATION), visitType: "NEW", payer: { kind: "CASH" } };
    return (await createVisit({ prisma, ctx: clerk, idem: idem("opd.visit_create", { patientId, ...body }), patientId, body, now: at, today, withAmount: true })).visit;
  };
  const chargeOf = async (sourceType, sourceId) =>
    (await prisma.$queryRaw`SELECT id::text AS id, amount_paise::text AS amount FROM charge WHERE source_type = ${sourceType} AND source_id = ${sourceId}::uuid AND entry_type = 'CHARGE'`)[0];
  const approve = async (approvalRequest) => {
    const row = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalRequest.id }, select: { payloadHash: true } });
    await approvals.decide({ prisma, actor: approver, id: approvalRequest.id, action: "approve", expectedPayloadHash: row.payloadHash, now: at });
  };
  const discountOn = async (visit, amountPaise, note) => {
    const charge = await chargeOf("OPD_CONSULTATION", visit.id);
    const body = { chargeId: charge.id, amountPaise, reasonCode: "STAFF", note };
    return proposeDiscount({ prisma, ctx: exec, idem: idem(DISCOUNT_SCOPE, body), approvals, actor: proposer, body, today });
  };

  // 1. A discount approved, and the payable collected.
  const v1 = await newVisit(free[0].id);
  const fee = (await chargeOf("OPD_CONSULTATION", v1.id)).amount;
  const discount = Math.trunc(Number(fee) / 5); // a fifth off, in whole paise
  const d1 = await discountOn(v1, discount, null);
  await approve(d1.approvalRequest);
  const pay = { mode: "CASH", reference: null, expectedAmountPaise: Number(fee) - discount };
  await payVisit({ prisma, ctx: cashier, idem: idem("opd.visit_payment", { visitId: v1.id, ...pay }), visitId: v1.id, body: pay, today, withAmount: true });

  // 2. A discount waiting for the head.
  const v2 = await newVisit(free[1].id);
  await discountOn(v2, discount, null);

  // 3-5. A paid test, and its refund at each stage.
  async function paidTest(patientId) {
    let visit = await newVisit(patientId);
    const feeBody = { mode: "CASH", reference: null, expectedAmountPaise: visit.fee.amountPaise };
    visit = (await payVisit({ prisma, ctx: cashier, idem: idem("opd.visit_payment", { visitId: visit.id, ...feeBody }), visitId: visit.id, body: feeBody, today, withAmount: true })).visit;
    visit = await stepVisit({ prisma, ctx: doctor, step: "call", staffId: doctorStaff.id, id: visit.id, body: { version: visit.version }, today, withAmount: false });
    const snapshot = await patientAllergySnapshot(prisma, patientId);
    let digest = snapshot.listDigest;
    if (snapshot.state === "UNKNOWN") digest = (await recordNoneKnown({ prisma, ctx: doctor, patientId, body: { version: 0 } })).listDigest;
    const review = { listDigest: digest };
    await reviewAllergies({ prisma, ctx: doctor, idem: idem("opd.allergy_review", { visitId: visit.id, ...review }), visitId: visit.id, staffId: doctorStaff.id, body: review });
    const order = { items: [{ serviceId: services.get(TEST), priority: "ROUTINE" }] };
    const placed = await placeOrders({ prisma, ctx: doctor, idem: idem("opd.place_orders", { visitId: visit.id, ...order }), visitId: visit.id, staffId: doctorStaff.id, body: order, today, withAmount: false });
    const item = placed.orders.items[0];
    const charge = await chargeOf("OPD_ORDER_ITEM", item.id);
    const orderPay = { orderItemIds: [item.id], mode: "CASH", reference: null, expectedAmountPaise: Number(charge.amount) };
    await payOrders({ prisma, ctx: cashier, idem: idem("opd.order_payment", { visitId: visit.id, ...orderPay }), visitId: visit.id, body: orderPay, today });
    return charge.id;
  }
  const refundOn = (chargeId) => {
    const body = { chargeId, reasonCode: "TEST_NOT_DONE", note: null };
    return proposeRefund({ prisma, ctx: exec, idem: idem(REFUND_SCOPE, body), approvals, actor: proposer, body, today });
  };

  await refundOn(await paidTest(free[2].id)); // awaiting approval
  const r4 = await refundOn(await paidTest(free[3].id));
  await approve(r4.approvalRequest); // awaiting payment
  const r5 = await refundOn(await paidTest(free[4].id));
  await approve(r5.approvalRequest);
  const payout = { version: 1, mode: "CASH", reference: null };
  await payRefund({ prisma, ctx: cashier, idem: idem(REFUND_PAY_SCOPE, { id: r5.refund.id, ...payout }), id: r5.refund.id, body: payout, today }); // paid

  return { skipped: false, visits: 5, discounts: 2, refunds: 3 };
}
