// Goods receipt against an order (slice 29, E5, workflows Pharmacy and stores step 4). The store keeper picks an approved or partly received order, enters the vendor's invoice and,
// per line, the batches received. Pack size and cost come from the order line (never typed). Per batch: packs in good order, damaged packs, excess packs; a batch with 90 days
// of shelf life or less is REJECTED (recorded, never stocked). Only accepted packs x pack size units go into the MAIN store (ledger RECEIPT); damaged, excess and rejected packs
// are recorded and never stocked. Accepted packs never exceed what is still due on a line: the order row and its lines are locked first, so two receipts cannot both take the last
// packs (and the line's CHECK refuses it if anything bypasses this). Lock order: the Idempotency-Key, the order row, its lines (id order), the batches (id order, by the ledger).
import { PROBLEM } from "@his/shared/problems";
import { classifyReceiptBatch, mayReceiveAgainst, orderStatusAfterReceipt, packsDue, packsToUnits } from "@his/shared/stores-rules";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { postMovements } from "../../internal/stock-ledger.js";
import * as repo from "./purchasing.repo.js";
import { orderDetail } from "./orders.service.js";
import { hospitalDate } from "@his/shared/dates";

export const ORDER_RECEIPT_SCOPE = "pharmacy.purchase_order_receipt";
const LOCK_TIMEOUT = "5s";
const MAX_LEDGER_UNITS = 1_000_000; // goods_receipt_line.quantity and the ledger's per-movement bound
export const DIRECT_RECEIPTS_LISTED = 200;

/**
 * POST /pharmacy/purchase-orders/:id/receipts -> { status: 201, replayed, receiptId }. 404 order; 409 not_receivable { status }, receipt_over_due { lines, due },
 * batch_mismatch { lines }, conflict (this vendor's invoice number was received); 422 validation (a line not of this order, an invoice dated in the future, an MRP below the
 * contract rate, a batch of more than a million units), vendor_inactive.
 */
export async function receiveAgainstOrder({ prisma, ctx, idem, orderId, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    const out = await idempotent(tx, idem, async () => {
      const order = await repo.lockOrder(tx, orderId);
      if (!order) throw problems.notFound();
      if (!mayReceiveAgainst(order.status)) throw new HttpProblem(409, PROBLEM.NOT_RECEIVABLE, "This order is not open for receipt", { status: order.status });
      const vendor = await repo.vendorState(tx, order.vendorId);
      if (!vendor?.active) throw new HttpProblem(422, PROBLEM.VENDOR_INACTIVE, "This vendor is inactive: its goods cannot be received");
      if (body.invoiceDate > today) throw problems.validation([{ field: "invoiceDate", message: "The invoice is not dated in the future" }]);
      const orderLines = await repo.lockLines(tx, orderId);
      const byId = new Map(orderLines.map((l) => [l.id, l]));
      const unknown = body.lines.flatMap((l, i) => (byId.has(l.lineId) ? [] : [{ field: `lines.${i}.lineId`, message: "This line is not on the order" }]));
      if (unknown.length > 0) throw problems.validation(unknown);
      if (await repo.invoiceReceived(tx, order.vendorId, body.invoiceNo)) throw problems.conflict("This vendor's invoice number is already received");

      // Classify every batch (rejected for shelf life), then check what is due per line.
      const checks = [];
      const over = [];
      const overDue = [];
      for (const [i, rl] of body.lines.entries()) {
        const line = byId.get(rl.lineId);
        let accepted = 0;
        for (const [j, b] of rl.batches.entries()) {
          const c = classifyReceiptBatch(b, today);
          accepted += c.acceptedPacks;
          if (b.mrpPackPaise < line.ratePackPaise) checks.push({ field: `lines.${i}.batches.${j}.mrpPackPaise`, message: "The MRP is below the contract rate of this item" });
          if (packsToUnits(c.acceptedPacks, line.packSize) > MAX_LEDGER_UNITS) checks.push({ field: `lines.${i}.batches.${j}.packs`, message: `At most ${MAX_LEDGER_UNITS} units in one batch` });
        }
        const due = packsDue(line.packs, line.acceptedPacks);
        if (accepted > due) {
          over.push(i);
          overDue.push(due);
        }
      }
      if (checks.length > 0) throw problems.validation(checks);
      if (over.length > 0) {
        throw new HttpProblem(409, PROBLEM.RECEIPT_OVER_DUE, "Accepted packs are above what is still due on a line; record the extra packs as excess", { lines: over, due: overDue });
      }

      // Batches that are stocked: reuse a known one (it must match), else write it.
      const mismatched = [];
      const entries = [];
      for (const [i, rl] of body.lines.entries()) {
        const line = byId.get(rl.lineId);
        for (const b of rl.batches) {
          const c = classifyReceiptBatch(b, today);
          let batchId = null;
          if (c.acceptedPacks > 0) {
            let known = await repo.batchOf(tx, line.item.id, b.batchNo);
            if (!known) {
              const id = await repo.insertBatch(tx, { itemId: line.item.id, batchNo: b.batchNo, expiryDate: b.expiryDate, packSize: line.packSize, mrpPackPaise: b.mrpPackPaise, costPackPaise: line.ratePackPaise });
              known = id ? { id, expiryDate: b.expiryDate, packSize: line.packSize, mrpPackPaise: b.mrpPackPaise } : await repo.batchOf(tx, line.item.id, b.batchNo);
            }
            if (known.expiryDate !== b.expiryDate || known.packSize !== line.packSize || known.mrpPackPaise !== b.mrpPackPaise) mismatched.push(i);
            batchId = known.id;
          }
          entries.push({ line, b, c, batchId });
        }
      }
      if (mismatched.length > 0) {
        throw new HttpProblem(409, PROBLEM.BATCH_MISMATCH, "A batch you entered is already in stock with another expiry date, pack size or MRP: check the batch number", { lines: [...new Set(mismatched)] });
      }

      const receiptId = await repo.insertReceipt(tx, { storeId: order.storeId, vendorId: order.vendorId, invoiceNo: body.invoiceNo, invoiceDate: body.invoiceDate, orderId });
      const movements = [];
      const acceptedByLine = new Map();
      for (const e of entries) {
        let receiptLineId = null;
        if (e.c.acceptedPacks > 0) {
          const units = packsToUnits(e.c.acceptedPacks, e.line.packSize);
          receiptLineId = await repo.insertReceiptLine(tx, { receiptId, itemId: e.line.item.id, batchId: e.batchId, quantity: units, packSize: e.line.packSize, mrpPackPaise: e.b.mrpPackPaise, costPackPaise: e.line.ratePackPaise });
          movements.push({ batchId: e.batchId, quantity: units, reason: "RECEIPT", sourceId: receiptLineId });
          acceptedByLine.set(e.line.id, (acceptedByLine.get(e.line.id) ?? 0) + e.c.acceptedPacks);
        }
        await repo.insertReceiptBatch(tx, {
          receiptId,
          orderLineId: e.line.id,
          batchNo: e.b.batchNo,
          expiryDate: e.b.expiryDate,
          mrpPackPaise: e.b.mrpPackPaise,
          acceptedPacks: e.c.acceptedPacks,
          damagedPacks: e.c.damagedPacks,
          excessPacks: e.c.excessPacks,
          rejectedPacks: e.c.rejectedPacks,
          receiptLineId,
        });
      }
      if (movements.length > 0) await postMovements(tx, order.storeId, movements);
      for (const [lineId, packs] of [...acceptedByLine].sort((a, b) => (a[0] < b[0] ? -1 : 1))) await repo.addAccepted(tx, { lineId, packs });
      if (acceptedByLine.size > 0) {
        const after = orderLines.map((l) => ({ orderedPacks: l.packs, acceptedPacks: l.acceptedPacks + (acceptedByLine.get(l.id) ?? 0) }));
        await repo.setOrderStatus(tx, { id: orderId, status: orderStatusAfterReceipt(after), closedReason: null });
      }
      return { status: 201, resourceId: receiptId };
    });
    if (out.replayed) await recordAccess(tx, "goods_receipt", out.resourceId);
    return { status: out.status, replayed: out.replayed, receiptId: out.resourceId };
  });
}

/** The answer of the receive route: { receipt, order } (the receipt with its batch rows, the order after it). */
export async function receiptAnswer({ prisma, caller, orderId, receiptId, now }) {
  const receipts = await repo.receiptsOfOrder(prisma, orderId);
  const receipt = receipts.find((r) => r.id === receiptId);
  if (!receipt) throw new Error("goods receipt against an order: the receipt is gone");
  return { receipt, order: await orderDetail(prisma, await repo.orderById(prisma, orderId), { caller, today: hospitalDate(now()) }) };
}

/** GET /pharmacy/purchase-orders/:id/receipts -> { receipts }; 404. */
export async function receiptsOfOrder({ prisma, id }) {
  if (!(await repo.orderById(prisma, id))) throw problems.notFound();
  return { receipts: await repo.receiptsOfOrder(prisma, id) };
}

/** GET /pharmacy/direct-receipts?from=&to= -> { receipts }: receipts without an order (the OPD pharmacy and the OT store, ST7), newest first. */
export async function directReceipts({ prisma, query }) {
  return { receipts: await repo.directReceipts(prisma, { from: query.from, to: query.to, limit: DIRECT_RECEIPTS_LISTED }) };
}
