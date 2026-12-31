// The pharmacy.stock_adjustment approval kind (slice 29, E8, E10): a count's differences, a write-off of expired stock, or a transit loss, raised as ONE request whose amount is the adjustment's
// value (a decider holds pharmacy.adjustment.approve and a STOCK_ADJUSTMENT limit at or above it; the service checks approve and reject, the inbox marks it, the database refuses it: HIS37).
// Approval posts an ADJUSTMENT movement per line (ascending batch id, source = the line) in the approver's transaction. A movement that would take a balance below zero is refused
// (409 stock_changed { lines, lineIds }): the stock moved since the count, so reject it and count that batch again. A positive adjustment only on a batch the store has a record of (the ledger guard, HIS38).
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import * as adjustments from "../../internal/adjustments.js";
import { limitHooks } from "../../internal/limits.js";
import { lockBatches, postMovements } from "../../internal/stock-ledger.js";

const limits = limitHooks({ kind: adjustments.ADJUSTMENT_KIND, amountOf: async (db, request) => (await adjustments.adjustmentById(db, request.subjectId))?.valuePaise ?? 0 });

async function loadAdjustment(db, id) {
  const row = await adjustments.adjustmentById(db, id);
  if (!row) throw new Error("pharmacy.stock_adjustment: no such adjustment"); // never deleted: a bug
  return row;
}

/** What the approver signs: the immutable facts of the adjustment. */
async function payload(db, id) {
  const row = await loadAdjustment(db, id);
  const lines = (await adjustments.linesOf(db, [id])).get(id);
  return {
    number: row.number,
    source: row.source,
    storeId: row.store.id,
    valuePaise: row.valuePaise,
    lines: lines.map((l) => ({ batchId: l.batchId, differenceUnits: l.differenceUnits, reason: l.reason })).sort((a, b) => (a.batchId < b.batchId ? -1 : 1)),
  };
}

/** The detail GET /approvals/:id shows: { adjustment: { id, number, source, store, valuePaise, proposedBy, lines: [{ item, batchNo, expiryDate, differenceUnits, reason, note, valuePaise, onHandNow }] }, stale: "stock_changed" | null }. */
async function describe(db, request, { actor } = {}) {
  const approver = actor?.mayApprove?.({ approvePermission: "pharmacy.adjustment.approve" }) === true; // on-hand now is for approvers only (blind counts, ST-M5)
  const row = await loadAdjustment(db, request.subjectId);
  const lines = (await adjustments.linesOf(db, [row.id])).get(row.id);
  const stale = request.status === "PENDING" && lines.some((l) => l.onHandNow + l.differenceUnits < 0);
  return {
    adjustment: {
      id: row.id,
      number: row.number,
      source: row.source,
      store: row.store,
      valuePaise: row.valuePaise,
      proposedBy: row.proposedBy,
      lines: lines.map((l) => ({ item: l.item, batchNo: l.batchNo, expiryDate: l.expiryDate, differenceUnits: l.differenceUnits, reason: l.reason, note: l.note, valuePaise: l.valuePaise, ...(approver ? { onHandNow: l.onHandNow } : {}) })),
    },
    stale: stale ? PROBLEM.STOCK_CHANGED : null,
  };
}

/** For lists: "stock_changed" for a waiting adjustment that would now take a batch below zero, else "above_your_limit" for a viewer whose limit is below the value. */
async function annotate(db, requests, ctx = {}) {
  const negative = await adjustments.adjustmentsGoingNegative(db, requests.filter((r) => r.status === "PENDING").map((r) => r.subjectId));
  const own = new Map(requests.map((r) => [r.id, negative.has(r.subjectId) ? PROBLEM.STOCK_CHANGED : null]));
  return limits.annotate(db, requests, ctx, own);
}

/** Approves: lock the adjustment, then the balance rows of its batches in ascending id, refuse a movement below zero, post the movements, close the count. */
async function apply(tx, request, { now } = {}) {
  void now;
  const a = await adjustments.lockAdjustment(tx, request.subjectId);
  if (!a) throw new Error("pharmacy.stock_adjustment: no such adjustment");
  if (a.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This adjustment has already been decided", { status: a.status });
  const lines = [...(await adjustments.linesOf(tx, [a.id])).get(a.id)].sort((x, y) => (x.batchId < y.batchId ? -1 : x.batchId > y.batchId ? 1 : 0));
  const locked = new Map((await lockBatches(tx, a.storeId, lines.map((l) => l.batchId))).map((b) => [b.batchId, b.onHand]));
  const bad = lines.flatMap((l, i) => ((locked.get(l.batchId) ?? 0) + l.differenceUnits < 0 ? [i] : []));
  if (bad.length > 0) {
    throw new HttpProblem(409, PROBLEM.STOCK_CHANGED, "The stock moved since the count, so this would take a batch below zero: reject it and count that batch again", { lines: bad, lineIds: bad.map((i) => lines[i].id) });
  }
  await adjustments.setAdjustmentStatus(tx, { id: a.id, status: "APPROVED" });
  await postMovements(tx, a.storeId, lines.map((l) => ({ batchId: l.batchId, quantity: l.differenceUnits, reason: "ADJUSTMENT", sourceId: l.id })));
  if (a.countId) await tx.$executeRaw`UPDATE pharmacy_stock_count SET status = 'CLOSED', version = version + 1 WHERE id = ${a.countId}::uuid AND status = 'SUBMITTED'`;
  return { adjustmentId: a.id };
}

/** A rejection (or withdrawal) closes the adjustment; its count becomes REJECTED. A rejected transit loss stays unresolved: the units remain in the in-transit store. */
async function onDecided(tx, request, { action }) {
  const a = await adjustments.lockAdjustment(tx, request.subjectId);
  if (action === "withdraw" && a?.source === "COUNT") throw new HttpProblem(409, PROBLEM.CONFLICT, "A count's adjustment is decided by an approver: ask them to reject it");
  if (!a || a.status !== "PENDING") throw new Error("pharmacy.stock_adjustment: the decided adjustment was not pending");
  await adjustments.setAdjustmentStatus(tx, { id: a.id, status: action === "reject" ? "REJECTED" : "WITHDRAWN" });
  if (a.countId) await tx.$executeRaw`UPDATE pharmacy_stock_count SET status = 'REJECTED', version = version + 1 WHERE id = ${a.countId}::uuid AND status = 'SUBMITTED'`;
}

export const adjustmentKind = Object.freeze({
  kind: adjustments.ADJUSTMENT_KIND,
  title: "Stock adjustment",
  approvePermission: "pharmacy.adjustment.approve",
  readPermission: "pharmacy.count.do",
  lockName: adjustments.ADJUSTMENT_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  checkDecider: limits.checkDecider,
  canDecideFor: limits.canDecideFor,
  apply,
  onDecided,
});
