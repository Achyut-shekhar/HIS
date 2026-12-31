// Stock and dispensing rules shared by the API (which decides) and the web app
// (which shows the same suggestion and the same price words), written once
// (Phase 1 slice 8, docs/decisions/0011-opd-dispensing.md, D4-D6).
// Pure: no clock, no I/O. Quantities are whole units (a tablet, a capsule, a
// bottle, a vial); money is integer paise.
import { addDays, isDateOnly } from "./dates.js";
import { DOSES_A_DAY, toMilli } from "./prescription-rules.js";

/** A batch received must expire at least this many days after the receipt date (D4); the hospital will set it. */
export const MIN_SHELF_LIFE_DAYS = 90;
/** The near-expiry list shows batches expiring within this many days (D4). */
export const NEAR_EXPIRY_DAYS = 180;
/** Lines in one goods receipt and in one dispense (a dispense has a line per prescription line). */
export const MAX_RECEIPT_LINES = 50;
export const MAX_DISPENSE_LINES = 20;
/** Typo backstops, not business rules (the database CHECKs use the same numbers). */
export const MAX_PACK_SIZE = 10000;
export const MAX_RECEIVED_QUANTITY = 1_000_000;
export const MAX_DISPENSE_QUANTITY = 1000;
export const MAX_MRP_PAISE = 5_000_000; // Rs 50,000 a pack
/** Doses are counted in these units only: a tablet or a capsule is one dispensed unit. */
export const COUNTED_DOSE_UNITS = Object.freeze(["TABLET", "CAPSULE"]);

export const BOUNCE_REASONS = Object.freeze(["OUT_OF_STOCK", "NOT_IN_FORMULARY", "PATIENT_DECLINED", "SUBSTITUTE_REFUSED"]);
export const DISPENSE_STATUSES = Object.freeze(["PREPARED", "HANDED_OVER", "CANCELLED"]);
export const DISPENSE_PAYMENT_STATUSES = Object.freeze(["DUE", "PAID", "PANEL", "FREE"]);
export const STOCK_LEDGER_REASONS = Object.freeze(["RECEIPT", "DISPENSE", "DISPENSE_CANCEL"]);
/** Schedules whose hand-over is written to a register (D8): H1 to the H1 register; X and NDPS to the narcotic register. */
export const H1_SCHEDULES = Object.freeze(["H1"]);
export const NARCOTIC_SCHEDULES = Object.freeze(["X", "NDPS"]);

/** True for a whole number of units from 1 to `max`. */
export const isUnits = (n, max) => Number.isSafeInteger(n) && n >= 1 && n <= max;

/**
 * What a quantity of units costs at a pack's MRP: floor(quantity x MRP per
 * pack / pack size), so it is never above the MRP of the packs it spans, and
 * never a fraction of a paisa. Integer maths on BigInt: no float anywhere.
 * Throws a RangeError on a non-integer or a non-positive input.
 */
export function linePricePaise(quantity, mrpPackPaise, packSize) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new RangeError("quantity must be a whole number from 1");
  if (!Number.isSafeInteger(mrpPackPaise) || mrpPackPaise < 0) throw new RangeError("MRP must be whole paise from 0");
  if (!Number.isSafeInteger(packSize) || packSize < 1) throw new RangeError("pack size must be a whole number from 1");
  return Number((BigInt(quantity) * BigInt(mrpPackPaise)) / BigInt(packSize));
}

/** The price of a line taken from several batches: the sum of each batch's own price. picks: [{ quantity, mrpPackPaise, packSize }]. */
export function priceOfPicks(picks) {
  return picks.reduce((sum, p) => sum + linePricePaise(p.quantity, p.mrpPackPaise, p.packSize), 0);
}

/** A batch's last usable day is its expiry date: it is expired from the day after. */
export const isExpired = (expiryDate, today) => expiryDate < today;

/** The earliest expiry a receipt dated `today` accepts. */
export const earliestAcceptableExpiry = (today) => addDays(today, MIN_SHELF_LIFE_DAYS + 1);
/** Whether a batch is too close to expiry to be received on `today` (D4: expiring within 90 days, the 90th included, is refused). */
export const tooCloseToExpiry = (expiryDate, today) => expiryDate <= addDays(today, MIN_SHELF_LIFE_DAYS);
/** Whether a batch is on the near-expiry list on `today`: expiring within 180 days, expired ones included. */
export const isNearExpiry = (expiryDate, today) => expiryDate <= addDays(today, NEAR_EXPIRY_DAYS);

/**
 * First-expiry-first-out picking (D5). `batches`: [{ batchId, batchNo, expiryDate, onHand }] (the store's stock
 * of ONE item); `today` as YYYY-MM-DD. Expired batches and empty ones are never picked. Earliest expiry
 * first; the same expiry: the lower batch number, then batch id (a total order, so two servers pick alike).
 * Returns { ok: true, picks: [{ batchId, quantity }] } taking all of a batch before the next, or
 * { ok: false, available } with what the usable batches hold in all, when they hold less than `quantity`.
 */
export function pickFefo(batches, quantity, today) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new RangeError("quantity must be a whole number from 1");
  const usable = batches
    .filter((b) => b.onHand > 0 && !isExpired(b.expiryDate, today))
    .sort((a, b) => (a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : 0) || compareText(a.batchNo, b.batchNo) || compareText(a.batchId, b.batchId));
  const available = usable.reduce((sum, b) => sum + b.onHand, 0);
  if (available < quantity) return { ok: false, available };
  const picks = [];
  let left = quantity;
  for (const b of usable) {
    if (left === 0) break;
    const take = Math.min(left, b.onHand);
    picks.push({ batchId: b.batchId, quantity: take });
    left -= take;
  }
  return { ok: true, picks };
}

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The quantity the screen suggests for a prescription line: dose x doses a day
 * x days, in whole units, when the dose is counted in the unit the item is
 * dispensed in (tablets or capsules). Otherwise null: the pharmacist counts
 * (a bottle, a tube, a vial). "When needed" (SOS) has no daily count: null.
 * The dose is a decimal of at most three places and is multiplied in whole
 * thousandths; a part of a unit rounds up (half a tablet twice a day for three
 * days is three tablets). Never above MAX_DISPENSE_QUANTITY.
 */
export function suggestedQuantity({ dose, doseUnit, frequency, durationDays }) {
  if (!COUNTED_DOSE_UNITS.includes(doseUnit)) return null;
  const perDay = DOSES_A_DAY[frequency];
  const milli = toMilli(dose);
  if (!perDay || milli === null || milli <= 0 || !Number.isSafeInteger(durationDays) || durationDays < 1) return null;
  const units = Math.ceil((milli * perDay * durationDays) / 1000);
  return units >= 1 && units <= MAX_DISPENSE_QUANTITY ? units : null;
}

/** Whether `value` is a real YYYY-MM-DD date (re-exported for the contracts). */
export { isDateOnly };
