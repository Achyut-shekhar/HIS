// The dispense form's rows and the request they make. Pure.
//
// One row per prescription line: a quantity (pre-filled with the suggestion)
// or a bounce with a reason and an optional note. The request names every line
// of the plan: { prescriptionLineId, quantity } or { prescriptionLineId,
// bounce: { reason, note? } }. No price is sent: billing prices from the batch.
import { BOUNCE_REASONS } from "../words.js";

export const NOTE_MAX = 200;
const QUANTITY = /^[1-9][0-9]{0,5}$/;

/** Rows for the plan's lines, quantities pre-filled with the suggestion (empty when there is none). */
export function initialRows(lines) {
  return Object.fromEntries(
    lines.map((l) => [l.prescriptionLineId, { quantity: l.suggestedQuantity === null ? "" : String(l.suggestedQuantity), bounce: false, reason: "", note: "" }]),
  );
}

/** Whether `typed` is a whole number of units from 1. */
export const isQuantity = (typed) => QUANTITY.test(typed.trim());

/** { body } for every line, or { errors: { [prescriptionLineId]: words } }. */
export function buildRequest(lines, rows) {
  const errors = {};
  const out = [];
  for (const l of lines) {
    const row = rows[l.prescriptionLineId];
    if (row.bounce) {
      if (!BOUNCE_REASONS.some((r) => r.value === row.reason)) {
        errors[l.prescriptionLineId] = "Choose why this line is bounced";
        continue;
      }
      const note = row.note.trim().replace(/\s+/g, " ");
      out.push({ prescriptionLineId: l.prescriptionLineId, bounce: note ? { reason: row.reason, note } : { reason: row.reason } });
    } else if (!isQuantity(row.quantity)) {
      errors[l.prescriptionLineId] = "Enter the quantity in units (a whole number), or bounce the line";
    } else {
      out.push({ prescriptionLineId: l.prescriptionLineId, quantity: Number(row.quantity.trim()) });
    }
  }
  if (Object.keys(errors).length > 0) return { errors };
  return { body: { lines: out } };
}
