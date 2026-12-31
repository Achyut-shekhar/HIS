// Stock adjustments as the screens read them (slice 29, E8): from a count, from the write-off of expired stock, from a transit loss. One adjustment = one pharmacy.stock_adjustment
// approval request. Seen by whoever counts the store (their unit; a transit loss also by the receiving store's unit) and by the approvers (hospital-wide).
import { aboveYourLimitMarks } from "../../internal/limits.js";
import * as adjustments from "../../internal/adjustments.js";
import { coveredUnits, covers, holdsAll } from "../../internal/doc-scope.js";
import { problems } from "#platform/http/problem.js";
import { PAGE_SIZE } from "../store-setup/limits-constants.js";
import { decodeCursor, encodeCursor } from "../store-setup/cursor.js";

export const maySeeAdjustment = (caller, a) =>
  holdsAll(caller, "pharmacy.adjustment.approve") || covers(caller, "pharmacy.count.do", a.storeUnitId) || covers(caller, "pharmacy.count.do", a.issueStoreUnitId);

/** AdjustmentSummary fields from a row, with the "above your limit" mark for a viewer who can approve this scope. */
async function summaries(db, caller, rows) {
  const pending = rows.filter((r) => r.status === "PENDING" && r.approvalRequestId);
  const byRequest = new Map(pending.map((r) => [r.approvalRequestId, r]));
  const marks = await aboveYourLimitMarks(db, { userId: caller.userId }, "STOCK_ADJUSTMENT", pending.map((r) => ({ id: r.approvalRequestId })), async (r) => byRequest.get(r.id).valuePaise);
  return rows.map((a) => ({
    id: a.id,
    number: a.number,
    source: a.source,
    status: a.status,
    store: a.store,
    valuePaise: a.valuePaise,
    lineCount: a.lineCount,
    proposedBy: a.proposedBy,
    proposedAt: a.proposedAt,
    decidedBy: a.decidedBy,
    decidedAt: a.decidedAt,
    approvalRequestId: a.approvalRequestId,
    countId: a.countId,
    blockedBy: marks.has(a.approvalRequestId) ? "above_your_limit" : null,
  }));
}
export const adjustmentSummaries = summaries;

/** GET /pharmacy/adjustments -> { adjustments, nextCursor }. */
export async function listAdjustments({ prisma, caller, query }) {
  let after = null;
  if (query.cursor !== undefined) {
    after = decodeCursor(query.cursor);
    if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const visibleUnitIds = holdsAll(caller, "pharmacy.adjustment.approve") ? null : coveredUnits(caller, "pharmacy.count.do");
  if (visibleUnitIds !== null && visibleUnitIds.length === 0) return { adjustments: [], nextCursor: null };
  const rows = await adjustments.listAdjustments(prisma, { source: query.source, status: query.status, storeCode: query.storeCode, visibleUnitIds, after, limit: PAGE_SIZE + 1 });
  const shown = rows.slice(0, PAGE_SIZE);
  return { adjustments: await summaries(prisma, caller, shown), nextCursor: rows.length > PAGE_SIZE ? encodeCursor(shown.at(-1).createdText, shown.at(-1).id) : null };
}

/** The Adjustment of a row (with lines, without onHandNow). */
export async function adjustmentDetail(db, caller, row) {
  const [s] = await summaries(db, caller, [row]);
  const lines = (await adjustments.linesOf(db, [row.id])).get(row.id);
  return { ...s, lines: lines.map(({ onHandNow: _o, ...l }) => l) };
}

/** GET /pharmacy/adjustments/:id -> { adjustment }; 404 unknown or outside the caller's reach. */
export async function getAdjustment({ prisma, caller, id }) {
  const row = await adjustments.adjustmentById(prisma, id);
  if (!row || !maySeeAdjustment(caller, row)) throw problems.notFound();
  return { adjustment: await adjustmentDetail(prisma, caller, row) };
}
