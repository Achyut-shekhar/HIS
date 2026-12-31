// Expired stock (slice 29, E8): the batches with stock past their expiry date, and the write-off of a store's expired stock as ONE stock adjustment (reason EXPIRED) for approval.
// Expiry is by hospital date: a batch expires after its expiry day. The in-transit store has no expired list. Lock order: the Idempotency-Key, the store row, the expired batches' balance rows
// (batch id order), then the numbering counter last.
import { isCountableStore, WRITE_OFF_REASON } from "@his/shared/stores-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { createAdjustment } from "../../internal/adjustments.js";
import { refuseWhileCounting, storesBeingCounted } from "../../internal/blind-count.js";
import { covers, holdsAll } from "../../internal/doc-scope.js";
import * as repo from "./counts.repo.js";

export const WRITE_OFF_SCOPE = "pharmacy.expired_write_off";
const EXPIRED_LISTED = 500;

/** GET /pharmacy/expired?storeCode= -> { rows, totalValuePaise, writeOffWaiting }. 404 unknown store; 409 store_not_countable (TRANSIT). */
export async function getExpired({ prisma, caller, storeCode }) {
  let storeId = null;
  // Stock readers see every store; someone who only counts (the OT nurse) sees the stores of the units their count grant covers.
  const readsAll = holdsAll(caller, "pharmacy.stock.read");
  if (!readsAll && storeCode === undefined) throw problems.forbidden();
  if (storeCode !== undefined) {
    const store = await repo.storeByCode(prisma, storeCode);
    if (!store) throw problems.notFound();
    if (!readsAll && !covers(caller, "pharmacy.count.do", store.unitId)) throw problems.notFound();
    if (!isCountableStore(store.kind)) throw new HttpProblem(409, PROBLEM.STORE_NOT_COUNTABLE, "The in-transit store has no expired list");
    await refuseWhileCounting(prisma, caller, store.id); // blind counts (ST13)
    storeId = store.id;
  }
  const counting = new Set((await storesBeingCounted(prisma, caller)).map((s) => s.storeId));
  const rows = (await repo.expiredRows(prisma, { storeId, limit: EXPIRED_LISTED })).filter((r) => !counting.has(r.store.id));
  const waiting = await repo.pendingWriteOffs(prisma);
  return {
    rows,
    totalValuePaise: rows.reduce((a, r) => a + r.valuePaise, 0),
    writeOffWaiting: storeCode === undefined ? waiting : waiting.filter((w) => w.storeCode === storeCode),
  };
}

/**
 * POST /pharmacy/expired/write-off: one adjustment for every expired batch with stock in the store. 404 store unknown or outside the caller's grant; 409 store_not_countable,
 * approval_pending_for_store { approvalRequestId }, no_adjustment_needed. Returns { status, replayed, adjustmentId, approvalRequestId }.
 */
export async function writeOffExpired({ prisma, ctx, idem, approvals, caller, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', '5s', true)`;
    return idempotent(tx, idem, async () => {
      const store = await repo.storeByCode(tx, body.storeCode);
      if (!store) throw problems.notFound();
      if (!isCountableStore(store.kind)) throw new HttpProblem(409, PROBLEM.STORE_NOT_COUNTABLE, "The in-transit store has no expired stock to write off");
      if (!covers(caller, "pharmacy.count.do", store.unitId)) throw problems.notFound();
      await repo.lockStoreRow(tx, store.id);
      const pending = await repo.pendingWriteOffOf(tx, store.id);
      if (pending) throw new HttpProblem(409, PROBLEM.APPROVAL_PENDING_FOR_STORE, "A write-off of this store is already waiting for approval", { approvalRequestId: pending.approvalRequestId });
      const batches = await repo.lockExpiredBatches(tx, store.id);
      if (batches.length === 0) throw new HttpProblem(409, PROBLEM.NO_ADJUSTMENT_NEEDED, "This store has no expired stock");
      const a = await createAdjustment(tx, approvals, {
        source: "EXPIRED_WRITE_OFF",
        storeId: store.id,
        storeName: store.name,
        today,
        lines: batches.map((b) => ({ batchId: b.batchId, differenceUnits: -b.onHand, reason: WRITE_OFF_REASON, note: null })),
      });
      return { status: 201, resourceId: a.adjustmentId };
    });
  });
  return { status: out.status, replayed: out.replayed, adjustmentId: out.resourceId };
}
