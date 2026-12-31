// The goods receipt's lines and the request they make. Pure.
//
// A line is a formulary item with the batch printed on the pack: batch number,
// expiry date, pack size and the quantity received (units), and the MRP and
// cost per pack typed in rupees and sent as paise (shared/src/money.js is the
// only conversion). { vendorId, invoiceNo, invoiceDate, lines: [{ itemId,
// batchNo, expiryDate, packSize, quantity, mrpPackPaise, costPackPaise }] }.
import { isDateOnly } from "@his/shared/dates";
import { rupeesToPaise } from "@his/shared/money";

export const MAX_LINES = 50;
export const TEXT_MAX = 60;
const WHOLE = /^[1-9][0-9]{0,5}$/;

let nextKey = 1;
/** A new empty line for a formulary item. */
export function newReceiptLine(item) {
  return { key: `r${nextKey++}`, item, batchNo: "", expiryDate: "", packSize: "", quantity: "", mrp: "", cost: "" };
}

const tidy = (s) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");

/** { body } or { errors: { vendorId?, invoiceNo?, invoiceDate?, lines?: words, [lineKey]: { field: words } } }. */
export function buildReceipt({ vendorId, invoiceNo, invoiceDate, lines, storeCode = "OPD_PHARMACY" }) {
  const errors = {};
  if (!vendorId) errors.vendorId = "Choose the vendor";
  if (tidy(invoiceNo) === "") errors.invoiceNo = "Enter the invoice number";
  if (!isDateOnly(invoiceDate)) errors.invoiceDate = "Choose the invoice date";
  if (lines.length === 0) errors.lines = "Add at least one drug";
  const out = [];
  for (const l of lines) {
    const e = {};
    const batchNo = tidy(l.batchNo);
    if (batchNo === "") e.batchNo = "Enter the batch number";
    if (!isDateOnly(l.expiryDate)) e.expiryDate = "Choose the expiry date";
    if (!WHOLE.test(l.packSize.trim())) e.packSize = "Whole number of units in a pack";
    if (!WHOLE.test(l.quantity.trim())) e.quantity = "Whole number of units";
    const mrp = rupeesToPaise(l.mrp.trim());
    const cost = rupeesToPaise(l.cost.trim());
    if (!mrp.ok) e.mrp = l.mrp.trim() === "" ? "Enter the MRP per pack" : mrp.message;
    if (!cost.ok) e.cost = l.cost.trim() === "" ? "Enter the cost per pack" : cost.message;
    if (Object.keys(e).length > 0) {
      errors[l.key] = e;
      continue;
    }
    out.push({
      itemId: l.item.id,
      batchNo,
      expiryDate: l.expiryDate,
      packSize: Number(l.packSize.trim()),
      quantity: Number(l.quantity.trim()),
      mrpPackPaise: mrp.paise,
      costPackPaise: cost.paise,
    });
  }
  if (Object.keys(errors).length > 0) return { errors };
  // storeCode is the OPD pharmacy or the OT store (shared RECEIPT_STORE_CODES); the server checks it.
  return { body: { storeCode, vendorId, invoiceNo: tidy(invoiceNo), invoiceDate, lines: out } };
}
