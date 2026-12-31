// The purchase order form's lines and the request they make. Pure. A line is an item and whole packs: the pack size and the rate come from the
// vendor's rate contract on the server, so nothing here is a price. { vendorId, expectedDate, note, lines: [{ itemId, packs }] }.
import { EXPECTED_DATE_PROBLEM_TEXT, expectedDateProblem, MAX_LINES, MAX_ORDER_PACKS } from "@his/shared/contracts/stores";

export { MAX_LINES };
const WHOLE = /^[1-9][0-9]{0,5}$/;
export const NOTE_MAX = 300;

let nextKey = 1;
/** A new order line for an item, with packs typed as text. */
export const newOrderLine = (item, packs = "") => ({ key: `o${nextKey++}`, item, packs: String(packs) });

const tidy = (s) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");

/** { body } or { errors: { vendorId?, expectedDate?, note?, lines?: words, [lineKey]: { packs: words } } }. `today` is the hospital date. */
export function buildOrder({ vendorId, expectedDate, note, lines, today }) {
  const errors = {};
  if (!vendorId) errors.vendorId = "Choose the vendor";
  const problem = expectedDateProblem(expectedDate, today);
  if (problem) errors.expectedDate = expectedDate === "" ? "Choose the expected delivery date" : EXPECTED_DATE_PROBLEM_TEXT[problem];
  if (tidy(note).length > NOTE_MAX) errors.note = `Write at most ${NOTE_MAX} characters`;
  if (lines.length === 0) errors.lines = "Add at least one item";
  const out = [];
  for (const l of lines) {
    const text = l.packs.trim();
    if (!WHOLE.test(text) || Number(text) > MAX_ORDER_PACKS) {
      errors[l.key] = { packs: `Enter whole packs from 1 to ${MAX_ORDER_PACKS}` };
      continue;
    }
    out.push({ itemId: l.item.id, packs: Number(text) });
  }
  if (new Set(out.map((l) => l.itemId)).size !== out.length) errors.lines = "Each item can be on the order only once";
  if (Object.keys(errors).length > 0) return { errors };
  const noteText = tidy(note);
  return { body: { vendorId, expectedDate, note: noteText === "" ? null : noteText, lines: out } };
}

/** The ids of the lines a refusal names ({ lines } of 409 no_rate_contract and non_formulary_not_approved: item ids, or objects carrying one). */
export function refusedItemIds(err) {
  const lines = err?.problem?.lines;
  if (!Array.isArray(lines)) return new Set();
  return new Set(lines.map((l) => (typeof l === "string" ? l : (l?.itemId ?? l?.id))).filter((x) => typeof x === "string"));
}
