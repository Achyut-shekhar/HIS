// Purchase orders (slice 29, E4, workflows Pharmacy and stores step 3). The purchase officer raises an order to a vendor for the main store; raising IS asking for approval
// (kind pharmacy.purchase_order, amount = the total). Every line's pack size and rate come from the vendor's rate contract on the order date: the request never carries a price.
// Lock order: the Idempotency-Key, the contract rows (FOR SHARE), then the numbering counter last; cancel and short-close take the order row FOR UPDATE.
import { formatPaise } from "@his/shared/money";
import { financialYearLabel, hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import {
  EXPECTED_DATE_PROBLEM_TEXT,
  expectedDateProblem,
  isOverdue,
  mayCancelOrder,
  mayReceiveAgainst,
  mayShortClose,
  orderLineTotalPaise,
  orderTotalPaise,
  packsDue,
} from "@his/shared/stores-rules";
import { nextInSeries } from "#platform/numbering/series.js";
import { summaryText } from "#platform/approvals/index.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { aboveYourLimitMarks, recordLimitedAmount } from "../../internal/limits.js";
import { PAGE_SIZE } from "../store-setup/limits-constants.js";
import { decodeCursor, encodeCursor } from "../store-setup/cursor.js";
import * as repo from "./purchasing.repo.js";

export const ORDER_KIND = repo.ORDER_KIND;
export const PURCHASE_ORDER_SCOPE = "pharmacy.purchase_order_raise";
export const ORDER_LOCK = "pharmacy.purchase_order";
const LOCK_TIMEOUT = "5s";
const RECEIVABLE = ["APPROVED", "PARTLY_RECEIVED", "RECEIVED"]; // an order that may be printed
const OWES = ["WAITING", "APPROVED", "PARTLY_RECEIVED"]; // an order that still owes its packs

const rupees = (paise) => `\u20B9${formatPaise(paise)}`;
const can = (caller, code) => caller?.permissions?.get(code)?.all === true;

/** PO/2026-27/000001 from a hospital date and the counter's value. */
export function orderNumber(date, value) {
  const label = financialYearLabel(date); // "2627"
  return `PO/20${label.slice(0, 2)}-${label.slice(2)}/${String(value).padStart(6, "0")}`;
}

const lineView = (l, status) => ({
  id: l.id,
  item: l.item,
  packs: l.packs,
  packSize: l.packSize,
  ratePackPaise: l.ratePackPaise,
  lineTotalPaise: orderLineTotalPaise(l.packs, l.ratePackPaise),
  acceptedPacks: l.acceptedPacks,
  duePacks: OWES.includes(status) ? packsDue(l.packs, l.acceptedPacks) : 0,
  nonFormulary: l.nonFormulary,
});

function summaryOf(row, { today, above }) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    vendor: { id: row.vendorId, name: row.vendorName },
    orderDate: row.orderDate,
    expectedDate: row.expectedDate,
    overdue: isOverdue(row, today),
    lineCount: row.lineCount,
    totalPaise: row.totalPaise,
    raisedBy: row.raisedBy,
    approvalRequestId: row.approvalRequestId,
    blockedBy: above.has(row.id) ? "above_your_limit" : null,
  };
}

/** For waiting orders only: "above_your_limit" for a viewer who can approve orders and whose limit is below the total. */
async function aboveMarks(db, rows, userId) {
  const waiting = rows.filter((r) => r.status === "WAITING");
  const marks = await aboveYourLimitMarks(db, { userId }, "PURCHASE_ORDER", waiting, async (r) => r.totalPaise);
  return new Set(marks.keys());
}

/** One order as GET /pharmacy/purchase-orders/:id answers it (PurchaseOrder). */
export async function orderDetail(db, row, { caller, today }) {
  const lines = (await repo.linesOf(db, [row.id])).get(row.id);
  const above = await aboveMarks(db, [row], caller?.userId);
  const mayCreate = can(caller, "pharmacy.purchase.create");
  return {
    ...summaryOf(row, { today, above }),
    version: row.version,
    note: row.note,
    lines: lines.map((l) => lineView(l, row.status)),
    decidedBy: row.status === "WAITING" ? null : row.decidedBy,
    decidedAt: row.decidedAt,
    closedReason: row.closedReason,
    youCan: {
      cancel: mayCreate && mayCancelOrder(row.status) && (row.status !== "WAITING" || row.createdById === caller?.userId),
      shortClose: mayShortClose(row.status) && (mayCreate || can(caller, "pharmacy.purchase.approve")),
      receive: mayReceiveAgainst(row.status) && can(caller, "pharmacy.receipt.create"),
      print: RECEIVABLE.includes(row.status),
    },
  };
}

/** GET /pharmacy/purchase-orders?status=&vendorId=&cursor= -> { orders, nextCursor }. */
export async function listOrders({ prisma, caller, query, now }) {
  const today = hospitalDate(now());
  let after = null;
  if (query.cursor !== undefined) {
    after = decodeCursor(query.cursor);
    if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const rows = await repo.listOrders(prisma, { status: query.status, vendorId: query.vendorId, after: after && { at: after.at, id: after.id }, limit: PAGE_SIZE + 1, today });
  const shown = rows.slice(0, PAGE_SIZE);
  const above = await aboveMarks(prisma, shown, caller?.userId);
  const last = shown.at(-1);
  return { orders: shown.map((r) => summaryOf(r, { today, above })), nextCursor: rows.length > PAGE_SIZE ? encodeCursor(last.createdText, last.id) : null };
}

/** GET /pharmacy/purchase-orders/:id -> { order }; 404. */
export async function getOrder({ prisma, caller, id, now }) {
  const row = await repo.orderById(prisma, id);
  if (!row) throw problems.notFound();
  return { order: await orderDetail(prisma, row, { caller, today: hospitalDate(now()) }) };
}

/**
 * POST /pharmacy/purchase-orders: raises the order and its approval request. 404 vendor or item; 422 vendor_inactive, item_inactive, validation (the expected date, an
 * order above the backstop); 409 no_rate_contract { lines }, non_formulary_not_approved { lines, itemIds }. Returns { status: 201, replayed, orderId, approvalRequestId }.
 */
export async function raiseOrder({ prisma, ctx, idem, approvals, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const problem = expectedDateProblem(body.expectedDate, today);
      if (problem) throw problems.validation([{ field: "expectedDate", message: EXPECTED_DATE_PROBLEM_TEXT[problem] }]);
      const vendor = await repo.vendorState(tx, body.vendorId);
      if (!vendor) throw problems.notFound();
      if (!vendor.active) throw new HttpProblem(422, PROBLEM.VENDOR_INACTIVE, "This vendor is inactive: orders go to active vendors");
      const store = await repo.mainStore(tx);
      if (!store) throw new Error("pharmacy: the main store is not set up (run the migrations)");
      const itemIds = body.lines.map((l) => l.itemId);
      const facts = await repo.itemFacts(tx, itemIds);
      if (itemIds.some((id) => !facts.has(id))) throw problems.notFound();
      const inactive = itemIds.filter((id) => !facts.get(id).active);
      if (inactive.length > 0) throw new HttpProblem(422, PROBLEM.ITEM_INACTIVE, "An item on this order is inactive", { itemIds: inactive });
      const contracts = await repo.contractsOn(tx, { vendorId: body.vendorId, itemIds, date: today });
      const missing = body.lines.flatMap((l, i) => (contracts.has(l.itemId) ? [] : [i]));
      if (missing.length > 0) {
        throw new HttpProblem(409, PROBLEM.NO_RATE_CONTRACT, "This vendor has no current rate contract for an item on this order", { lines: missing, itemIds: missing.map((i) => body.lines[i].itemId) });
      }
      const nonFormulary = body.lines.flatMap((l, i) => (facts.get(l.itemId).kind === "DRUG" && !facts.get(l.itemId).inFormulary ? [i] : []));
      if (nonFormulary.length > 0) {
        const recent = await repo.itemsWithRecentApprovedUse(tx, nonFormulary.map((i) => body.lines[i].itemId));
        const lacking = nonFormulary.filter((i) => !recent.has(body.lines[i].itemId));
        if (lacking.length > 0) {
          throw new HttpProblem(409, PROBLEM.NON_FORMULARY_NOT_APPROVED, "A non-formulary medicine needs an approved use in the last 30 days", { lines: lacking, itemIds: lacking.map((i) => body.lines[i].itemId) });
        }
      }
      const priced = body.lines.map((l) => ({ itemId: l.itemId, packs: l.packs, contractId: contracts.get(l.itemId).id, packSize: contracts.get(l.itemId).packSize, ratePackPaise: contracts.get(l.itemId).ratePackPaise }));
      let total;
      try {
        total = orderTotalPaise(priced);
      } catch (err) {
        if (err instanceof RangeError) throw problems.validation([{ field: "lines", message: "The order is above the largest value one order may have" }]);
        throw err;
      }
      const number = orderNumber(today, await nextInSeries(tx, { series: "pharmacy.purchase_order", period: financialYearLabel(today) })); // the counter last
      const orderId = await repo.insertOrder(tx, { number, vendorId: body.vendorId, storeId: store.id, orderDate: today, expectedDate: body.expectedDate, note: body.note, totalPaise: total });
      for (const l of priced) await repo.insertLine(tx, { orderId, ...l });
      await approvals.requestApproval(tx, { kind: ORDER_KIND, subjectId: orderId, summary: `Purchase order ${number}: ${summaryText(vendor.name)}, ${priced.length} line${priced.length === 1 ? "" : "s"}, ${rupees(total)}`.slice(0, 200) });
      await recordLimitedAmount(tx, ORDER_KIND, orderId, total);
      return { status: 201, resourceId: orderId };
    });
  });
  return { status: out.status, replayed: out.replayed, orderId: out.resourceId, approvalRequestId: await repo.approvalIdOf(prisma, out.resourceId) };
}

const notChangeable = (status, what) => new HttpProblem(409, PROBLEM.ORDER_NOT_CHANGEABLE, `This order cannot be ${what} now`, { status });

/**
 * POST /pharmacy/purchase-orders/:id/cancel: before anything is received. A waiting order is cancelled by withdrawing its request (only its raiser can); an approved one by the
 * purchase officer. 404; 409 conflict (stale version), order_not_changeable. Returns { order }.
 */
export async function cancelOrder({ prisma, ctx, approvals, auth, actor, caller, id, body, now, ip, requestId }) {
  const head = await repo.orderById(prisma, id);
  if (!head) throw problems.notFound();
  if (!mayCancelOrder(head.status)) throw notChangeable(head.status, "cancelled");
  if (head.version !== body.version) throw problems.conflict();
  if (head.status === "WAITING") {
    await approvals.decide({ prisma, auth, actor, id: head.approvalRequestId, action: "withdraw", note: body.reason, expectedPayloadHash: null, now: now(), ip, requestId });
  } else {
    await withTx(prisma, ctx, async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
      const order = await repo.lockOrder(tx, id);
      if (!order) throw problems.notFound();
      if (!mayCancelOrder(order.status)) throw notChangeable(order.status, "cancelled");
      if (order.version !== body.version) throw problems.conflict();
      await repo.setOrderStatus(tx, { id, status: "CANCELLED", closedReason: body.reason });
    });
  }
  return { order: await orderDetail(prisma, await repo.orderById(prisma, id), { caller, today: hospitalDate(now()) }) };
}

/** POST /pharmacy/purchase-orders/:id/short-close: the rest will not come (after a part receipt). 404; 409 conflict, order_not_changeable. Returns { order }. */
export async function shortCloseOrder({ prisma, ctx, caller, id, body, now }) {
  await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    const order = await repo.lockOrder(tx, id);
    if (!order) throw problems.notFound();
    if (!mayShortClose(order.status)) throw notChangeable(order.status, "short-closed");
    if (order.version !== body.version) throw problems.conflict();
    await repo.setOrderStatus(tx, { id, status: "SHORT_CLOSED", closedReason: body.reason });
  });
  return { order: await orderDetail(prisma, await repo.orderById(prisma, id), { caller, today: hospitalDate(now()) }) };
}
