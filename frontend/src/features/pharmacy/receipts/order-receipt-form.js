// Goods receipt against an order: the batches typed per order line and the request they make. Pure. Pack size and cost come from the order, never typed:
// a batch is its number, expiry, the MRP printed on the pack (rupees, sent as paise through shared/src/money.js), and whole packs accepted, damaged and
// excess. A batch with under 90 days of shelf life is rejected by the server (recorded, not stocked): the form says so beforehand with the shared rule.
// { invoiceNo, invoiceDate, lines: [{ lineId, batches: [{ batchNo, expiryDate, mrpPackPaise, packs, damagedPacks, excessPacks }] }] }.
import { isDateOnly } from "@his/shared/dates";
import { rupeesToPaise } from "@his/shared/money";
import { classifyReceiptBatch, MAX_BATCHES_PER_LINE, MAX_ORDER_PACKS, receiptLineSummary } from "@his/shared/contracts/stores";

export { MAX_BATCHES_PER_LINE };
export const TEXT_MAX = 60;
const COUNT = /^(0|[1-9][0-9]{0,5})$/;

let nextKey = 1;
/** An empty batch row. */
export const newBatch = () => ({ key: `b${nextKey++}`, batchNo: "", expiryDate: "", mrp: "", packs: "", damagedPacks: "", excessPacks: "" });

const tidy = (s) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");
const blank = (b) => [b.batchNo, b.expiryDate, b.mrp, b.packs, b.damagedPacks, b.excessPacks].every((v) => v.trim() === "");
const count = (text) => {
  const t = text.trim();
  return t === "" ? 0 : COUNT.test(t) ? Number(t) : null;
};

/**
 * What a line of the form comes to now, as the receipt view shows it: ordered, received before, accepted now, damaged, excess, rejected, still due.
 * `line` is the order's line (acceptedPacks = packs received before, packs = ordered); `batches` the rows typed; `today` the hospital date.
 * Rows that cannot be read yet are left out.
 */
export function lineSummary(line, batches, today) {
  const readable = batches
    .filter((b) => !blank(b) && isDateOnly(b.expiryDate) && count(b.packs) !== null && count(b.damagedPacks) !== null && count(b.excessPacks) !== null)
    .map((b) => ({ packs: count(b.packs), damagedPacks: count(b.damagedPacks), excessPacks: count(b.excessPacks), expiryDate: b.expiryDate }));
  return receiptLineSummary({ orderedPacks: line.packs, receivedBeforePacks: line.acceptedPacks, batches: readable, receiptDate: today });
}

/** Whether one row of the form will be rejected for a short shelf life (needs a real expiry date). */
export function willBeRejected(batch, today) {
  if (!isDateOnly(batch.expiryDate) || count(batch.packs) === null || count(batch.packs) === 0) return false;
  return classifyReceiptBatch({ packs: count(batch.packs), expiryDate: batch.expiryDate }, today).rejectedPacks > 0;
}

/**
 * { body } or { errors: { invoiceNo?, invoiceDate?, lines?: words, [lineId]: { batches?: words, [batchKey]: { field: words } } } }.
 * `rows` maps an order line id to its batch rows; `order` is the order read (its lines hold what is due).
 */
export function buildOrderReceipt({ invoiceNo, invoiceDate, order, rows, today }) {
  const errors = {};
  if (tidy(invoiceNo) === "") errors.invoiceNo = "Enter the invoice number";
  if (!isDateOnly(invoiceDate)) errors.invoiceDate = "Choose the invoice date";
  const lines = [];
  for (const line of order.lines) {
    const batchRows = (rows[line.id] ?? []).filter((b) => !blank(b));
    if (batchRows.length === 0) continue;
    const lineErrors = {};
    const batches = [];
    for (const b of batchRows) {
      const e = {};
      const batchNo = tidy(b.batchNo);
      if (batchNo === "") e.batchNo = "Enter the batch number";
      if (!isDateOnly(b.expiryDate)) e.expiryDate = "Choose the expiry date";
      const mrp = rupeesToPaise(b.mrp.trim());
      if (!mrp.ok) e.mrp = b.mrp.trim() === "" ? "Enter the MRP per pack" : mrp.message;
      const packs = count(b.packs);
      const damaged = count(b.damagedPacks);
      const excess = count(b.excessPacks);
      for (const [name, value] of [["packs", packs], ["damagedPacks", damaged], ["excessPacks", excess]]) {
        if (value === null || value > MAX_ORDER_PACKS) e[name] = "Whole packs from 0";
      }
      if (e.packs === undefined && e.damagedPacks === undefined && e.excessPacks === undefined && packs + damaged + excess === 0) e.packs = "Enter at least one pack for this batch";
      if (Object.keys(e).length > 0) {
        lineErrors[b.key] = e;
        continue;
      }
      batches.push({ batchNo, expiryDate: b.expiryDate, mrpPackPaise: mrp.paise, packs, damagedPacks: damaged, excessPacks: excess });
    }
    if (new Set(batches.map((b) => b.batchNo)).size !== batches.length) lineErrors.batches = "Each batch can be on a line only once";
    if (batchRows.length > MAX_BATCHES_PER_LINE) lineErrors.batches = `At most ${MAX_BATCHES_PER_LINE} batches a line`;
    if (Object.keys(lineErrors).length > 0) {
      errors[line.id] = lineErrors;
      continue;
    }
    const sum = lineSummary(line, batchRows, today);
    if (sum.over) {
      errors[line.id] = { batches: `More packs were accepted than are still due (${sum.duePacks}). Enter the extra packs as excess.` };
      continue;
    }
    lines.push({ lineId: line.id, batches });
  }
  if (lines.length === 0 && Object.keys(errors).length === 0) errors.lines = "Enter the batches received for at least one line";
  if (Object.keys(errors).length > 0) return { errors };
  return { body: { invoiceNo: tidy(invoiceNo), invoiceDate, lines } };
}
