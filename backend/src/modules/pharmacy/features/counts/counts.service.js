// Stock counts (slice 29, E8, workflows Pharmacy and stores step 10). Someone whose grant covers the store's unit starts a count of a store (MAIN, PHARMACY or OT; never TRANSIT), of all items or one
// item kind; one count is OPEN per store. Entry is BLIND: the counter sees the item, batch and expiry, never the system quantity (the answer of an OPEN count never carries it). Entering a line
// stamps the time and, in the database, the store's ledger total of the batch at that moment, read while the batch's balance row is locked: a dispense made after the counting is never a difference.
// Submitting needs a reason for every difference and raises ONE stock adjustment (kind pharmacy.stock_adjustment, amount = its value) for the approval within the approver's limit.
// Lock order: the Idempotency-Key, the store row, the count row, the balance rows (batch id order), the lines, then the numbering counter last.
import { COUNT_ITEM_KINDS, MAX_COUNT_UNITS, isCountableStore } from "@his/shared/stores-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { createAdjustment } from "../../internal/adjustments.js";
import { coveredUnits, covers, holdsAll, nextDocNumber } from "../../internal/doc-scope.js";
import { lockBatches } from "../../internal/stock-ledger.js";
import { PAGE_SIZE } from "../store-setup/limits-constants.js";
import { decodeCursor, encodeCursor } from "../store-setup/cursor.js";
import * as repo from "./counts.repo.js";

export const COUNT_START_SCOPE = "pharmacy.count_start";
export const COUNT_UNRECORDED_SCOPE = "pharmacy.count_unrecorded";
export const COUNT_SUBMIT_SCOPE = "pharmacy.count_submit";
const LOCK_TIMEOUT = "5s";
void COUNT_ITEM_KINDS;

/** Counts are seen by whoever counts the store (their unit) and by the approvers of adjustments (hospital-wide). */
export const maySeeCount = (caller, storeUnitId) => covers(caller, "pharmacy.count.do", storeUnitId) || holdsAll(caller, "pharmacy.adjustment.approve");

const summaryOf = (c) => ({ id: c.id, number: c.number, status: c.status, store: c.store, itemKind: c.itemKind, startedAt: c.startedAt, startedBy: c.startedBy, lineCount: c.lineCount, countedCount: c.countedCount, adjustmentId: c.adjustmentId });

/** One count as the screens show it (Count). While OPEN no line carries the system quantity or a difference (blind entry, ST13). */
export async function countDetail(db, c, { caller }) {
  const [lines, unrecorded] = await Promise.all([repo.linesOf(db, c.id), repo.unrecordedOf(db, c.id)]);
  const open = c.status === "OPEN";
  const blind = open || c.status === "CANCELLED"; // a cancelled count never shows the system figures either: the counter could recount at them
  const mine = covers(caller, "pharmacy.count.do", c.storeUnitId);
  return {
    ...summaryOf(c),
    version: c.version,
    lines: lines.map((l) => ({
      id: l.id,
      item: l.item,
      batchId: l.batchId,
      batchNo: l.batchNo,
      expiryDate: l.expiryDate,
      countedUnits: l.countedUnits,
      countedAt: l.countedAt,
      revealed: l.revealed,
      ...(blind
        ? {}
        : {
            systemUnits: l.systemUnits,
            differenceUnits: l.countedUnits === null || l.systemUnits === null ? null : l.countedUnits - l.systemUnits,
            reason: l.reason,
            note: l.note,
          }),
    })),
    unrecorded,
    youCan: { record: open && mine, submit: open && mine, cancel: open && mine },
  };
}

const decodeAfter = (cursor) => {
  if (cursor === undefined) return null;
  const after = decodeCursor(cursor);
  if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  return after;
};

/** GET /pharmacy/counts?storeCode=&status=&cursor= -> { counts, nextCursor }. */
export async function listCounts({ prisma, caller, query }) {
  const after = decodeAfter(query.cursor);
  const visibleUnitIds = holdsAll(caller, "pharmacy.adjustment.approve") ? null : coveredUnits(caller, "pharmacy.count.do");
  if (visibleUnitIds !== null && visibleUnitIds.length === 0) return { counts: [], nextCursor: null };
  const rows = await repo.listCounts(prisma, { storeCode: query.storeCode, status: query.status, visibleUnitIds, after, limit: PAGE_SIZE + 1 });
  const shown = rows.slice(0, PAGE_SIZE);
  const last = shown.at(-1);
  return { counts: shown.map(summaryOf), nextCursor: rows.length > PAGE_SIZE ? encodeCursor(last.createdText, last.id) : null };
}

/** GET /pharmacy/counts/:id -> { count }; 404 unknown or outside the caller's reach. */
export async function getCount({ prisma, caller, id }) {
  const c = await repo.countById(prisma, id);
  if (!c || !maySeeCount(caller, c.storeUnitId)) throw problems.notFound();
  return { count: await countDetail(prisma, c, { caller }) };
}

/** A count the caller may count: 404 unknown or outside the grant; 409 count_not_open when it is not OPEN. Returns the locked head and the view. */
async function openCountOf(tx, caller, id) {
  const head = await repo.lockCount(tx, id);
  if (!head) throw problems.notFound();
  const c = await repo.countById(tx, id);
  if (!covers(caller, "pharmacy.count.do", c.storeUnitId)) throw problems.notFound();
  if (head.status !== "OPEN") throw new HttpProblem(409, PROBLEM.COUNT_NOT_OPEN, "This count is no longer open", { status: head.status });
  return { head, count: c };
}

/** POST /pharmacy/counts: starts a count. 404 store unknown or outside the grant; 409 store_not_countable (TRANSIT), count_open { countId }. Returns { status, replayed, countId }. */
export async function startCount({ prisma, ctx, idem, caller, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const store = await repo.storeByCode(tx, body.storeCode);
      if (!store) throw problems.notFound();
      if (!isCountableStore(store.kind)) throw new HttpProblem(409, PROBLEM.STORE_NOT_COUNTABLE, "The in-transit store is never counted");
      if (!covers(caller, "pharmacy.count.do", store.unitId)) throw problems.notFound();
      await repo.lockStoreRow(tx, store.id);
      const open = await repo.openCountOf(tx, store.id);
      if (open) throw new HttpProblem(409, PROBLEM.COUNT_OPEN, "This store already has a count that is not finished (open, or waiting for its adjustment to be decided)", { countId: open.id, status: open.status });
      const number = await nextDocNumber(tx, { series: "pharmacy.count", prefix: "CNT", today }); // the counter last
      const countId = await repo.insertCount(tx, { number, storeId: store.id, itemKind: body.itemKind });
      await repo.insertSheet(tx, { countId, storeId: store.id, itemKind: body.itemKind });
      return { status: 201, resourceId: countId };
    });
  });
  return { status: out.status, replayed: out.replayed, countId: out.resourceId };
}

/** PUT /pharmacy/counts/:id/lines: records counted units per line, again later overwriting. 404; 409 count_not_open; 422 a line not of this count. Returns { count }. */
export async function recordCount({ prisma, ctx, caller, id, body }) {
  await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    const { head } = await openCountOf(tx, caller, id);
    const lines = await repo.linesByIds(tx, { countId: id, lineIds: body.entries.map((e) => e.lineId) });
    if (lines.length !== body.entries.length) throw problems.validation([{ field: "entries", message: "A line is not on this count" }]);
    // Hold the batches' balance rows still while their system quantity is read (the database stamps it with the counted units).
    await lockBatches(tx, head.storeId, lines.map((l) => l.batchId));
    const counted = new Map(body.entries.map((e) => [e.lineId, e.countedUnits]));
    // A figure a submit named as different is final (ST13: otherwise the counter could try figures until the difference disappears).
    const frozen = lines.filter((l) => l.revealed && l.countedUnits !== counted.get(l.id)).map((l) => l.id);
    if (frozen.length > 0) throw new HttpProblem(409, PROBLEM.COUNT_LINE_FROZEN, "A submit named this line as different, so its counted figure is final: add its reason, or reject the adjustment and count again", { lines: frozen });
    for (const l of lines) if (!l.revealed) await repo.setCounted(tx, { id: l.id, countedUnits: counted.get(l.id) }); // a frozen line is re-sent unchanged: nothing to write
  });
  return getCount({ prisma, caller, id });
}

/** POST /pharmacy/counts/:id/unrecorded-batches: notes a batch the store has no record of (never added to stock). 404; 409 count_not_open; 422 the store has a record of that batch. Returns { replayed, status }. */
export async function noteUnrecorded({ prisma, ctx, idem, caller, id, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const { head } = await openCountOf(tx, caller, id);
      const item = await repo.itemFacts(tx, body.itemId);
      if (!item) throw problems.notFound();
      if (await repo.storeKnowsBatch(tx, { storeId: head.storeId, itemId: item.id, batchNo: body.batchNo })) {
        throw problems.validation([{ field: "batchNo", message: "The store has a record of this batch: count it on its line" }]);
      }
      await repo.insertUnrecorded(tx, { countId: id, itemId: item.id, batchNo: body.batchNo, expiryDate: body.expiryDate, units: body.units, note: body.note });
      return { status: 201, resourceId: id };
    });
  });
  return { status: out.status, replayed: out.replayed };
}

/**
 * POST /pharmacy/counts/:id/submit: every difference needs its reason; with differences it raises one adjustment for approval, with none the count closes. 404; 409 count_not_open,
 * conflict (stale version), count_lines_missing { lines: [count line ids] } (a line not counted, or a difference without a reason); 422 a reason for a line not of this count; 422 a difference
 * above what a movement can carry. Returns { status, replayed, countId }.
 */
export async function submitCount({ prisma, ctx, idem, approvals, caller, id, body, today }) {
  try {
    return await submitCountOnce({ prisma, ctx, idem, approvals, caller, id, body, today });
  } catch (e) {
    if (!(e instanceof RevealedLines)) throw e;
    await withTx(prisma, ctx, async (tx) => {
      await repo.lockCount(tx, id);
      await repo.markRevealed(tx, e.lineIds);
    });
    throw new HttpProblem(409, PROBLEM.COUNT_LINES_MISSING, "Give the reason of every difference", { lines: e.lineIds });
  }
}
class RevealedLines extends Error {
  constructor(lineIds) {
    super("count lines revealed");
    this.lineIds = lineIds;
  }
}
async function submitCountOnce({ prisma, ctx, idem, approvals, caller, id, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const { head, count } = await openCountOf(tx, caller, id);
      if (head.version !== body.version) throw problems.conflict();
      const lines = await repo.lockLinesForSubmit(tx, id);
      const uncounted = lines.filter((l) => l.countedUnits === null).map((l) => l.id);
      if (uncounted.length > 0) throw new HttpProblem(409, PROBLEM.COUNT_LINES_MISSING, "Count every batch before submitting", { lines: uncounted });
      const differing = lines.filter((l) => l.countedUnits !== l.systemUnits);
      const reasons = new Map(body.reasons.map((r) => [r.lineId, r]));
      if (body.reasons.some((r) => !lines.some((l) => l.id === r.lineId))) throw problems.validation([{ field: "reasons", message: "A reason is for a line that is not on this count" }]);
      const unreasoned = differing.filter((l) => !reasons.has(l.id)).map((l) => l.id);
      // The 409 names the lines that differ, so it is a reveal: it rolls this transaction back, and the lines are frozen in a transaction of their own (see below).
      if (unreasoned.length > 0) throw new RevealedLines(unreasoned);
      if (differing.length === 0) {
        await repo.setCountStatus(tx, { id, status: "CLOSED" });
        return { status: 200, resourceId: id };
      }
      if (differing.some((l) => Math.abs(l.countedUnits - l.systemUnits) > 1_000_000 || l.countedUnits > MAX_COUNT_UNITS)) {
        throw problems.validation([{ field: "reasons", message: "A difference is larger than one adjustment can carry: count that batch again" }]);
      }
      for (const l of differing) await repo.setReason(tx, { id: l.id, reason: reasons.get(l.id).reason, note: reasons.get(l.id).note });
      await createAdjustment(tx, approvals, {
        source: "COUNT",
        storeId: head.storeId,
        storeName: count.store.name,
        countId: id,
        today,
        lines: differing.map((l) => ({ batchId: l.batchId, differenceUnits: l.countedUnits - l.systemUnits, reason: reasons.get(l.id).reason, note: reasons.get(l.id).note, countLineId: l.id })),
      });
      await repo.setCountStatus(tx, { id, status: "SUBMITTED" });
      return { status: 200, resourceId: id };
    });
  });
  return { status: out.status, replayed: out.replayed, countId: out.resourceId };
}

/** POST /pharmacy/counts/:id/cancel: an OPEN count, with a reason. 404; 409 count_not_open, conflict. Returns { count }. */
export async function cancelCount({ prisma, ctx, caller, id, body }) {
  await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    const { head } = await openCountOf(tx, caller, id);
    if (head.version !== body.version) throw problems.conflict();
    await repo.setCountStatus(tx, { id, status: "CANCELLED", cancelReason: body.reason });
  });
  return getCount({ prisma, caller, id });
}
