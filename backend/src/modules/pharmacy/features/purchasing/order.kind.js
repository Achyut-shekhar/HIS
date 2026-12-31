// The pharmacy.purchase_order approval kind (slice 29, E4, E10): raising a purchase order IS the request. A decider holds pharmacy.purchase.approve and a purchase limit at or
// above the order's total (the service checks it for an approve and a reject, the inbox marks it, and the database refuses an approval above it: HIS37). Approval rechecks every
// line's contract (still the same pack size and rate, still current) and refuses a changed one (409 rate_contract_changed: reject it and raise it again).
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { limitHooks } from "../../internal/limits.js";
import * as repo from "./purchasing.repo.js";
import { ORDER_KIND, ORDER_LOCK } from "./orders.service.js";

const limits = limitHooks({ kind: ORDER_KIND, amountOf: async (db, request) => repo.orderTotal(db, request.subjectId) });

async function loadOrder(db, id) {
  const row = await repo.orderById(db, id);
  if (!row) throw new Error("pharmacy.purchase_order: no such order"); // never deleted: a bug
  return row;
}

/** What the approver signs: the immutable facts of the order. */
async function payload(db, id) {
  const row = await loadOrder(db, id);
  const lines = (await repo.linesOf(db, [id])).get(id);
  return {
    number: row.number,
    vendorId: row.vendorId,
    orderDate: row.orderDate,
    expectedDate: row.expectedDate,
    note: row.note,
    totalPaise: row.totalPaise,
    lines: lines.map((l) => ({ itemId: l.item.id, contractId: l.contractId, packs: l.packs, packSize: l.packSize, ratePackPaise: l.ratePackPaise })).sort((a, b) => (a.itemId < b.itemId ? -1 : 1)),
  };
}

/**
 * The detail GET /approvals/:id shows: { order: { id, number, status, vendor, orderDate, expectedDate, note, totalPaise, raisedBy, lines: [{ item, packs, packSize, ratePackPaise,
 * lineTotalPaise, nonFormulary }] }, stale: "rate_contract_changed" | null, youAreAboveYourLimit... }.
 */
async function describe(db, request) {
  const row = await loadOrder(db, request.subjectId);
  const lines = (await repo.linesOf(db, [row.id])).get(row.id);
  const changed = request.status === "PENDING" ? new Set(await repo.changedLineItems(db, row.id)) : new Set();
  return {
    order: {
      id: row.id,
      number: row.number,
      status: row.status,
      vendor: { id: row.vendorId, name: row.vendorName },
      orderDate: row.orderDate,
      expectedDate: row.expectedDate,
      note: row.note,
      totalPaise: row.totalPaise,
      raisedBy: row.raisedBy,
      lines: lines.map((l) => ({ item: l.item, packs: l.packs, packSize: l.packSize, ratePackPaise: l.ratePackPaise, lineTotalPaise: l.packs * l.ratePackPaise, nonFormulary: l.nonFormulary, contractChanged: changed.has(l.item.id) })),
    },
    stale: changed.size > 0 ? PROBLEM.RATE_CONTRACT_CHANGED : null,
  };
}

/** For lists: "rate_contract_changed" for a waiting order whose contracts moved, else "above_your_limit" for a viewer whose limit is below the total. */
async function annotate(db, requests, ctx = {}) {
  const changed = await repo.ordersWithChangedContracts(db, requests.filter((r) => r.status === "PENDING").map((r) => r.subjectId));
  const own = new Map(requests.map((r) => [r.id, changed.has(r.subjectId) ? PROBLEM.RATE_CONTRACT_CHANGED : null]));
  return limits.annotate(db, requests, ctx, own);
}

/** Approves: the contracts of every line are rechecked, then the order is APPROVED (the guard reads the approved request). Returns { orderId, number }. */
async function apply(tx, request) {
  const order = await repo.lockOrder(tx, request.subjectId);
  if (!order) throw new Error("pharmacy.purchase_order: no such order");
  if (order.status !== "WAITING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This order has already been decided", { status: order.status });
  const lines = (await repo.linesOf(tx, [order.id])).get(order.id);
  const active = await repo.activeNow(tx, { vendorId: order.vendorId, itemIds: lines.map((l) => l.item.id) });
  const changed = await repo.changedLineItems(tx, order.id);
  if (!active.vendorActive || active.inactiveItemIds.length > 0 || changed.length > 0) {
    throw new HttpProblem(409, PROBLEM.RATE_CONTRACT_CHANGED, "A contract of this order changed, or the vendor or an item was deactivated, since it was raised: reject it and raise it again", {
      itemIds: [...new Set([...changed, ...active.inactiveItemIds])],
    });
  }
  if ((await repo.setOrderStatus(tx, { id: order.id, status: "APPROVED" })) !== 1) throw new Error("pharmacy.purchase_order: the locked order did not change");
  return { orderId: order.id, number: order.number };
}

/** A rejection moves the order to REJECTED; a withdrawal (the raiser, by cancel) to CANCELLED with its reason. */
async function onDecided(tx, request, { action }) {
  const order = await repo.lockOrder(tx, request.subjectId);
  if (!order || order.status !== "WAITING") throw new Error("pharmacy.purchase_order: the decided order was not waiting");
  if (action === "reject") await repo.setOrderStatus(tx, { id: order.id, status: "REJECTED" });
  else await repo.setOrderStatus(tx, { id: order.id, status: "CANCELLED", closedReason: (request.decisionNote ?? "").trim().length >= 3 ? request.decisionNote.trim().slice(0, 200) : "Withdrawn by the purchase officer" });
}

export const purchaseOrderKind = Object.freeze({
  kind: ORDER_KIND,
  title: "Purchase order",
  approvePermission: "pharmacy.purchase.approve",
  readPermission: "pharmacy.purchase.read",
  lockName: ORDER_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  checkDecider: limits.checkDecider,
  canDecideFor: limits.canDecideFor,
  apply,
  onDecided,
});
