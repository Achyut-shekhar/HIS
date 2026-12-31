// Request schemas for /api/v1/billing, shared by the API (validation) and the
// web app (form checks), so a rule is written once. Every object is strict: an
// unknown key (priceListId, amountRupees, ...) is a 422, never silently
// dropped. Messages never repeat the typed value. Rules that need "today"
// (the effective-date window) or the database (codes that exist, the pending
// rule) are checked by the server after these.
//
// Codes are checked as typed (ASCII only), then upper-cased, so Unicode case
// mapping can never turn another character into A-Z (the Turkish dotless i
// upper-cases to I).
//
// The CSV import's contracts (tariffImportRequest, catalogueImportRequest and
// the CSV headers) come with it in slice 2b.
import { z } from "zod";
import { MAX_CASH_PAISE, MAX_FLOAT_PAISE, MAX_FORM_LINES, MAX_REFERENCE_LENGTH } from "../billing-limits.js";
import { daysBetween, isDateOnly } from "../dates.js";
import { MAX_TARIFF_PAISE } from "../money.js";
import { REFUND_PAYEE_NAME_MAX, REFUND_PAYEE_RELATION_MAX } from "../stay-end-rules.js";
import { collapse, emptyRequest, HIDDEN, HIDDEN_MESSAGE, hold, listCursor, noteText, orNull, OTHER_NEEDS_NOTE, rowVersion, textOrNull, uuid } from "./common.js";
import { departmentCode } from "./hr.js";

export const PAYER_TYPES = Object.freeze(["CASH", "CORPORATE", "INSURER", "TPA", "GOVT_SCHEME"]);
/** Payer types a price list created by a catalogue change may have: the CASH list comes from the migration. */
export const PANEL_PAYER_TYPES = Object.freeze(PAYER_TYPES.filter((t) => t !== "CASH"));
export const SERVICE_CATEGORIES = Object.freeze(["CONSULTATION", "INVESTIGATION", "PROCEDURE", "ACCOMMODATION", "OTHER"]);
export const TARIFF_ACTIONS = Object.freeze(["SET", "END"]);
export const TARIFF_CHANGE_REASONS = Object.freeze(["NEW_SERVICE", "REVISION", "PANEL_AGREEMENT", "CORRECTION", "DISCONTINUE", "OTHER"]);
export const CATALOGUE_OPS = Object.freeze([
  "SERVICE_CREATE",
  "SERVICE_UPDATE",
  "SERVICE_DEACTIVATE",
  "PRICE_LIST_CREATE",
  "PRICE_LIST_DEACTIVATE",
]);
/**
 * Why a staff member may not carry a doctor-specific price (the first failing
 * condition). NO_CURRENT_REGISTRATION: holds the doctor role, but has no
 * current verified registration of the profession it needs, so the role does
 * not count (docs/decisions/0005-professional-registration.md, R10).
 */
export const DOCTOR_INELIGIBLE_REASONS = Object.freeze(["STAFF_NOT_ACTIVE", "NO_ACTIVE_LOGIN", "NOT_A_DOCTOR", "NO_CURRENT_REGISTRATION"]);

const RUPEE = "\u20B9";

// ---- Codes
const asciiCode = (pattern, message) =>
  z
    .string({ error: message })
    .trim()
    .regex(pattern, hold(message))
    .overwrite((s) => s.toUpperCase());

export const serviceCode = asciiCode(
  /^[A-Za-z0-9][A-Za-z0-9-]{1,23}$/,
  "A service code has 2 to 24 letters, digits or hyphens, and starts with a letter or digit",
);
export const priceListCode = asciiCode(
  /^[A-Za-z][A-Za-z0-9_-]{1,15}$/,
  "A price list code has 2 to 16 letters, digits, _ or -, and starts with a letter",
);
// Departments belong to HR (hr.js): the catalogue uses HR's code rule.
export { departmentCode };
// Kept as typed: staff.employee_no has no case rule, and is matched exactly.
const EMPLOYEE_NO_MESSAGE = "An employee number has up to 32 letters, digits, /, _ or -, and starts with a letter or digit";
export const employeeNo = z
  .string({ error: EMPLOYEE_NO_MESSAGE })
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9/_-]{0,31}$/, EMPLOYEE_NO_MESSAGE);

// ---- Values
const AMOUNT_MESSAGE = "Enter the price as a whole number of paise from 0";
/** Integer paise in [0, MAX_TARIFF_PAISE]: never a float, never rupees. */
export const amountPaise = z
  .int({ error: AMOUNT_MESSAGE })
  .min(0, AMOUNT_MESSAGE)
  .max(MAX_TARIFF_PAISE, `At most ${RUPEE}1,00,00,000`);

const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
export const effectiveDate = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, DATE_MESSAGE);

// ---- Names: the his_is_clean_text rules, single spaces, and an ASCII letter
// or digit first (so no valid name looks like a spreadsheet formula: =, +, -,
// @). Hidden characters, line breaks and tabs included, are refused before
// the spaces are collapsed, so a line break is refused rather than folded
// into a space.
const NAME_START = /^[A-Za-z0-9]/;
const displayName = (max, missing) =>
  z
    .string({ error: missing })
    .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
    .overwrite(collapse)
    .min(1, hold(missing))
    .min(2, hold("Use at least 2 characters"))
    .max(max, hold(`Use at most ${max} characters`))
    .regex(NAME_START, hold("Start the name with a letter or digit"));
export const serviceName = displayName(120, "Enter the service name");
export const priceListName = displayName(100, "Enter the price list name");

const changeNote = noteText(500);
const linesOf = (line) =>
  z
    .array(line, { error: "Add at least one line" })
    .min(1, "Add at least one line")
    .max(MAX_FORM_LINES, `At most ${MAX_FORM_LINES} lines in one change`);

// ---- Tariff changes (POST /billing/tariff-changes and /check)
export const tariffLineInput = z
  .object({
    priceListCode,
    serviceCode,
    doctorEmployeeNo: orNull(employeeNo).default(null),
    action: z.enum(TARIFF_ACTIONS, { error: "Choose SET or END" }),
    amountPaise: amountPaise.nullable().default(null),
  })
  .strict()
  .refine((l) => l.action !== "SET" || l.amountPaise !== null, { error: "Enter the new price", path: ["amountPaise"] })
  .refine((l) => l.action !== "END" || l.amountPaise === null, { error: "An END line has no amount", path: ["amountPaise"] });

export const tariffChangeRequest = z
  .object({
    effectiveFrom: effectiveDate,
    reason: z.enum(TARIFF_CHANGE_REASONS, { error: "Choose the reason for the change" }),
    note: changeNote.default(null),
    lines: linesOf(tariffLineInput),
  })
  .strict()
  .refine((r) => r.reason !== "OTHER" || r.note !== null, { error: OTHER_NEEDS_NOTE, path: ["note"] });

// ---- Catalogue changes (POST /billing/catalogue-changes and /check)
const CASH_EXISTS = "The cash list already exists";
const category = z.enum(SERVICE_CATEGORIES, { error: "Choose the category" });
const serviceFields = {
  code: serviceCode,
  name: serviceName,
  category,
  departmentCode: orNull(departmentCode).default(null),
  doctorPricing: z.boolean({ error: "Say whether doctor-specific prices are allowed" }),
};
export const catalogueLineInput = z.discriminatedUnion(
  "op",
  [
    z.object({ op: z.literal("SERVICE_CREATE"), ...serviceFields }).strict(),
    z.object({ op: z.literal("SERVICE_UPDATE"), ...serviceFields }).strict(),
    z.object({ op: z.literal("SERVICE_DEACTIVATE"), code: serviceCode }).strict(),
    z
      .object({
        op: z.literal("PRICE_LIST_CREATE"),
        code: priceListCode.refine((c) => c !== "CASH", CASH_EXISTS),
        name: priceListName,
        payerType: z.enum(PANEL_PAYER_TYPES, { error: (issue) => (issue.input === "CASH" ? CASH_EXISTS : "Choose the payer type") }),
        fallbackToCash: z.boolean({ error: "Say whether this panel uses cash prices where it has none" }),
      })
      .strict(),
    z.object({ op: z.literal("PRICE_LIST_DEACTIVATE"), code: priceListCode }).strict(),
  ],
  { error: "Choose what this line does" },
);

export const catalogueChangeRequest = z
  .object({
    note: changeNote.default(null),
    lines: linesOf(catalogueLineInput),
  })
  .strict();

// ---- Queries and params
const searchText = z
  .string({ error: "Type a code or a name" })
  .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
  .overwrite(collapse)
  .min(2, hold("Type at least 2 characters"))
  .max(60, hold("Use at most 60 characters"));

/** GET /billing/services: a blank q means no search. */
export const serviceListQuery = z
  .object({
    q: orNull(searchText).optional(),
    category: category.optional(),
    cursor: z.string().max(100).optional(),
  })
  .strict();

/** GET /billing/price-lists/:id/tariffs: `on` defaults to today on the server. */
export const listTariffsQuery = z.object({ on: effectiveDate.optional() }).strict();

export const serviceIdParams = z.object({ id: uuid("Not a valid service id") }).strict();
export const priceListIdParams = z.object({ id: uuid("Not a valid price list id") }).strict();

// ---- Charges, cashier sessions and receipts (slice 3: the OPD fee). The
// server computes every amount due; the client only states the amount its
// screen showed (expectedAmountPaise, in contracts/opd.js) and the cash it
// counted. Nothing here carries a price.
//
// The answers:
// - GET /billing/cashier-sessions/current -> { session: CashierSession | null };
//   POST /billing/cashier-sessions (201) and POST .../:id/close -> { session }.
//   CashierSession: { id, counterName, businessDate, status, version,
//   openingFloatPaise, openedAt, closedAt, totals: [{ mode, count, amountPaise }]
//   (one per PAYMENT_MODES, in that order), expectedCashPaise (the opening
//   float plus the cash receipts; while open, as of now), countedCashPaise,
//   differenceReason }. An OPEN session whose businessDate is not the hospital
//   date today is still answered as current, but takes no payment (409
//   session_stale { sessionId, businessDate }): the cashier closes it and opens
//   today's.
// - GET /billing/receipts/:id -> { receipt: Receipt }. Receipt: { id, receiptNo,
//   createdAt, amountPaise, mode, reference, patient: { id, uhid, fullName },
//   visit: { id, visitNo, serviceDate }, lines: [{ chargeId, name, serviceName (the same text; name is current),
//   amountPaise }], cashier: { displayName }, counterName }.
// - GET /billing/charge-exceptions -> { exceptions: [{ id, createdAt,
//   serviceDate, reason, patient: { id, uhid, fullName }, visit: { id, visitNo },
//   service: { id, code, name }, doctor: { staffId, fullName } | null,
//   priceList: { id, name } }] }, newest first (at most 200).

/** How a fee is paid at the counter. CARD and UPI need the reference typed from the terminal or the payer's screen. */
export const PAYMENT_MODES = Object.freeze(["CASH", "CARD", "UPI"]);
export const CASHIER_SESSION_STATUSES = Object.freeze(["OPEN", "CLOSED"]);
/** Why a charge could not be priced (resolvePrices' NO_TARIFF reasons). */
export const CHARGE_EXCEPTION_REASONS = Object.freeze(["NOT_IN_LIST", "NOT_IN_LIST_OR_CASH"]);

/**
 * A short typed label: hidden characters refused before spaces are
 * collapsed, 1 to `max` characters, an ASCII letter or digit first (so it
 * never looks like a spreadsheet formula on an export).
 */
export const shortLabel = (max, missing) =>
  z
    .string({ error: missing })
    .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
    .overwrite(collapse)
    .min(1, hold(missing))
    .max(max, hold(`Use at most ${max} characters`))
    .regex(NAME_START, hold("Start with a letter or digit"));

/** A card slip's or UPI screen's reference number, as typed (case kept). */
export const paymentReference = shortLabel(MAX_REFERENCE_LENGTH, "Enter the reference number");
export const counterName = shortLabel(MAX_REFERENCE_LENGTH, "Enter the counter name");

const wholePaise = (min, max, message, maxMessage) =>
  z.int(hold(message)).min(min, hold(message)).max(max, hold(maxMessage));

/** POST /billing/cashier-sessions: open my session. */
export const openCashierSessionRequest = z
  .object({
    counterName,
    openingFloatPaise: wholePaise(0, MAX_FLOAT_PAISE, "Enter the opening cash as a whole number of paise from 0", `At most ${RUPEE}10,00,000`),
  })
  .strict();

/**
 * POST /billing/cashier-sessions/:id/close. The server computes the expected
 * cash; when the counted cash differs, differenceReason is required (the
 * server checks it, since only it knows the expected amount).
 */
export const closeCashierSessionRequest = z
  .object({
    countedCashPaise: wholePaise(0, MAX_CASH_PAISE, "Enter the counted cash as a whole number of paise from 0", `At most ${RUPEE}10,00,00,000`),
    differenceReason: noteText(200).default(null),
    version: rowVersion,
  })
  .strict();

export const receiptIdParams = z.object({ id: uuid("Not a valid receipt id") }).strict();
export const cashierSessionIdParams = z.object({ id: uuid("Not a valid session id") }).strict();
/** GET /billing/charge-exceptions and GET /billing/cashier-sessions/current take no query. */
export const noQuery = emptyRequest;

// ---- Discounts and refunds (slice 10a). Paths under /api/v1/billing; every one hospital-wide.
//
// - POST /discounts (Idempotency-Key; billing.discount.propose and billing.discount.read) { chargeId, amountPaise,
//   reasonCode, note } -> 201 { discount: Discount, approvalRequest: ApprovalSummary }, Location /api/v1/approvals/:id.
//   409 discount_pending { discountId } | already_paid { receiptId } | item_cancelled | invalid_state { reason };
//   422 discount_too_large { chargeAmountPaise }; 422 validation_failed (a panel's or a medicine's charge, an unknown
//   or inactive reason, a note the reason needs); 404 for an unknown charge.
// - POST /discounts/:id/withdraw (the proposer) { version } -> { discount }; 409 conflict (stale version), 403.
// - POST /discounts/search (billing.discount.read) { from, to, cursor } -> { discounts: [Discount], totals: { byReason:
//   [{ reasonCode, reasonName, count, amountPaise }], count, amountPaise }, nextCursor }. Dates are the hospital date
//   the discount was proposed; the rows are every status, newest first; totals count APPROVED discounts only.
// - POST /refunds (Idempotency-Key; billing.refund.propose and billing.refund.read) { chargeId, reasonCode, note } ->
//   201 { refund: Refund, approvalRequest }. 409 not_refundable | already_refunded { refundId, status } | invalid_state.
// - POST /refunds/:id/withdraw { version } -> { refund }.
// - GET /refunds/to-pay?cursor= (billing.refund.read) -> { refunds: [Refund], nextCursor }: APPROVED, not yet paid, oldest first.
// - POST /refunds/:id/pay (Idempotency-Key; billing.payment.collect) { version, mode, reference } -> { refund } (PAID, with
//   its number). 409 no_open_session | session_stale | invalid_state { status } | conflict (stale version).
// - GET /refunds/:id (billing.refund.read) -> { refund }: the voucher (logged as an access).
// - POST /refunds/search (billing.refund.read) { from, to, status, cursor } -> { refunds, totals: { count, amountPaise },
//   nextCursor }; totals count PAID refunds only.
// - GET /discount-reasons and GET /refund-reasons (any of the discount or refund read or propose permissions)
//   -> { reasons: [{ code, name, noteRequired }] } (active ones, in order).
//
// Discount: { id, version, status, amountPaise, reason: { code, name }, note, createdAt, proposedBy: { displayName }, mine (true when the caller proposed it: only they can withdraw),
//   decidedAt, decidedBy: { displayName } | null, approvalRequestId, charge: { id, name, kind: ORDER | CONSULTATION,
//   amountPaise }, patient: { id, uhid, fullName }, visit: { id, visitNo, serviceDate } }.
// Refund: { id, version, status, amountPaise, reason: { code, name }, note, createdAt, proposedBy: { displayName }, mine (true when the caller proposed it: only they can withdraw),
//   approvalRequestId, charge: { id, name, kind }, receipt: { id, receiptNo }, patient, visit, refundNo, mode, reference,
//   paidAt, paidBy: { displayName } | null, counterName }.
// The OPD bill, fees due and orders due carry, per line: discount { id, status, amountPaise, reasonCode } | null (while
// PENDING or APPROVED), payablePaise (amount less approved discount) and refund { id, status, number } | null.

export const DISCOUNT_STATUSES = Object.freeze(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN"]);
export const REFUND_STATUSES = Object.freeze(["PENDING", "APPROVED", "PAID", "REJECTED", "WITHDRAWN"]);
/** The reason codes the migration seeds (the hospital may add more later; the server checks the lookup). */
export const DISCOUNT_REASON_CODES = Object.freeze(["STAFF", "SENIOR_CITIZEN", "FINANCIAL_HARDSHIP", "DOCTOR_REQUEST", "MANAGEMENT", "OTHER"]);
export const REFUND_REASON_CODES = Object.freeze(["NOT_SEEN", "TEST_NOT_DONE", "ORDER_CANCELLED", "BILLING_ERROR", "OTHER"]);
/** The most a discount note or a refund note holds. */
export const MAX_REASON_NOTE = 300;
/** The longest date range a discount or refund search covers, in days. */
export const MAX_SEARCH_DAYS = 366;

const REASON_MESSAGE = "Choose a reason";
/** A reason code as the lookup stores it: upper-case letters, digits and _ (checked against the lookup by the server). */
export const reasonCode = z
  .string({ error: REASON_MESSAGE })
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9_]{1,23}$/, hold(REASON_MESSAGE))
  .overwrite((s) => s.toUpperCase());

const needsNote = (value) => value.reasonCode !== "OTHER" || value.note !== null;

/** POST /billing/discounts. The amount is the discount in paise (the screen turns a percentage into paise). */
export const proposeDiscountRequest = z
  .object({
    chargeId: uuid("Choose a line"),
    amountPaise: z
      .int(hold("Enter the discount as a whole number of paise from 1"))
      .min(1, hold("Enter a discount of at least 1 paisa"))
      .max(MAX_TARIFF_PAISE, hold(`At most ${RUPEE}1,00,00,000`)),
    reasonCode,
    note: noteText(MAX_REASON_NOTE).default(null),
  })
  .strict()
  .refine(needsNote, { error: OTHER_NEEDS_NOTE, path: ["note"] });

/** POST /billing/refunds: the amount is never typed; it is what the receipt paid for the line. */
export const proposeRefundRequest = z
  .object({
    chargeId: uuid("Choose a line"),
    reasonCode,
    note: noteText(MAX_REASON_NOTE).default(null),
  })
  .strict()
  .refine(needsNote, { error: OTHER_NEEDS_NOTE, path: ["note"] });

/** POST /billing/discounts/:id/withdraw and POST /billing/refunds/:id/withdraw. */
export const withdrawProposalRequest = z.object({ version: rowVersion }).strict();
export const discountIdParams = z.object({ id: uuid("Not a valid discount id") }).strict();
export const refundIdParams = z.object({ id: uuid("Not a valid refund id") }).strict();

const FROM_MESSAGE = "Enter the first day as YYYY-MM-DD";
const TO_MESSAGE = "Enter the last day as YYYY-MM-DD";
const dateRange = (shape) =>
  z
    .object({
      from: z.string({ error: FROM_MESSAGE }).refine(isDateOnly, FROM_MESSAGE),
      to: z.string({ error: TO_MESSAGE }).refine(isDateOnly, TO_MESSAGE),
      ...shape,
      cursor: listCursor.optional(),
    })
    .strict()
    .refine((r) => r.from <= r.to, { error: "The first day is after the last day", path: ["from"] })
    .refine((r) => !isDateOnly(r.from) || !isDateOnly(r.to) || daysBetween(r.from, r.to) < MAX_SEARCH_DAYS, { error: `Choose at most ${MAX_SEARCH_DAYS} days`, path: ["to"] });

/** POST /billing/discounts/search (POST: the rows name patients). */
export const discountSearchRequest = dateRange({});
/** POST /billing/refunds/search. */
export const refundSearchRequest = dateRange({ status: z.enum(REFUND_STATUSES, { error: "Choose a status" }).optional() });
/** GET /billing/refunds/to-pay. */
export const refundsToPayQuery = z.object({ cursor: listCursor.optional() }).strict();

/** POST /billing/refunds/:id/pay: the cashier pays it out of their own open session. */
export const payRefundRequest = z
  .object({
    version: rowVersion,
    mode: z.enum(PAYMENT_MODES, { error: "Choose Cash, Card or UPI" }),
    reference: orNull(paymentReference).default(null),
    // Slice 25 (SEV-1): after a death a refund approved while the patient was alive is paid to a named relative (422 refund_payee_required); both or neither.
    payeeName: textOrNull(REFUND_PAYEE_NAME_MAX, 2).default(null),
    payeeRelation: textOrNull(REFUND_PAYEE_RELATION_MAX, 2).default(null),
  })
  .strict()
  .refine((p) => p.mode === "CASH" || p.reference !== null, { error: "Enter the reference number", path: ["reference"] })
  .refine((p) => p.mode !== "CASH" || p.reference === null, { error: "A cash refund has no reference number", path: ["reference"] })
  .refine((p) => (p.payeeName === null) === (p.payeeRelation === null), { error: "Enter both the payee's name and the relation, or neither", path: ["payeeName"] });

// ---- Day close, the accounts export and pricing charge exceptions (slice 10b). Paths under /api/v1/billing.
//
// - GET /day-closes?cursor= (billing.day_close) -> { dayCloses: [DayClose], nextCursor }, newest date first.
// - GET /day-closes/preview/:date (billing.day_close) -> { businessDate, closed, closable, blockedBy: null | "TODAY_OR_FUTURE" |
//   "OPEN_SESSIONS", openSessions, sessions: [{ id, counterName, cashierName, status, openingFloatPaise, expectedCashPaise,
//   countedCashPaise, differenceReason }], totals: Totals, dayClose: DayClose | null }.
// - POST /day-closes (Idempotency-Key) { businessDate, cardSettledPaise, upiSettledPaise, reason } -> 201 { dayClose }.
//   409 day_closed | day_not_closable { openSessions, businessDate }; 422 validation_failed (a reason is needed for a difference).
// - GET /day-closes/:date/export (billing.day_close) -> text/csv attachment of a closed day (404 until closed).
// - GET /charge-exceptions?status=unresolved|resolved|all (billing.charge.read; default unresolved).
// - POST /charge-exceptions/:id/price (Idempotency-Key; billing.exception.price) -> 201 { charge }.
//   409 no_tariff | already_priced { chargeId } | invalid_state { reason } | item_cancelled.
//
// Totals: { receipts: [{ mode, count, amountPaise }], refunds: [{ mode, count, amountPaise }], receiptCount, refundCount,
//   receiptsPaise, refundsPaise, netPaise, expectedCashPaise, countedCashPaise, cash/card/upi: { receivedPaise, refundedPaise,
//   expectedPaise (cash: the sessions' expected cash; card, upi: received less refunded), } }.
// DayClose: { id, businessDate, closedAt, closedBy: { displayName }, sessionCount, totals, settled: { cardPaise, upiPaise },
//   differences: { cashPaise, cardPaise, upiPaise } (signed), reason }.

/** A closed day's reason for a difference: 3..500 characters, or none. */
const DAY_REASON_MAX = 500;

/** GET /billing/day-closes. */
export const dayClosesQuery = z.object({ cursor: listCursor.optional() }).strict();
/** GET /billing/day-closes/preview/:date and /export. */
export const dayCloseDateParams = z.object({ date: z.string({ error: "Enter the day as YYYY-MM-DD" }).refine(isDateOnly, "Enter the day as YYYY-MM-DD") }).strict();

/**
 * POST /billing/day-closes: the earlier business date, the card and UPI settlement totals the terminals' settlement
 * reports show (whole paise, 0 allowed) and a reason when anything differs (the server checks it: only it knows the
 * expected amounts).
 */
export const closeDayRequest = z
  .object({
    businessDate: z.string({ error: "Choose the day to close" }).refine(isDateOnly, "Choose the day to close"),
    cardSettledPaise: wholePaise(0, MAX_CASH_PAISE, "Enter the card settlement total as a whole number of paise from 0", `At most ${RUPEE}10,00,00,000`),
    upiSettledPaise: wholePaise(0, MAX_CASH_PAISE, "Enter the UPI settlement total as a whole number of paise from 0", `At most ${RUPEE}10,00,00,000`),
    reason: noteText(DAY_REASON_MAX).default(null),
  })
  .strict();

/** GET /billing/charge-exceptions: which ones to list (default unresolved). */
export const CHARGE_EXCEPTION_FILTERS = Object.freeze(["unresolved", "resolved", "all"]);
export const chargeExceptionsQuery = z.object({ status: z.enum(CHARGE_EXCEPTION_FILTERS, { error: "Choose unresolved, resolved or all" }).default("unresolved") }).strict();
export const chargeExceptionIdParams = z.object({ id: uuid("Not a valid exception id") }).strict();
