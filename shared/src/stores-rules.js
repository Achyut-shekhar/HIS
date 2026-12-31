// Pure rules of Pharmacy and stores (Phase 2 slice 29, docs/decisions/0033-pharmacy-stores.md): units and packs, reorder suggestions, usual
// use and its highlight, issue picking (earliest expiry first), stock counts, adjustment value, purchase order totals, receipt classification, the
// state machines, purchase and adjustment limits and the non-formulary validity. Shared by the API (which decides), the database tests and the web
// app (which shows the same numbers); no I/O, no clock (a date or instant comes in as an argument). Stock quantities are UNITS (tablets, ampoules,
// pieces: stock_ledger and stock_balance); purchase orders and rate contracts count PACKS and convert only here (packs x pack size). Money is
// integer paise; dates are YYYY-MM-DD hospital dates (Asia/Kolkata); instants are Date or ISO strings.
import { addDays, hospitalDate, isDateOnly } from "./dates.js";
import { LIMIT_CHANGE_REASON_MAX, LIMIT_CHANGE_REASON_MIN, MAX_LIMIT_PAISE } from "./billing-control-rules.js";
import { deciderLimit, limitChangeProblem, limitDecision, limitText, withinLimit } from "./approval-limit-rules.js";
import { MAX_PACK_SIZE, MIN_SHELF_LIFE_DAYS, isExpired, pickFefo, tooCloseToExpiry } from "./pharmacy-rules.js";

const freeze = Object.freeze;
const wholeFrom = (n, min, name) => {
  if (!Number.isSafeInteger(n) || n < min) throw new RangeError(`${name} must be a whole number from ${min}`);
  return n;
};

// The generic limit rules, re-exported so the Stores screens and services import one file.
export { deciderLimit, limitChangeProblem, limitDecision, limitText, withinLimit, LIMIT_CHANGE_REASON_MAX, LIMIT_CHANGE_REASON_MIN, MAX_LIMIT_PAISE };

// ---- Limits (E1)
/** Typo backstops, not business rules (the database CHECKs use the same numbers). */
export const MAX_LINES = 50;
export const MAX_ORDER_PACKS = 100_000;
export const MAX_INDENT_UNITS = 1_000_000;
export const MAX_RATE_PACK_PAISE = 5_000_000;
export const MAX_ORDER_PAISE = 10_000_000_000;
export const MAX_BATCHES_PER_LINE = 10;
export const MAX_COUNT_UNITS = 10_000_000;
export const MAX_REORDER_UNITS = 10_000_000;
/** The default minimum shelf life of a received batch is MIN_SHELF_LIFE_DAYS (90, ST8): re-exported from the stock rules. */
export { MIN_SHELF_LIFE_DAYS, MAX_PACK_SIZE };

// ---- Stores and units (E1)
/** The kinds of store. TRANSIT holds stock issued to a store and not yet received: nobody dispenses, issues, receives into or counts it. */
export const STORE_KINDS = freeze(["MAIN", "PHARMACY", "OT", "TRANSIT"]);
export const STORE_KIND_LABELS = freeze({ MAIN: "Main store", PHARMACY: "Pharmacy", OT: "OT store", TRANSIT: "In transit" });
/** Stores a stock count, a reorder level and an expired write-off are for (never TRANSIT). */
export const COUNTABLE_STORE_KINDS = freeze(["MAIN", "PHARMACY", "OT"]);
/** Stores that receive an issue as a transfer (two steps through TRANSIT). */
export const TRANSFER_STORE_KINDS = freeze(["PHARMACY", "OT"]);
export const isCountableStore = (kind) => COUNTABLE_STORE_KINDS.includes(kind);
/** An issue to a unit holding a store is a transfer (two steps); to any other unit it is consumed at issue (acknowledged by the unit). */
export const isTransferDestination = (storeKindOfUnit) => TRANSFER_STORE_KINDS.includes(storeKindOfUnit);
/** The kinds of item a count may be limited to. */
export const COUNT_ITEM_KINDS = freeze(["DRUG", "CONSUMABLE", "IMPLANT"]);

// ---- Units and packs (E3 to E5)
const packSizeOf = (n) => {
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_PACK_SIZE) throw new RangeError(`pack size must be a whole number from 1 to ${MAX_PACK_SIZE}`);
  return n;
};
/** Units in `packs` packs of `packSize`. A pack size of 1 is one unit a pack. */
export const packsToUnits = (packs, packSize) => wholeFrom(packs, 0, "packs") * packSizeOf(packSize);
/** Whole packs in `units` (rounded down) and the loose units left. */
export function unitsToPacks(units, packSize) {
  const u = wholeFrom(units, 0, "units");
  const size = packSizeOf(packSize);
  return { packs: Math.floor(u / size), looseUnits: u % size };
}
/** Packs needed to cover `units`, rounded up (a purchase order suggestion for a main store shortfall). */
export const packsToCover = (units, packSize) => Math.ceil(wholeFrom(units, 0, "units") / packSizeOf(packSize));

// ---- Reorder levels and the suggestion (E2)
/** 3 or more OUT_OF_STOCK bounces in the last 30 days list an item as "Bounced often" even with no reorder level (ST17). */
export const BOUNCED_OFTEN_COUNT = 3;
export const BOUNCED_OFTEN_DAYS = 30;
/** A reorder level needs max_level >= reorder_level >= 0. Returns an error code or null. */
export function reorderLevelProblem(reorderLevel, maxLevel) {
  if (!Number.isSafeInteger(reorderLevel) || reorderLevel < 0 || !Number.isSafeInteger(maxLevel) || maxLevel < 0) return "NOT_WHOLE";
  return maxLevel < reorderLevel ? "MAX_BELOW_REORDER" : null;
}
export const REORDER_LEVEL_PROBLEM_TEXT = freeze({ NOT_WHOLE: "Enter whole units from 0", MAX_BELOW_REORDER: "The maximum level is below the reorder level" });
/**
 * Is an item on the Below reorder level list? `usable` is the units in date; `reorderLevel` null = no level set. At or below the level is below
 * (a level of 0 lists an item that is out of stock); no level lists only a bounced-often item.
 * Returns { below: boolean, bouncedOften: boolean }; `below` is true for either reason.
 */
export function belowReorder({ usable, reorderLevel, bounces30 }) {
  wholeFrom(usable, 0, "usable");
  wholeFrom(bounces30 ?? 0, 0, "bounces30");
  const atLevel = reorderLevel !== null && reorderLevel !== undefined && usable <= wholeFrom(reorderLevel, 0, "reorderLevel");
  const bouncedOften = (bounces30 ?? 0) >= BOUNCED_OFTEN_COUNT;
  return { below: atLevel || bouncedOften, bouncedOften };
}
/**
 * The suggested quantity in units = max level - usable - on order - in transit, never below 0 (E2). `maxLevel` null (no level) suggests 0.
 * `onOrder` counts approved orders not yet received (MAIN only) in units; `inTransit` counts issues to the store not yet received.
 */
export function reorderSuggestion({ maxLevel, usable, onOrder = 0, inTransit = 0 }) {
  if (maxLevel === null || maxLevel === undefined) return 0;
  return Math.max(0, wholeFrom(maxLevel, 0, "maxLevel") - wholeFrom(usable, 0, "usable") - wholeFrom(onOrder, 0, "onOrder") - wholeFrom(inTransit, 0, "inTransit"));
}
/** For MAIN the suggestion becomes a purchase order in packs of the vendor's contract (rounded up); 0 units suggest 0 packs. */
export const suggestedPacks = (suggestedUnits, packSize) => packsToCover(suggestedUnits, packSize);

// ---- Usual use and the highlight (E6, ST10)
export const USUAL_USE_DAYS = 90;
/** Average use in a month (30 days) from `units90`, the units used in the last 90 days: units90 / 3. Rounded to one decimal for a screen. */
export const usualMonthlyUse = (units90) => Math.round((wholeFrom(units90, 0, "units90") / 3) * 10) / 10;
/**
 * Is an indent line highlighted? Above 1.5 x the usual monthly use, or no use at all in 90 days (so any quantity). Exactly 1.5 x is not above.
 * requested > 1.5 x (units90 / 3)  <=>  requested x 2 > units90. A highlight informs; it never blocks.
 */
export function isHighlighted(requestedUnits, units90) {
  wholeFrom(requestedUnits, 1, "requestedUnits");
  wholeFrom(units90, 0, "units90");
  return units90 === 0 || requestedUnits * 2 > units90;
}
export const HIGHLIGHT_REASONS = freeze({ NO_USE: "No use in the last 90 days", ABOVE_USUAL: "Above 1.5 times the usual use" });
/** Why a line is highlighted: "NO_USE", "ABOVE_USUAL" or null. */
export const highlightReason = (requestedUnits, units90) => (units90 === 0 ? "NO_USE" : isHighlighted(requestedUnits, units90) ? "ABOVE_USUAL" : null);

// ---- Issue: earliest expiry first (E7, ST11)
/**
 * The most the store keeper may issue on a line: what is still requested, and what is in stock in date. `requested`, `issuedSoFar` and
 * `usableStock` in units; a line closed with a reason has nothing left to issue.
 */
export function issueCeiling({ requested, issuedSoFar, usableStock, closed = false }) {
  if (closed) return 0;
  return Math.max(0, Math.min(wholeFrom(requested, 1, "requested") - wholeFrom(issuedSoFar, 0, "issuedSoFar"), wholeFrom(usableStock, 0, "usableStock")));
}
/**
 * The batches an issue of `quantity` units takes: earliest expiry first, expired and empty batches skipped, equal expiry by batch number then id
 * (the pharmacy rule pickFefo, so the dispense and the issue pick alike). `batches`: [{ batchId, batchNo, expiryDate, onHand }]. Returns
 * { ok: true, picks: [{ batchId, quantity }] } or { ok: false, available } (units in date).
 */
export const planIssue = (batches, quantity, today) => pickFefo(batches, quantity, today);
/** Units of `batches` that can be issued today: in date and on hand. */
export const usableUnits = (batches, today) => batches.reduce((sum, b) => (b.onHand > 0 && !isExpired(b.expiryDate, today) ? sum + b.onHand : sum), 0);

// ---- Counts and adjustments (E8)
export const COUNT_REASONS = freeze(["DAMAGED", "EXPIRED", "BREAKAGE", "MISSING", "RECORDING_ERROR", "OTHER"]);
export const COUNT_REASON_LABELS = freeze({ DAMAGED: "Damaged", EXPIRED: "Expired", BREAKAGE: "Breakage", MISSING: "Missing", RECORDING_ERROR: "Recording error", OTHER: "Other (add a note)" });
/** The reasons a write-off of expired stock and a transit loss carry. */
export const WRITE_OFF_REASON = "EXPIRED";
export const TRANSIT_LOSS_REASON = "MISSING";
/**
 * The system quantity of a batch at the moment its line was counted (ST13): the sum of the store's ledger rows for that batch made at or before
 * `countedAt`, so a dispense after the counting is not a difference and one before it is counted in. `rows`: [{ quantity (signed), createdAt }].
 */
export function systemQuantityAt(rows, countedAt) {
  const at = new Date(countedAt).getTime();
  if (Number.isNaN(at)) throw new RangeError("countedAt must be an instant");
  return rows.reduce((sum, r) => (new Date(r.createdAt).getTime() <= at ? sum + r.quantity : sum), 0);
}
/** Counted minus system: negative is a shortage, positive a surplus. */
export const countDifference = (counted, system) => wholeFrom(counted, 0, "counted") - system;
/**
 * The value of one difference in paise: |difference| x cost per unit of the batch (cost per pack / pack size), rounded UP to a whole paisa so a
 * limit is never checked against a value that is too low. Integer (BigInt) maths.
 */
export function differenceValuePaise(difference, costPackPaise, packSize) {
  if (!Number.isSafeInteger(difference)) throw new RangeError("difference must be a whole number");
  if (!Number.isSafeInteger(costPackPaise) || costPackPaise < 0) throw new RangeError("cost must be whole paise from 0");
  const size = BigInt(packSizeOf(packSize));
  const n = BigInt(Math.abs(difference)) * BigInt(costPackPaise);
  return Number((n + size - 1n) / size);
}
/** The value of an adjustment: the sum of its lines. lines: [{ difference, costPackPaise, packSize }]. */
export const adjustmentValuePaise = (lines) => lines.reduce((sum, l) => sum + differenceValuePaise(l.difference, l.costPackPaise, l.packSize), 0);
/** A count line is ready to submit when it is counted and, when its difference is not 0, has a reason (OTHER also a note). Returns an error code or null. */
export function countLineProblem({ counted, difference, reason, note }) {
  if (counted === null || counted === undefined) return "NOT_COUNTED";
  if (difference === 0) return null;
  if (!COUNT_REASONS.includes(reason)) return "NEEDS_REASON";
  if (reason === "OTHER" && (typeof note !== "string" || note.trim().length < 3)) return "NEEDS_NOTE";
  return null;
}
export const COUNT_LINE_PROBLEM_TEXT = freeze({ NOT_COUNTED: "Count this batch", NEEDS_REASON: "Choose why the count differs", NEEDS_NOTE: "Add a note when the reason is Other" });

// ---- Purchase orders (E4)
/** The total of one order line: packs x rate per pack. */
export function orderLineTotalPaise(packs, ratePackPaise) {
  wholeFrom(packs, 1, "packs");
  wholeFrom(ratePackPaise, 0, "ratePackPaise");
  return packs * ratePackPaise;
}
/** The total of an order. lines: [{ packs, ratePackPaise }]. Never above MAX_ORDER_PAISE (throws RangeError). */
export function orderTotalPaise(lines) {
  const total = lines.reduce((sum, l) => sum + orderLineTotalPaise(l.packs, l.ratePackPaise), 0);
  if (total > MAX_ORDER_PAISE) throw new RangeError("order total is above the backstop");
  return total;
}
/** Packs still due on a line: ordered less accepted so far (never below 0; short-closed and cancelled orders owe nothing, the caller says so). */
export const packsDue = (orderedPacks, acceptedPacks) => Math.max(0, wholeFrom(orderedPacks, 1, "orderedPacks") - wholeFrom(acceptedPacks, 0, "acceptedPacks"));
/** Units on order for the Below reorder level list: the still-due packs of APPROVED and PARTLY_RECEIVED orders x pack size. lines: [{ status, orderedPacks, acceptedPacks, packSize }]. */
export const onOrderUnits = (lines) => lines.reduce((sum, l) => (OPEN_ORDER_STATUSES.includes(l.status) ? sum + packsToUnits(packsDue(l.orderedPacks, l.acceptedPacks), l.packSize) : sum), 0);
/** An order is overdue when it is approved or partly received and its expected date is before today. */
export const isOverdue = ({ status, expectedDate }, today) => OPEN_ORDER_STATUSES.includes(status) && isDateOnly(expectedDate) && expectedDate < today;

// ---- Receipts against an order (E5, ST8, ST9)
/**
 * One batch of a receipt line as the store keeper enters it: `packs` that arrived in good order (before the shelf-life check), `damagedPacks` and
 * `excessPacks` (beyond what was due). Damaged and excess packs are recorded, never stocked. A batch with less than the minimum shelf life
 * (expiring within 90 days of the receipt date) is REJECTED: recorded with its packs, not stocked. Returns { acceptedPacks, rejectedPacks,
 * damagedPacks, excessPacks }.
 */
export function classifyReceiptBatch({ packs, damagedPacks = 0, excessPacks = 0, expiryDate }, receiptDate) {
  wholeFrom(packs, 0, "packs");
  wholeFrom(damagedPacks, 0, "damagedPacks");
  wholeFrom(excessPacks, 0, "excessPacks");
  const short = tooCloseToExpiry(expiryDate, receiptDate);
  return { acceptedPacks: short ? 0 : packs, rejectedPacks: short ? packs : 0, damagedPacks, excessPacks };
}
/**
 * The receipt view of a line: ordered, received before (accepted on earlier receipts), accepted now, damaged, excess, rejected (this receipt) and
 * still due after it. `batches` are the entered batches of the line; `due` = ordered - receivedBefore. { over: true } when accepted now is above
 * what was due (the database refuses it too).
 */
export function receiptLineSummary({ orderedPacks, receivedBeforePacks, batches, receiptDate }) {
  const sums = batches.map((b) => classifyReceiptBatch(b, receiptDate)).reduce(
    (t, c) => ({ acceptedPacks: t.acceptedPacks + c.acceptedPacks, rejectedPacks: t.rejectedPacks + c.rejectedPacks, damagedPacks: t.damagedPacks + c.damagedPacks, excessPacks: t.excessPacks + c.excessPacks }),
    { acceptedPacks: 0, rejectedPacks: 0, damagedPacks: 0, excessPacks: 0 },
  );
  const due = packsDue(orderedPacks, receivedBeforePacks);
  return { orderedPacks, receivedBeforePacks, ...sums, duePacks: due, stillDuePacks: Math.max(0, due - sums.acceptedPacks), over: sums.acceptedPacks > due };
}

// ---- State machines (E4, E6, E7, E8, E2)
const machine = (map) => freeze(Object.fromEntries(Object.entries(map).map(([k, v]) => [k, freeze([...v])])));
/** Whether `from` may become `to` in `transitions`. An unknown state moves nowhere. */
export const canMove = (transitions, from, to) => Object.hasOwn(transitions, from) && transitions[from].includes(to);

export const ORDER_STATUSES = freeze(["WAITING", "APPROVED", "PARTLY_RECEIVED", "RECEIVED", "REJECTED", "CANCELLED", "SHORT_CLOSED"]);
export const ORDER_STATUS_LABELS = freeze({ WAITING: "Waiting for approval", APPROVED: "Approved", PARTLY_RECEIVED: "Partly received", RECEIVED: "Received", REJECTED: "Rejected", CANCELLED: "Cancelled", SHORT_CLOSED: "Short-closed" });
/** Orders a receipt may be recorded against and that count as on order. */
export const OPEN_ORDER_STATUSES = freeze(["APPROVED", "PARTLY_RECEIVED"]);
/** Cancel: before any receipt (WAITING withdraws the request; APPROVED has nothing received). Short-close: after a part receipt only. */
export const ORDER_TRANSITIONS = machine({
  WAITING: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["PARTLY_RECEIVED", "RECEIVED", "CANCELLED"],
  PARTLY_RECEIVED: ["PARTLY_RECEIVED", "RECEIVED", "SHORT_CLOSED"],
  RECEIVED: [],
  REJECTED: [],
  CANCELLED: [],
  SHORT_CLOSED: [],
});
/** The status after a receipt: RECEIVED when every line has nothing still due, else PARTLY_RECEIVED. lines: [{ orderedPacks, acceptedPacks }] (accepted in all, this receipt included). */
export const orderStatusAfterReceipt = (lines) => (lines.every((l) => packsDue(l.orderedPacks, l.acceptedPacks) === 0) ? "RECEIVED" : "PARTLY_RECEIVED");
export const mayReceiveAgainst = (status) => OPEN_ORDER_STATUSES.includes(status);
export const mayCancelOrder = (status) => canMove(ORDER_TRANSITIONS, status, "CANCELLED");
export const mayShortClose = (status) => canMove(ORDER_TRANSITIONS, status, "SHORT_CLOSED");

export const INDENT_STATUSES = freeze(["SUBMITTED", "PARTLY_ISSUED", "CLOSED", "CANCELLED"]);
export const INDENT_STATUS_LABELS = freeze({ SUBMITTED: "Submitted", PARTLY_ISSUED: "Partly issued", CLOSED: "Closed", CANCELLED: "Cancelled" });
export const INDENT_TRANSITIONS = machine({
  SUBMITTED: ["PARTLY_ISSUED", "CLOSED", "CANCELLED"],
  PARTLY_ISSUED: ["PARTLY_ISSUED", "CLOSED"],
  CLOSED: [],
  CANCELLED: [],
});
/** Why a store keeper closes an indent line without issuing the rest. */
export const LINE_CLOSE_REASONS = freeze(["OUT_OF_STOCK", "NOT_NEEDED", "SUBSTITUTED", "OTHER"]);
export const LINE_CLOSE_REASON_LABELS = freeze({ OUT_OF_STOCK: "Out of stock", NOT_NEEDED: "Not needed any more", SUBSTITUTED: "Another item was issued", OTHER: "Other (add a note)" });
/** The indent's status from its lines: CLOSED when every line is issued in full or closed with a reason; PARTLY_ISSUED when anything was issued; else SUBMITTED. lines: [{ requested, issued, closed }]. */
export function indentStatusFromLines(lines) {
  if (lines.length > 0 && lines.every((l) => l.closed || l.issued >= l.requested)) return "CLOSED";
  return lines.some((l) => l.issued > 0) ? "PARTLY_ISSUED" : "SUBMITTED";
}
/** An indent is cancelled by the requester before any issue. */
export const mayCancelIndent = ({ status, issuedUnits }) => status === "SUBMITTED" && issuedUnits === 0;
export const mayIssueAgainst = (status) => status === "SUBMITTED" || status === "PARTLY_ISSUED";

/** An issue to a consuming unit waits for the unit's acknowledgement (ISSUED); one to a store is IN_TRANSIT until the store receives it. A transfer is an issue to a store (same id). */
export const ISSUE_STATUSES = freeze(["ISSUED", "IN_TRANSIT", "ACKNOWLEDGED", "RECEIVED"]);
export const ISSUE_STATUS_LABELS = freeze({ ISSUED: "Waiting for the unit to acknowledge", IN_TRANSIT: "In transit", ACKNOWLEDGED: "Acknowledged", RECEIVED: "Received" });
export const ISSUE_TRANSITIONS = machine({ ISSUED: ["ACKNOWLEDGED"], IN_TRANSIT: ["RECEIVED"], ACKNOWLEDGED: [], RECEIVED: [] });
/** The status an issue starts in: IN_TRANSIT to a store, ISSUED to a consuming unit. */
export const initialIssueStatus = (toStore) => (toStore ? "IN_TRANSIT" : "ISSUED");
/**
 * Acknowledging or receiving less than was issued needs a reason; a transfer shortfall becomes a transit loss adjustment for the units still in
 * TRANSIT. lines: [{ issued, received }]. Returns { short: boolean, shortUnits: number }.
 */
export function shortfall(lines) {
  let shortUnits = 0;
  for (const l of lines) {
    wholeFrom(l.issued, 1, "issued");
    if (!Number.isSafeInteger(l.received) || l.received < 0 || l.received > l.issued) throw new RangeError("received must be from 0 to what was issued");
    shortUnits += l.issued - l.received;
  }
  return { short: shortUnits > 0, shortUnits };
}

export const COUNT_STATUSES = freeze(["OPEN", "SUBMITTED", "CLOSED", "REJECTED", "CANCELLED"]);
export const COUNT_STATUS_LABELS = freeze({ OPEN: "Counting", SUBMITTED: "Waiting for approval", CLOSED: "Closed", REJECTED: "Adjustment rejected", CANCELLED: "Cancelled" });
/** Submitting a count with no difference closes it; otherwise it waits for the adjustment's decision (approved: CLOSED; rejected: REJECTED). One OPEN count per store. */
export const COUNT_TRANSITIONS = machine({ OPEN: ["SUBMITTED", "CLOSED", "CANCELLED"], SUBMITTED: ["CLOSED", "REJECTED"], CLOSED: [], REJECTED: [], CANCELLED: [] });

export const ADJUSTMENT_SOURCES = freeze(["COUNT", "EXPIRED_WRITE_OFF", "TRANSIT_LOSS"]);
export const ADJUSTMENT_SOURCE_LABELS = freeze({ COUNT: "Stock count", EXPIRED_WRITE_OFF: "Expired write-off", TRANSIT_LOSS: "Transit loss" });
export const ADJUSTMENT_STATUSES = freeze(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN"]);
export const ADJUSTMENT_STATUS_LABELS = freeze({ PENDING: "Waiting for approval", APPROVED: "Approved", REJECTED: "Rejected", WITHDRAWN: "Withdrawn" });
export const ADJUSTMENT_TRANSITIONS = machine({ PENDING: ["APPROVED", "REJECTED", "WITHDRAWN"], APPROVED: [], REJECTED: [], WITHDRAWN: [] });

export const RATE_CONTRACT_STATUSES = freeze(["CURRENT", "UPCOMING", "ENDED"]);
export const RATE_CONTRACT_STATUS_LABELS = freeze({ CURRENT: "Current", UPCOMING: "Starts later", ENDED: "Ended" });
/** A contract is CURRENT on `today` when it has started and not ended (valid to null = open; the last day is valid). */
export function rateContractStatus({ validFrom, validTo }, today) {
  if (validFrom > today) return "UPCOMING";
  return validTo !== null && validTo !== undefined && validTo < today ? "ENDED" : "CURRENT";
}

// ---- Non-formulary use (E2, ST4)
export const NON_FORMULARY_STATUSES = freeze(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN"]);
export const NON_FORMULARY_STATUS_LABELS = freeze({ PENDING: "Waiting for the medical superintendent", APPROVED: "Approved", REJECTED: "Rejected", WITHDRAWN: "Withdrawn" });
export const NON_FORMULARY_VALID_DAYS = 30;
/** The encounters a request names: today's OPD visit or a current admission. */
export const NON_FORMULARY_ENCOUNTERS = freeze(["VISIT", "ADMISSION"]);
/**
 * Is an approved non-formulary use valid at the instant `at`? It is valid until the encounter ends or 30 days pass, whichever comes first, by
 * HOSPITAL day (Asia/Kolkata): approved on day D, it is valid through day D + 30 (the whole day, to midnight IST) and not from the start of
 * day D + 31; and through the day the encounter ended (an ended encounter takes no new prescription anyway). `endedAt` null = still current.
 * The purchase and indent rule "approved in the last 30 days" is the same test with no encounter.
 */
export function nonFormularyValidAt({ approvedAt, endedAt = null }, at) {
  const day = hospitalDate(new Date(at));
  if (day > addDays(hospitalDate(new Date(approvedAt)), NON_FORMULARY_VALID_DAYS)) return false;
  return endedAt === null || endedAt === undefined || day <= hospitalDate(new Date(endedAt));
}
/** The last hospital day an approved use is valid: the earlier of D + 30 and the encounter's end day (null end = D + 30). */
export function nonFormularyValidThrough({ approvedAt, endedAt = null }) {
  const thirty = addDays(hospitalDate(new Date(approvedAt)), NON_FORMULARY_VALID_DAYS);
  if (endedAt === null || endedAt === undefined) return thirty;
  const ended = hospitalDate(new Date(endedAt));
  return ended < thirty ? ended : thirty;
}

// ---- Purchase and adjustment limits (E10, ST2, ST3)
/** What a purchase limit covers. */
export const PURCHASE_LIMIT_SCOPES = freeze(["PURCHASE_ORDER", "STOCK_ADJUSTMENT"]);
export const PURCHASE_LIMIT_SCOPE_LABELS = freeze({ PURCHASE_ORDER: "Purchase order", STOCK_ADJUSTMENT: "Stock adjustment" });
/** The approval kinds a limit applies to, and the scope each uses. */
export const STORES_LIMITED_KINDS = freeze({ "pharmacy.purchase_order": "PURCHASE_ORDER", "pharmacy.stock_adjustment": "STOCK_ADJUSTMENT" });
export const storesScopeOfKind = (kind) => STORES_LIMITED_KINDS[kind] ?? null;
/** The limits seeded (ST2, ST3); max null = no limit. Rupees 2,00,000 and 25,000 in paise. */
export const DEFAULT_PURCHASE_LIMITS = freeze({
  materials_manager: freeze({ PURCHASE_ORDER: 20_000_000, STOCK_ADJUSTMENT: 2_500_000 }),
  medical_superintendent: freeze({ PURCHASE_ORDER: null, STOCK_ADJUSTMENT: null }),
});
/** The amount an approval is checked against: the order total, or the adjustment's value (absolute). */
export const storesLimitAmountPaise = (kind, amountPaise) => {
  if (!storesScopeOfKind(kind)) throw new RangeError("not a limited kind");
  return wholeFrom(amountPaise, 0, "amountPaise");
};

// ---- Dates
/** An expected delivery date is today or later and within a year (a typo backstop). */
export const expectedDateProblem = (date, today) => (!isDateOnly(date) ? "NOT_A_DATE" : date < today ? "IN_THE_PAST" : date > addDays(today, 365) ? "TOO_FAR" : null);
export const EXPECTED_DATE_PROBLEM_TEXT = freeze({ NOT_A_DATE: "Enter a real date as YYYY-MM-DD", IN_THE_PAST: "The expected date is before today", TOO_FAR: "The expected date is more than a year away" });
