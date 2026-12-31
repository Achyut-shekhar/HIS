// The pharmacist's side of an inpatient medicine order (slice 20, M5, IC4): the lists, Verify and Reject. A high-alert generic's Verify does
// not verify: it asks for a second pharmacist's check through the approval kind pharmacy.high_alert_check (platform/approvals, as every
// second-person approval), and the order waits as AWAITING_SECOND_CHECK; the second pharmacist decides it in the Approvals inbox. Two
// pharmacists acting at once: the version decides, exactly one wins (409 order_state_changed). Lock order: the admission FOR UPDATE, then the
// order FOR UPDATE (as the doctor's stop does); the approval's own lock comes before both inside decide(), which only ever touches a request
// that already exists. The pharmacist reads patients through these lists only; no money anywhere.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { buildRows, HIGH_ALERT_KIND } from "./order-rows.js";
import * as repo from "./medication-orders.repo.js";
import { ordersByIds } from "./order-view.js";

const LOCK_TIMEOUT = "3s";
const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
const stateChanged = (title = "This order has changed: reload the list") => new HttpProblem(409, PROBLEM.ORDER_STATE_CHANGED, title);

const callerOf = (auth) => ({ staffId: auth.staffId ?? null, canVerify: auth.permissions?.get("pharmacy.medication.verify")?.all === true });

/** GET /pharmacy/medication-orders?tab=: { tab, rows } (verify: STAT first, then oldest; rejected: today's). Each patient shown is logged as an access to their admission. */
export async function listOrders({ prisma, ctx, auth, tab, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const orders = await repo.ordersOfTab(tx, tab, hospitalDate(now));
    const rows = await buildRows(tx, orders, { now, ...callerOf(auth) });
    for (const id of new Set(orders.map((o) => o.admissionId))) await recordAccess(tx, "admission", id);
    return { tab, rows };
  });
}

/** One order as a row (after a write), inside the caller's transaction. */
async function rowOf(tx, orderId, { now, auth }) {
  const [order] = await ordersByIds(tx, [orderId]);
  const [row] = await buildRows(tx, [order], { now, ...callerOf(auth) });
  return row;
}

/** Locks the admission then the order; 404 for no such order. Returns { admission, order }. */
async function lockBoth(tx, orderId) {
  const admissionId = await repo.admissionOfOrder(tx, orderId);
  if (!admissionId) throw problems.notFound();
  const admission = await repo.lockAdmission(tx, admissionId);
  const order = await repo.lockOrder(tx, orderId);
  if (!admission || !order) throw problems.notFound();
  return { admission, order };
}

/**
 * POST /pharmacy/medication-orders/:id/verify { version }: { order } (a row). Any other order is VERIFIED; a high-alert one becomes
 * AWAITING_SECOND_CHECK and { approvalId } names the request the second pharmacist decides. 404; 409 order_state_changed (stopped,
 * verified by someone else, or the version moved), admission_not_in_ward.
 */
export async function verifyOrder({ prisma, ctx, auth, orderId, body, now, approvals }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const { admission, order } = await lockBoth(tx, orderId);
    if (admission.status !== "IN_WARD") throw new HttpProblem(409, PROBLEM.ADMISSION_NOT_IN_WARD, "The patient is not in the ward: this order cannot be verified", { status: admission.status });
    if (order.status !== "PENDING_VERIFY" || order.version !== body.version) throw stateChanged();
    const to = order.highAlert ? "AWAITING_SECOND_CHECK" : "VERIFIED";
    if ((await repo.moveOrder(tx, { id: orderId, from: "PENDING_VERIFY", to, version: body.version })) !== 1) throw stateChanged();
    let approvalId = null;
    if (order.highAlert) {
      ({ id: approvalId } = await approvals.requestApproval(tx, {
        kind: HIGH_ALERT_KIND,
        subjectId: orderId,
        summary: `Second check of a high-alert medicine: ${order.itemName}`.slice(0, 200),
      }));
    }
    return { order: await rowOf(tx, orderId, { now, auth }), approvalId };
  });
}

/** POST /pharmacy/medication-orders/:id/reject { version, reason }: { order } (a row), REJECTED. Only a pending order is rejected here (a second check is decided in Approvals). */
export async function rejectOrder({ prisma, ctx, auth, orderId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const { admission, order } = await lockBoth(tx, orderId);
    if (admission.status !== "IN_WARD") throw new HttpProblem(409, PROBLEM.ADMISSION_NOT_IN_WARD, "The patient is not in the ward: this order cannot be rejected", { status: admission.status });
    if (order.status !== "PENDING_VERIFY" || order.version !== body.version) throw stateChanged();
    if ((await repo.moveOrder(tx, { id: orderId, from: "PENDING_VERIFY", to: "REJECTED", version: body.version, reason: body.reason })) !== 1) throw stateChanged();
    return { order: await rowOf(tx, orderId, { now, auth }) };
  });
}
