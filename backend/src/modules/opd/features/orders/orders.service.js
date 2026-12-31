// Orders and what they cost (spec slice 5, O1-O10). One Place orders is one
// clinical_order with its items; each item's charge is priced by billing and
// posted in the same transaction (O4), so an order never exists without its
// charge or its charge exception. Lock order everywhere: the Idempotency-Key ->
// the visit FOR UPDATE -> (payment) the cashier's session FOR SHARE -> the
// receipt counter -> the item FOR SHARE (the allocation guard). Placing,
// cancelling and paying for items of one visit therefore never interleave.
import { MAX_ORDERABLES, ORDER_DUES_PAGE } from "@his/shared/contracts/orders";
import { DUPLICATE_TEST_DAYS } from "@his/shared/lab-rules";
import { NOT_SET_UP_TEXT } from "@his/shared/masters-rules";
import { MIN_CLINICAL_QUESTION } from "@his/shared/radiology-rules";
import { PROBLEM } from "@his/shared/problems";
import {
  chargesOfSources,
  collectCharges,
  postFee,
  priceFee,
  receiptView,
  lateFeeOfVisit,
  reverseCharge,
  visitStatement,
} from "#modules/billing/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems, uniqueViolationFields } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { VISIT_COLUMNS, VISIT_FROM, patientOf } from "../../internal/visit-view.js";
import { assertAllergiesReviewed } from "../consultation/consultation.service.js";
import { lockVisit, OPD_LOCK_TIMEOUT, refuseInpatient } from "../visits/visits.service.js";
import { decodeCursor, encodeCursor, toItemView } from "./orders.policy.js";
import * as repo from "./orders.repo.js";

export const PLACE_ORDERS_SCOPE = "opd.place_orders";
export const ORDER_PAYMENT_SCOPE = "opd.order_payment";
/** billing's charge source of an order item. */
export const ORDER_ITEM_SOURCE = "OPD_ORDER_ITEM";

const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${OPD_LOCK_TIMEOUT}, true)`;

/** GET /opd/orderables?q=: active tests and procedures, no prices. */
export async function listOrderables(prisma, q) {
  const rows = await repo.searchOrderables(prisma, { q: q ?? null, limit: MAX_ORDERABLES });
  // A Laboratory or Radiology service with no definition is shown but not ready: the department cannot process it (slice 13, M7).
  return { orderables: rows.map(({ notSetUp, ...o }) => ({ ...o, ready: notSetUp === null, notReadyText: notSetUp === null ? null : NOT_SET_UP_TEXT[notSetUp] })) };
}

/** The visit's orders as { visitId, items }, inside the caller's transaction. */
async function ordersView(db, visitId, withAmount) {
  const rows = await repo.itemsOfVisit(db, visitId);
  const charges = await chargesOfSources(db, ORDER_ITEM_SOURCE, rows.map((r) => r.id));
  return { visitId, items: rows.map((r) => toItemView(r, charges.get(r.id), withAmount)) };
}

/** GET /opd/visits/:id/orders (logged as an access to the visit's orders); 404 when there is no visit. */
export async function getOrders({ prisma, ctx, visitId, withAmount }) {
  return withTx(prisma, ctx, async (tx) => {
    const [visit] = await tx.$queryRaw`SELECT id::text AS id FROM encounter WHERE id = ${visitId}::uuid`;
    if (!visit) throw problems.notFound();
    const view = await ordersView(tx, visit.id, withAmount);
    const orderId = await repo.latestOrderId(tx, visit.id);
    await recordAccess(tx, orderId ? "clinical_order" : "encounter", orderId ?? visit.id);
    return view;
  });
}

/**
 * The shared core of placing orders (slice 19: OPD, emergency and the inpatient chart place orders through this one function), inside the
 * caller's transaction after it locked the encounter, checked its state and the allergy review. Refuses (422) an item that is not an
 * active test or procedure, or not set up in its department, or an imaging study with no clinical question; (409) a service the
 * encounter already has ORDERED today (`duplicate(serviceIds)` builds the problem: OPD's order_exists by default). Writes the order
 * and each item, priced by billing (the encounter's price list, the hospital date, and `priceDoctorStaffId`, which must be the
 * ENCOUNTER's doctor: the charge guard) and posts the charge in the same transaction. The client never sends a price. Returns the order id.
 *
 * `encounter`: { id, patientId, priceListId }. `orderedByStaffId`: the signed-in doctor the order is by (the database checks they may).
 */
export async function placeOrderItemsIn(tx, { encounter, orderedByStaffId, priceDoctorStaffId, body, today, duplicate = orderExistsProblem }) {
  const serviceIds = body.items.map((i) => i.serviceId);
  const orderable = await repo.orderableIds(tx, serviceIds);
  const notOrderable = serviceIds.filter((id) => !orderable.has(id));
  if (notOrderable.length > 0) {
    throw new HttpProblem(422, PROBLEM.NOT_ORDERABLE, "Only active tests and procedures can be ordered", { serviceIds: notOrderable });
  }
  // A Laboratory or Radiology service with no definition cannot be processed: refused here and by the database (HIS20).
  const notSetUp = await repo.notSetUpServiceIds(tx, serviceIds);
  if (notSetUp.length > 0) {
    throw new HttpProblem(422, PROBLEM.SERVICE_NOT_SET_UP, "This test or study is not set up in its department yet, so it cannot be ordered", { serviceIds: notSetUp });
  }
  // An imaging order needs its clinical question (5 to 500 characters) in the item's note: the API refuses it first, and the database too.
  const imaging = await repo.imagingServiceIds(tx, serviceIds);
  const noQuestion = body.items.filter((i) => imaging.has(i.serviceId) && (i.note === null || i.note === undefined || i.note.trim().length < MIN_CLINICAL_QUESTION));
  if (noQuestion.length > 0) {
    throw new HttpProblem(422, PROBLEM.CLINICAL_QUESTION_REQUIRED, "Write the clinical question for an imaging study (at least 5 characters)", { serviceIds: noQuestion.map((i) => i.serviceId) });
  }
  const existing = await repo.activeServiceIds(tx, encounter.id, serviceIds);
  if (existing.length > 0) {
    throw duplicate(existing);
  }
  const orderId = await repo.insertOrder(tx, { encounterId: encounter.id, patientId: encounter.patientId, staffId: orderedByStaffId });
  try {
    for (const item of body.items) {
      const itemId = await repo.insertItem(tx, {
        orderId,
        encounterId: encounter.id,
        patientId: encounter.patientId,
        serviceId: item.serviceId,
        priority: item.priority,
        note: item.note,
      });
      // Billing prices it (the visit's list, the hospital date of ordering); the client never sends a price.
      const fee = await priceFee(tx, { priceListId: encounter.priceListId, on: today, serviceId: item.serviceId, doctorStaffId: priceDoctorStaffId });
      await postFee(tx, { fee, encounterId: encounter.id, patientId: encounter.patientId, sourceType: ORDER_ITEM_SOURCE, sourceId: itemId });
    }
  } catch (e) {
    // A second Place orders of the same service that slipped past the visit lock: the partial unique index says so.
    if (uniqueViolationFields(e)?.includes("service_id")) {
      throw duplicate([]);
    }
    throw e;
  }
  return orderId;
}

const orderExistsProblem = (serviceIds) => new HttpProblem(409, PROBLEM.ORDER_EXISTS, "This visit already has an order for that test or procedure", { serviceIds });

/**
 * POST /opd/visits/:id/orders: { replayed, status, orders }. 404 unless the
 * caller is the visit's doctor; 409 invalid_state { status } (not in
 * consultation), allergies_not_reviewed, allergies_changed, order_exists
 * { serviceIds }; 422 not_orderable { serviceIds }.
 */
export async function placeOrders({ prisma, ctx, idem, visitId, staffId, body, today, withAmount }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      if (!staffId) throw problems.notFound();
      await lockTimeout(tx);
      const visit = await lockVisit(tx, visitId, { doctorStaffId: staffId });
      if (!visit) throw problems.notFound();
      refuseInpatient(visit); // an inpatient's orders are placed from the inpatient chart
      if (visit.status !== "IN_CONSULTATION") {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Orders are placed while the patient is with the doctor", { status: visit.status });
      }
      await assertAllergiesReviewed(tx, visit);
      const orderId = await placeOrderItemsIn(tx, {
        encounter: visit,
        orderedByStaffId: staffId,
        priceDoctorStaffId: visit.doctorStaffId,
        body,
        today,
      });
      return { status: 201, resourceId: orderId, visitId: visit.id };
    });
    const visit = out.visitId ?? (await orderVisitId(tx, out.resourceId));
    const orders = await ordersView(tx, visit, withAmount);
    if (out.replayed) await recordAccess(tx, "clinical_order", out.resourceId);
    return { replayed: out.replayed, status: out.status, orders };
  });
}

async function orderVisitId(tx, orderId) {
  const [row] = await tx.$queryRaw`SELECT encounter_id::text AS id FROM clinical_order WHERE id = ${orderId}::uuid`;
  if (!row) throw new Error("placeOrders: a replayed order is gone");
  return row.id;
}

/**
 * Cancels a locked, unpaid, ORDERED item (the caller checked who may, its state and its version) and reverses its charge exactly as an
 * unpaid OPD item's is (false when the item had a charge exception: there was nothing to reverse). Shared with the inpatient chart.
 */
export async function cancelItemIn(tx, item, reason) {
  const changed = await repo.cancelItem(tx, { id: item.id, version: item.version, reason });
  if (changed !== 1) throw new Error("cancelItem: the locked item did not change");
  return reverseCharge(tx, { sourceType: ORDER_ITEM_SOURCE, sourceId: item.id });
}

/**
 * POST /opd/order-items/:id/cancel: the visit's orders. 404 unless the item is
 * the caller's own visit's; 409 item_cancelled, order_paid { receiptId },
 * invalid_state { status }, conflict (stale version).
 */
export async function cancelItem({ prisma, ctx, itemId, staffId, body, withAmount }) {
  return withTx(prisma, ctx, async (tx) => {
    if (!staffId) throw problems.notFound();
    await lockTimeout(tx);
    const own = await repo.ownItem(tx, itemId, staffId);
    if (!own) throw problems.notFound();
    const visit = await lockVisit(tx, own.encounterId, { doctorStaffId: staffId });
    if (!visit) throw problems.notFound();
    refuseInpatient(visit);
    if (visit.edDeparted === true) throw new HttpProblem(409, PROBLEM.ED_CASE_CLOSED, "This case has been handed over: nothing about it changes any more");
    const item = await repo.lockItem(tx, itemId);
    if (!item) throw problems.notFound();
    if (item.status === "CANCELLED") throw new HttpProblem(409, PROBLEM.ITEM_CANCELLED, "This item is already cancelled");
    const charge = (await chargesOfSources(tx, ORDER_ITEM_SOURCE, [item.id])).get(item.id);
    if (charge?.receiptId) {
      throw new HttpProblem(409, PROBLEM.ORDER_PAID, "This item is paid: cancelling it needs a refund", { receiptId: charge.receiptId });
    }
    if (visit.status !== "IN_CONSULTATION" && visit.status !== "COMPLETED") {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This visit is not open for orders", { status: visit.status });
    }
    if (item.version !== body.version) throw problems.conflict();
    await cancelItemIn(tx, item, body.reason);
    return ordersView(tx, visit.id, withAmount);
  });
}

/**
 * GET /opd/order-dues: cash visits with unpaid ORDERED items above zero, any
 * day, oldest visit first, ORDER_DUES_PAGE visits a page. A work list: no
 * per-row access log. A cursor this server did not make is 422.
 */
export async function listOrderDues(prisma, { cursor }) {
  let after = null;
  if (cursor !== undefined && cursor !== null) {
    after = decodeCursor(cursor);
    if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const rows = await repo.orderDueRows(prisma, { after, limit: ORDER_DUES_PAGE + 1 });
  const visits = [];
  for (const r of rows) {
    let v = visits.at(-1);
    if (!v || v.visitId !== r.visitId) {
      v = {
        visitId: r.visitId,
        visitNo: r.visitNo,
        serviceDate: r.serviceDate,
        patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
        doctor: { fullName: r.doctorName },
        emergency: r.emergency === true,
        items: [],
        fee: null,
        totalDuePaise: 0,
        createdText: r.createdText,
      };
      visits.push(v);
    }
    // amountPaise is the line's charge; payablePaise what to collect (less an approved discount); a PENDING discount
    // blocks collecting the line (409 discount_pending) until it is decided or withdrawn.
    if (r.isFee) {
      // A consultation fee priced late (slice 10b): collected with the items (includeFee), not as an item.
      v.fee = { chargeId: r.chargeId, name: r.itemName, amountPaise: r.amountPaise, payablePaise: r.payablePaise, discount: r.discount };
    } else {
      v.items.push({ id: r.itemId, name: r.itemName, amountPaise: r.amountPaise, chargeId: r.chargeId, payablePaise: r.payablePaise, discount: r.discount, refund: null });
    }
    v.totalDuePaise += r.payablePaise;
  }
  const shown = visits.slice(0, ORDER_DUES_PAGE);
  const last = shown.at(-1);
  return {
    dues: shown.map((v) => ({
      visitId: v.visitId,
      visitNo: v.visitNo,
      serviceDate: v.serviceDate,
      patient: v.patient,
      doctor: v.doctor,
      emergency: v.emergency,
      items: v.items,
      fee: v.fee,
      totalDuePaise: v.totalDuePaise,
    })),
    nextCursor: visits.length > ORDER_DUES_PAGE ? encodeCursor(last.createdText, last.visitId) : null,
  };
}

/**
 * POST /opd/visits/:id/order-payment: { replayed, status, receipt }. 404 no
 * visit; 409 already_paid { receiptId }, item_cancelled, invalid_state
 * { status }, no_open_session, session_stale, amount_changed { amountPaise };
 * 422 an item that is not payable here (another visit's, a panel's, free or
 * unpriced). The amount is the server's: the ticked items' unpaid cash charges.
 */
export async function payOrders({ prisma, ctx, idem, visitId, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const visit = await lockVisit(tx, visitId);
      if (!visit) throw problems.notFound();
      refuseInpatient(visit); // an inpatient's items are settled on the final bill, never at the order counter
      // An emergency case's consultation fee is collected before a doctor has it (includeFee), so its WAITING state is payable too.
      if (visit.status !== "IN_CONSULTATION" && visit.status !== "COMPLETED" && !(visit.encounterType === "EMERGENCY" && visit.status === "WAITING")) {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Orders are paid once the patient is with the doctor", { status: visit.status });
      }
      const ids = body.orderItemIds;
      const items = new Map((await repo.itemsOfVisitByIds(tx, visit.id, ids)).map((r) => [r.id, r]));
      if (items.size !== ids.length) {
        throw problems.validation([{ field: "orderItemIds", message: "Choose items of this visit" }]);
      }
      const charges = await chargesOfSources(tx, ORDER_ITEM_SOURCE, ids);
      const problemOf = (id) => {
        const item = items.get(id);
        const c = charges.get(id);
        if (item.status === "CANCELLED") return new HttpProblem(409, PROBLEM.ITEM_CANCELLED, "An item you chose is cancelled: reload the list");
        if (c?.receiptId) return new HttpProblem(409, PROBLEM.ALREADY_PAID, "An item you chose is already paid: reload the list", { receiptId: c.receiptId });
        if (c?.discount?.status === "PENDING") {
          return new HttpProblem(409, PROBLEM.DISCOUNT_PENDING, "A discount on an item you chose awaits approval: wait for it, or ask billing to withdraw it", {
            discountId: c.discount.id,
          });
        }
        if (!c || c.kind === "EXCEPTION" || !c.cash || c.amountPaise === 0 || c.payablePaise === 0) {
          return problems.validation([{ field: "orderItemIds", message: "An item you chose has nothing to collect here (panel, free or not priced yet)" }]);
        }
        return null;
      };
      for (const id of ids) {
        const p = problemOf(id);
        if (p) throw p;
      }
      if (body.includeFee) {
        const fee = await lateFeeOfVisit(tx, visit.id);
        if (!fee) throw problems.validation([{ field: "includeFee", message: "The visit has no late-priced fee to collect (paid, free, or not priced yet)" }]);
        if (fee.discount?.status === "PENDING") {
          throw new HttpProblem(409, PROBLEM.DISCOUNT_PENDING, "A discount on the fee awaits approval: wait for it, or ask billing to withdraw it", { discountId: fee.discount.id });
        }
        if (fee.payablePaise === 0) throw problems.validation([{ field: "includeFee", message: "The fee has nothing to collect" }]);
      }
      const { receiptId } = await collectCharges(tx, {
        userId: ctx.userId,
        visit: { id: visit.id, patientId: visit.patientId },
        sourceType: ORDER_ITEM_SOURCE,
        sourceIds: ids,
        payment: { mode: body.mode, reference: body.reference, expectedAmountPaise: body.expectedAmountPaise },
        today,
        withLateFee: body.includeFee,
      });
      return { status: 201, resourceId: receiptId };
    });
    const receipt = await receiptView(tx, out.resourceId);
    if (out.replayed) await recordAccess(tx, "receipt", receipt.id);
    return { replayed: out.replayed, status: out.status, receipt };
  });
}

/**
 * GET /opd/visits/:id/bill: the visit's statement (O9): the header, every
 * charge and reversal, the receipts, and the totals. Logged as an access to
 * the visit; 404 when there is no visit.
 */
export async function getBill({ prisma, ctx, visitId, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const [row] = await tx.$queryRaw`SELECT ${VISIT_COLUMNS} ${VISIT_FROM} WHERE e.id = ${visitId}::uuid`;
    if (!row) throw problems.notFound();
    const statement = await visitStatement(tx, row.id);
    await recordAccess(tx, "encounter", row.id);
    return {
      visit: {
        id: row.id,
        visitNo: row.visitNo,
        serviceDate: row.serviceDate,
        patient: patientOf(row, today),
        doctor: { fullName: row.doctorName },
        department: { name: row.departmentName },
        payer: { kind: row.payerKind, priceListName: row.priceListName, reference: row.panelReference },
      },
      ...statement,
    };
  });
}

/**
 * GET /opd/visits/:id/orders/recent?serviceIds=: { recent: [{ serviceId, orderedOn, daysAgo }] } (lab slice, L9): the
 * tests among `serviceIds` the patient had ordered on another visit in the last DUPLICATE_TEST_DAYS days, for the order
 * form's warning (it never blocks). 404 unless the caller is the visit's doctor.
 */
export async function recentLabOrders({ prisma, ctx, visitId, staffId, serviceIds, today }) {
  return withTx(prisma, ctx, async (tx) => {
    if (!staffId) throw problems.notFound();
    const own = await repo.ownVisitPatient(tx, visitId, staffId);
    if (!own) throw problems.notFound();
    await recordAccess(tx, "encounter", own.id);
    return { recent: await repo.recentLabOrders(tx, { patientId: own.patientId, encounterId: own.id, serviceIds, today, days: DUPLICATE_TEST_DAYS }) };
  });
}
