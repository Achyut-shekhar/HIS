// Issues and transfers (slice 29, E7, workflows Pharmacy and stores step 5). The store keeper issues from the MAIN store against an indent, batches earliest expiry first (expired skipped), or
// closes a line with a reason. To a consuming unit the stock leaves the main store at issue (ledger ISSUE) and the unit acknowledges what arrived (no stock moves). To a unit that holds a store
// (PHARMACY, OT) it is a transfer in two steps through the TRANSIT store: at issue TRANSFER_OUT (MAIN) and TRANSFER_IN (TRANSIT); when the store receives, TRANSFER_OUT (TRANSIT) and TRANSFER_IN
// (the store) for the units received, and a shortfall becomes a transit-loss adjustment (approval kind pharmacy.stock_adjustment) for the units still in TRANSIT.
// Lock order: the Idempotency-Key, the indent or issue row, its lines or rows, the balance rows (batch id order, MAIN then TRANSIT then the store), then the numbering counter last.
import { PROBLEM } from "@his/shared/problems";
import { indentStatusFromLines, planIssue, shortfall, TRANSIT_LOSS_REASON } from "@his/shared/stores-rules";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { createAdjustment } from "../../internal/adjustments.js";
import { coveredUnits, covers, holdsAll, nextDocNumber } from "../../internal/doc-scope.js";
import { lockBatches, lockStock, postMovements } from "../../internal/stock-ledger.js";
import { PAGE_SIZE } from "../store-setup/limits-constants.js";
import { decodeCursor, encodeCursor } from "../store-setup/cursor.js";
import * as repo from "./indents.repo.js";

export const ISSUE_SCOPE = "pharmacy.issue_make";
export const TRANSFER_RECEIVE_SCOPE = "pharmacy.transfer_receive";
const LOCK_TIMEOUT = "5s";

const rowAnswer = (r) => ({ id: r.id, lineId: r.lineId, item: r.item, batchId: r.batchId, batchNo: r.batchNo, expiryDate: r.expiryDate, units: r.units, receivedUnits: r.receivedUnits });
const summaryOf = (s) => ({
  id: s.id,
  number: s.number,
  status: s.status,
  indentId: s.indentId,
  indentNumber: s.indentNumber,
  toUnit: s.toUnit,
  toStore: s.toStore,
  issuedAt: s.issuedAt,
  issuedBy: s.issuedBy,
  totalUnits: s.totalUnits,
  short: s.short,
  shortUnits: s.shortUnits,
});

/** The receiving store's people receive a transfer, never the person who issued it (the two-step transfer is a second person confirming what arrived). */
const mayReceive = (caller, s) => s.status === "IN_TRANSIT" && s.issuedUserId !== caller.userId && covers(caller, "pharmacy.count.do", s.toStoreUnitId);

/** One issue with its rows (Issue). */
export async function issueDetail(db, s, { caller }) {
  const rows = (await repo.rowsOf(db, [s.id])).get(s.id);
  return {
    ...summaryOf(s),
    version: s.version,
    rows: rows.map(rowAnswer),
    shortReason: s.shortReason,
    receivedAt: s.receivedAt,
    receivedBy: s.receivedBy,
    youCan: {
      acknowledge: s.status === "ISSUED" && covers(caller, "pharmacy.indent.create", s.toUnit.id),
      receive: mayReceive(caller, s),
    },
  };
}

/** May the caller see this issue? The store keeper any; a unit's people the issues to their units (indent.read); a receiving store's people their transfers (count.do). */
const maySee = (caller, s) => holdsAll(caller, "pharmacy.issue") || covers(caller, "pharmacy.indent.read", s.toUnit.id) || (s.toStoreUnitId !== null && covers(caller, "pharmacy.count.do", s.toStoreUnitId));

const decodeAfter = (cursor) => {
  if (cursor === undefined) return null;
  const after = decodeCursor(cursor);
  if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  return after;
};

/** GET /pharmacy/issues?status=&toUnitId=&short=&cursor= -> { issues, nextCursor }. */
export async function listIssues({ prisma, caller, query }) {
  const after = decodeAfter(query.cursor);
  const visibleUnitIds = holdsAll(caller, "pharmacy.issue") ? null : coveredUnits(caller, "pharmacy.indent.read");
  if (visibleUnitIds !== null && visibleUnitIds.length === 0) return { issues: [], nextCursor: null };
  const rows = await repo.listIssues(prisma, { status: query.status, toUnitId: query.toUnitId, short: query.short === "1", visibleUnitIds, after, limit: PAGE_SIZE + 1 });
  const shown = rows.slice(0, PAGE_SIZE);
  const last = shown.at(-1);
  return { issues: shown.map(summaryOf), nextCursor: rows.length > PAGE_SIZE ? encodeCursor(last.createdText, last.id) : null };
}

/** GET /pharmacy/issues/:id -> { issue }; 404 unknown or outside the caller's reach. */
export async function getIssue({ prisma, caller, id }) {
  const s = await repo.issueById(prisma, id);
  if (!s || !maySee(caller, s)) throw problems.notFound();
  return { issue: await issueDetail(prisma, s, { caller }) };
}

/**
 * POST /pharmacy/indents/:id/issues: issues units per line (earliest expiry first; expired batches skipped) and/or closes lines with a reason. 404; 409 indent_not_open, conflict (stale version),
 * issue_over_request { lines } (more than is still requested, or the line is closed), insufficient_stock { lines, available }; 422 validation (a line not on this indent). Returns
 * { status, replayed, issueId (null when nothing was issued: the request only closed lines), indentId }.
 */
export async function makeIssue({ prisma, ctx, idem, indentId, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const head = await repo.lockIndent(tx, indentId);
      if (!head) throw problems.notFound();
      if (head.status !== "SUBMITTED" && head.status !== "PARTLY_ISSUED") throw new HttpProblem(409, PROBLEM.INDENT_NOT_OPEN, "This indent is closed or cancelled", { status: head.status });
      if (head.version !== body.version) throw problems.conflict();
      const lines = await repo.lockLines(tx, indentId);
      const byId = new Map(lines.map((l) => [l.id, l]));
      const unknown = body.lines.flatMap((l, i) => (byId.has(l.lineId) ? [] : [{ field: `lines.${i}.lineId`, message: "This line is not on the indent" }]));
      if (unknown.length > 0) throw problems.validation(unknown);
      const main = await repo.mainStore(tx);
      if (!main) throw new Error("pharmacy: the main store is not set up (run the migrations)");
      const transit = await repo.transitStore(tx);
      const toStore = await repo.transferStoreOfUnit(tx, head.unitId);
      if (toStore && !transit) throw new Error("pharmacy: the in-transit store is not set up (run the migrations)");
      const wanting = body.lines.filter((l) => l.units > 0);
      const stock = await lockStock(tx, main.id, [...new Set(wanting.map((l) => byId.get(l.lineId).item.id))]);
      // Plan every line first: the units asked, against what is still requested and what is in date in stock.
      const over = [];
      const short = [];
      const plan = [];
      for (const [i, l] of body.lines.entries()) {
        const line = byId.get(l.lineId);
        const remaining = line.closeReason !== null ? 0 : line.requested - line.issued;
        if (l.units > remaining) {
          over.push(i);
          continue;
        }
        if (l.units > 0) {
          const picked = planIssue(stock.filter((b) => b.itemId === line.item.id), l.units, today);
          if (!picked.ok) {
            short.push({ index: i, available: picked.available });
            continue;
          }
          plan.push({ line, units: l.units, picks: picked.picks, close: l.close });
        } else {
          if (line.closeReason !== null) over.push(i);
          else plan.push({ line, units: 0, picks: [], close: l.close });
        }
      }
      if (over.length > 0) throw new HttpProblem(409, PROBLEM.ISSUE_OVER_REQUEST, "A line asks for more than is still requested", { lines: over });
      if (short.length > 0) throw new HttpProblem(409, PROBLEM.INSUFFICIENT_STOCK, "The main store does not have that many units in date", { lines: short.map((s) => s.index), available: short.map((s) => s.available) });
      // The units this request actually takes were taken off the working copy above; the real balances are still locked.
      const totalUnits = plan.reduce((sum, p) => sum + p.units, 0);
      let issueId = null;
      if (totalUnits > 0) {
        const number = await nextDocNumber(tx, { series: "pharmacy.issue", prefix: "ISS", today }); // the counter last
        issueId = await repo.insertIssue(tx, { number, indentId, toUnitId: head.unitId, toStoreId: toStore?.id ?? null, status: toStore ? "IN_TRANSIT" : "ISSUED" });
        const outs = [];
        const ins = [];
        for (const p of plan) {
          for (const pick of p.picks) {
            const rowId = await repo.insertRow(tx, { issueId, lineId: p.line.id, itemId: p.line.item.id, batchId: pick.batchId, units: pick.quantity });
            if (toStore) {
              outs.push({ batchId: pick.batchId, quantity: -pick.quantity, reason: "TRANSFER_OUT", sourceId: rowId });
              ins.push({ batchId: pick.batchId, quantity: pick.quantity, reason: "TRANSFER_IN", sourceId: rowId });
            } else {
              outs.push({ batchId: pick.batchId, quantity: -pick.quantity, reason: "ISSUE", sourceId: rowId });
            }
          }
        }
        await postMovements(tx, main.id, outs);
        if (toStore) {
          await lockBatches(tx, transit.id, ins.map((m) => m.batchId));
          await postMovements(tx, transit.id, ins);
        }
      }
      for (const p of plan) await repo.updateLine(tx, { id: p.line.id, issuedMore: p.units, closeReason: p.close?.reason ?? null, closeNote: p.close?.note ?? null });
      const after = (await repo.linesOf(tx, [indentId])).get(indentId).map((l) => ({ requested: l.requested, issued: l.issued, closed: l.closeReason !== null }));
      await repo.setIndentStatus(tx, { id: indentId, status: indentStatusFromLines(after) });
      return { status: 201, resourceId: issueId ?? indentId };
    });
  });
  const issue = await repo.issueById(prisma, out.resourceId);
  return { status: out.status, replayed: out.replayed, issueId: issue ? issue.id : null, indentId: issue ? issue.indentId : out.resourceId };
}

/** Per issue line the units issued: Map<lineId, [row]>. */
const rowsByLine = (rows) => {
  const m = new Map();
  for (const r of rows) m.set(r.lineId, [...(m.get(r.lineId) ?? []), r]);
  return m;
};

/**
 * POST /pharmacy/issues/:id/acknowledge: the consuming unit confirms what it received per line (at most issued); less needs a reason. No stock moves. 404 an issue to a store or outside the
 * grant; 409 issue_state_changed; 422 validation. Returns { issue }.
 */
export async function acknowledgeIssue({ prisma, ctx, caller, id, body }) {
  await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    const head = await repo.lockIssue(tx, id);
    if (!head || head.toStoreId !== null || !covers(caller, "pharmacy.indent.create", head.toUnitId)) throw problems.notFound();
    if (head.status !== "ISSUED" || head.version !== body.version) throw new HttpProblem(409, PROBLEM.ISSUE_STATE_CHANGED, "This issue was already acknowledged or changed: reload it");
    const rows = (await repo.rowsOf(tx, [id])).get(id);
    const byLine = rowsByLine(rows);
    const given = new Map(body.lines.map((l) => [l.lineId, l.receivedUnits]));
    const bad = [];
    if (body.lines.some((l) => !byLine.has(l.lineId)) || [...byLine.keys()].some((lineId) => !given.has(lineId))) bad.push({ field: "lines", message: "Confirm every line of the issue" });
    for (const [i, l] of body.lines.entries()) {
      const issued = (byLine.get(l.lineId) ?? []).reduce((sum, r) => sum + r.units, 0);
      if (l.receivedUnits > issued) bad.push({ field: `lines.${i}.receivedUnits`, message: "More was received than was issued" });
    }
    if (bad.length > 0) throw problems.validation(bad);
    // Spread each line's received units over its rows, earliest first.
    const perRow = [];
    for (const [lineId, lineRows] of byLine) {
      let left = given.get(lineId);
      for (const r of lineRows) {
        const take = Math.min(left, r.units);
        perRow.push({ id: r.id, units: r.units, received: take });
        left -= take;
      }
    }
    const { short } = shortfall(perRow.map((r) => ({ issued: r.units, received: r.received })));
    if (short && body.reason === null) throw problems.validation([{ field: "reason", message: "Say why less was received (at least 3 characters)" }]);
    for (const r of perRow) await repo.setRowReceived(tx, { id: r.id, receivedUnits: r.received });
    await repo.setIssueReceived(tx, { id, status: "ACKNOWLEDGED", shortReason: short ? body.reason : null });
  });
  return getIssue({ prisma, caller, id });
}

// ---- Transfers: an issue to a store (the transfer id is the issue id).
const maySeeTransfer = (caller, s) => s.toStore !== null && covers(caller, "pharmacy.count.do", s.toStoreUnitId);

/** GET /pharmacy/transfers?status=&storeCode= -> { transfers: [Issue] } (IN_TRANSIT first, then newest, at most 100). */
export async function listTransfers({ prisma, caller, query }) {
  const storeUnitIds = coveredUnits(caller, "pharmacy.count.do");
  if (storeUnitIds !== null && storeUnitIds.length === 0) return { transfers: [] };
  const rows = await repo.listIssues(prisma, { status: query.status, transfersOnly: true, storeUnitIds, storeCode: query.storeCode, inTransitFirst: true, after: null, limit: 100 });
  const rowsById = await repo.rowsOf(prisma, rows.map((r) => r.id));
  return {
    transfers: rows.map((s) => ({
      ...summaryOf(s),
      version: s.version,
      rows: rowsById.get(s.id).map(rowAnswer),
      shortReason: s.shortReason,
      receivedAt: s.receivedAt,
      receivedBy: s.receivedBy,
      youCan: { acknowledge: false, receive: mayReceive(caller, s) },
    })),
  };
}

/** GET /pharmacy/transfers/:id -> { transfer: Issue }; 404 unknown, not a transfer, or outside the grant. */
export async function getTransfer({ prisma, caller, id }) {
  const s = await repo.issueById(prisma, id);
  if (!s || !maySeeTransfer(caller, s)) throw problems.notFound();
  return { transfer: await issueDetail(prisma, s, { caller }) };
}

/**
 * POST /pharmacy/transfers/:id/receive: the receiving store confirms every batch row (at most issued); the received units move from TRANSIT into the store; a shortfall needs a reason and
 * raises a transit-loss adjustment for the units still in TRANSIT. 404; 409 issue_state_changed; 422 validation. Returns { replayed, status, issueId, adjustment }.
 */
export async function receiveTransfer({ prisma, ctx, idem, approvals, caller, id, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const head = await repo.lockIssue(tx, id);
      if (!head || head.toStoreId === null) throw problems.notFound();
      const issue = await repo.issueById(tx, id);
      if (!maySeeTransfer(caller, issue)) throw problems.notFound();
      if (head.issuedUserId === caller.userId) throw problems.forbidden(); // the issuer never receives (HIS38 in the database)
      if (head.status !== "IN_TRANSIT" || head.version !== body.version) throw new HttpProblem(409, PROBLEM.ISSUE_STATE_CHANGED, "This transfer was already received or changed: reload it");
      const rows = (await repo.rowsOf(tx, [id])).get(id);
      const given = new Map(body.rows.map((r) => [r.rowId, r.receivedUnits]));
      const bad = [];
      if (body.rows.some((r) => !rows.some((x) => x.id === r.rowId)) || rows.some((r) => !given.has(r.id))) bad.push({ field: "rows", message: "Confirm every batch of the transfer" });
      for (const [i, r] of body.rows.entries()) {
        const row = rows.find((x) => x.id === r.rowId);
        if (row && r.receivedUnits > row.units) bad.push({ field: `rows.${i}.receivedUnits`, message: "More was received than was issued" });
      }
      if (bad.length > 0) throw problems.validation(bad);
      const { short } = shortfall(rows.map((r) => ({ issued: r.units, received: given.get(r.id) })));
      if (short && body.reason === null) throw problems.validation([{ field: "reason", message: "Say why less was received (at least 3 characters)" }]);
      const transit = await repo.transitStore(tx);
      const store = await repo.transferStoreOfUnit(tx, issue.toStoreUnitId);
      if (!transit || !store) throw new Error("pharmacy: the transit or the receiving store is not set up");
      // Lock the balance rows (TRANSIT first, then the store, each in batch id order) before the counter of the adjustment's number.
      const batchIds = [...new Set(rows.map((r) => r.batchId))];
      const inTransit = new Map((await lockBatches(tx, transit.id, batchIds)).map((b) => [b.batchId, b.onHand]));
      await lockBatches(tx, store.id, batchIds);
      const needed = new Map();
      for (const r of rows) needed.set(r.batchId, (needed.get(r.batchId) ?? 0) + r.units);
      if ([...needed].some(([batchId, units]) => (inTransit.get(batchId) ?? 0) < units)) throw new Error("pharmacy transfer: the transit store holds fewer units than were issued"); // the ledger's own invariant
      for (const r of rows) await repo.setRowReceived(tx, { id: r.id, receivedUnits: given.get(r.id) });
      await repo.setIssueReceived(tx, { id, status: "RECEIVED", shortReason: short ? body.reason : null });
      const outs = [];
      const ins = [];
      for (const r of rows) {
        const got = given.get(r.id);
        if (got < 1) continue;
        outs.push({ batchId: r.batchId, quantity: -got, reason: "TRANSFER_OUT", sourceId: r.leg2Id });
        ins.push({ batchId: r.batchId, quantity: got, reason: "TRANSFER_IN", sourceId: r.leg2Id });
      }
      await postMovements(tx, transit.id, outs);
      await postMovements(tx, store.id, ins);
      let adjustment = null;
      if (short) {
        adjustment = await createAdjustment(tx, approvals, {
          source: "TRANSIT_LOSS",
          storeId: transit.id,
          storeName: "In transit",
          issueId: id,
          today,
          lines: rows
            .filter((r) => given.get(r.id) < r.units)
            .map((r) => ({ batchId: r.batchId, differenceUnits: -(r.units - given.get(r.id)), reason: TRANSIT_LOSS_REASON, note: body.reason, issueRowId: r.id })),
        });
      }
      return { status: 200, resourceId: adjustment?.adjustmentId ?? id };
    });
  });
  return { replayed: out.replayed, status: out.status, resourceId: out.resourceId };
}
