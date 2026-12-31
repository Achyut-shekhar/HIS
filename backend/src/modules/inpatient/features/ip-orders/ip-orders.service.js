// An admission's lab and imaging orders (slice 19, W3). Placing and cancelling go through opd's one order function (placeOrderItemsIn,
// cancelItemIn: handed in by modules/index.js, because opd already depends on this module), so the catalogue, the "not set up" gate, the
// clinical question, the charge at the admission's price list and the reversal are the OPD rules. `ordered_by` is the signed-in doctor
// (any doctor of the department); the charge is priced for the ENCOUNTER's doctor, the consultant (the charge guard). Inpatient items are
// never held for payment and never listed at the cashier's order counter. No money in any answer. Lock order: Idempotency-Key,
// admission FOR UPDATE, encounter FOR UPDATE, item FOR UPDATE.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout, person } from "../../internal/common.js";
import { CARE, careRowOr404, admissionIdOf, lockedCare } from "../../internal/ward-care.js";
import * as repo from "./ip-orders.repo.js";

export const PLACE_ORDERS_SCOPE = "inpatient.place_orders";

const duplicateToday = (serviceIds) =>
  new HttpProblem(409, PROBLEM.ALREADY_ORDERED_TODAY, "This test is already ordered today. Cancel it first if it should be done again.", { serviceIds });

/** Where an item is, from the lab's and radiology's rows (INPATIENT_ORDER_PROGRESS). */
export function progressOf(r) {
  if (r.status === "CANCELLED") return "CANCELLED";
  if (r.departmentCode === "LABORATORY") {
    if (r.labStatus === "RELEASED") return "RELEASED";
    if (r.labStatus !== null || r.sampleStatus === "RECEIVED") return "IN_LAB";
    if (r.sampleStatus === "COLLECTED") return "COLLECTED";
    return "ORDERED";
  }
  if (r.departmentCode === "RADIOLOGY") {
    if (r.radReported) return "REPORTED";
    if (r.bookingStatus === "FINISHED") return "DONE";
    if (r.bookingStatus) return "BOOKED";
    return "ORDERED";
  }
  return "ORDERED";
}

/** InpatientOrderItem (shared/contracts/ward-care.js) from a row of itemsOfEncounter. */
export function toItemView(r, { mayCancel }) {
  const progress = progressOf(r);
  const kind = r.departmentCode === "LABORATORY" ? "LAB" : r.departmentCode === "RADIOLOGY" ? "IMAGING" : "OTHER";
  const started = ["COLLECTED", "IN_LAB", "RELEASED", "DONE", "REPORTED"].includes(progress) || ["CHECKED_IN", "STARTED"].includes(r.bookingStatus);
  return {
    id: r.id,
    version: r.version,
    orderId: r.orderId,
    service: { id: r.serviceId, code: r.serviceCode, name: r.serviceName, category: r.category, departmentName: r.departmentName },
    priority: r.priority,
    note: r.note,
    status: r.status,
    orderedAt: iso(r.orderedAt),
    orderedOn: r.orderedOn,
    orderedBy: person(r.orderedByStaffId, r.orderedByName),
    cancelledAt: iso(r.cancelledAt),
    cancelReason: r.cancelReason,
    progress,
    kind,
    report: progress === "RELEASED" ? { kind: "LAB", resultId: r.labResultId } : progress === "REPORTED" ? { kind: "RADIOLOGY", reportId: r.bookingId } : null,
    critical: r.critical === true,
    canCancel: mayCancel && r.status === "ORDERED" && !started,
  };
}

async function viewOf(db, admission, encounterId, { caller, inWard }) {
  const rows = await repo.itemsOfEncounter(db, encounterId);
  const mayCancel = inWard && caller.perms?.has(CARE.ORDER) === true;
  return { admissionId: admission, items: rows.map((r) => toItemView(r, { mayCancel })) };
}

/** GET /admissions/:id/orders (logged as an access to the admission). */
export async function getOrders({ prisma, ctx, caller, id }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await careRowOr404(tx, id, caller, CARE.CHART);
    await recordAccess(tx, "admission", id);
    return viewOf(tx, id, row.encounterId, { caller, inWard: row.status === "IN_WARD" });
  });
}

/**
 * POST /admissions/:id/orders: { replayed, status, orders: { admissionId, items } }. 404 outside the doctor's department; 409
 * admission_not_in_ward, allergies_not_reviewed, allergies_changed, already_ordered_today { serviceIds }; 422 not_orderable,
 * service_not_set_up, clinical_question_required.
 */
export async function placeOrders({ prisma, ctx, idem, caller, id, body, now, opd }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      if (!caller.staffId) throw problems.forbidden();
      const { row, locked } = await lockedCare(tx, id, { caller, code: CARE.ORDER });
      await opd.assertAllergiesReviewed(tx, { id: locked.encounterId, patientId: locked.patientId });
      const orderId = await opd.placeOrderItemsIn(tx, {
        encounter: { id: locked.encounterId, patientId: locked.patientId, priceListId: row.priceListId },
        orderedByStaffId: caller.staffId,
        priceDoctorStaffId: row.consultantStaffId, // the charge guard: the encounter's own doctor, never the orderer
        body,
        today: hospitalDate(now),
        duplicate: duplicateToday,
      });
      return { status: 201, resourceId: orderId, admissionId: id, encounterId: locked.encounterId };
    });
    const admissionId = out.admissionId ?? id;
    const row = await careRowOr404(tx, admissionId, caller, CARE.ORDER);
    if (out.replayed) await recordAccess(tx, "admission", admissionId);
    return { replayed: out.replayed, status: out.status, orders: await viewOf(tx, admissionId, row.encounterId, { caller, inWard: row.status === "IN_WARD" }) };
  });
}

/**
 * POST /order-items/:id/cancel: { admissionId, items }. 404 outside the doctor's department; 409 item_cancelled, conflict (stale
 * version), admission_not_in_ward, order_too_late (the lab has collected the sample or radiology has checked the patient in).
 * The charge is reversed exactly as an unpaid OPD item's is.
 */
export async function cancelItem({ prisma, ctx, caller, itemId, body, opd }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    if (!caller.staffId) throw problems.forbidden();
    const admissionId = await admissionIdOf(tx, "clinical_order_item", itemId);
    if (!admissionId) throw problems.notFound();
    const { locked } = await lockedCare(tx, admissionId, { caller, code: CARE.ORDER });
    const item = await repo.lockItem(tx, itemId);
    if (!item || item.encounterId !== locked.encounterId) throw problems.notFound();
    if (item.status === "CANCELLED") throw new HttpProblem(409, PROBLEM.ITEM_CANCELLED, "This item is already cancelled");
    if (item.version !== body.version) throw problems.conflict();
    if (await repo.startedOnItem(tx, itemId)) {
      throw new HttpProblem(409, PROBLEM.ORDER_TOO_LATE, "The lab has collected the sample or radiology has checked the patient in: this order can no longer be cancelled here");
    }
    await opd.cancelItemIn(tx, item, body.reason);
    return viewOf(tx, admissionId, locked.encounterId, { caller, inWard: true });
  });
}
