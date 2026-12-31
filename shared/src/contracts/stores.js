// Request schemas and answer shapes for Pharmacy and stores (Phase 2 slice 29, docs/decisions/0033-pharmacy-stores.md; workflows Pharmacy and
// stores steps 1 to 5, 8's feed and 10), shared by the API and the web app. Every request object is strict: an unknown key (a price, a pack size on an
// order line, a rate, a status, a system quantity, a store id, a patient id) is a 422. Purchase prices come ONLY from rate contracts: no order, receipt
// or indent request carries one (a receipt carries the MRP printed on the pack, a stock fact). Stock quantities are UNITS; orders and contracts are
// PACKS (stores-rules.js converts). Amounts are integer paise named ...Paise; dates are YYYY-MM-DD hospital dates; instants are ISO strings. No patient
// data in a URL or a log: ids are random UUIDs; no list is searched by patient. Pure rules are in ../stores-rules.js.
//
// ROUTES. All under /api/v1/pharmacy (the pharmacy module's router, mounted at /pharmacy). Permission in brackets; "any of" = one of them is enough.
// A grant for a UNIT (indent, count, acknowledge, receive) covers that unit's own indents, stores and issues; a hospital-wide grant covers every unit.
// An id outside the caller's reach, or unknown, is a 404. (IK) = the creating POST takes an Idempotency-Key header (requireIdempotencyKey(scope)).
// Approval kinds (platform/approvals; Review titles identical on server and web): pharmacy.rate_contract, pharmacy.purchase_order, pharmacy.stock_adjustment,
// pharmacy.non_formulary_use, pharmacy.approval_limit_change (STORES_APPROVAL_KINDS below). Creating routes that raise one answer
// 201 { ..., approvalRequest: ApprovalSummary } with Location /api/v1/approvals/:id. Purchase orders and stock adjustments are also refused at the decision
// above the decider's limit: 403 above_approval_limit { limitPaise, amountPaise } (HIS37 in the database); their ApprovalSummary carries
// blockedBy: "above_your_limit" for a viewer whose limit is too low.
//
// Stores and lookups
//   GET  /pharmacy/store-directory                          every store with its kind and unit: { stores: [Store] }                                 [any of pharmacy.stock.read, reorder.set, count.do, indent.read, indent.create, issue, purchase.read]
//   GET  /pharmacy/indent-units                             the units the caller may raise indents for (a hospital-wide grant: every unit): { units: [IndentUnit] } [pharmacy.indent.create]
//   GET  /pharmacy/store-items?q=&kind=                     active items of the item master (up to 50), q = code or name words: { items: [StoreItem] }   [any of rate_contract.read, purchase.read, indent.create, reorder.set, count.do, non_formulary.request]
//   GET  /pharmacy/store-vendors?q=                         active vendors (up to 50): { vendors: [{ id, name }] }                                  [any of pharmacy.rate_contract.read, purchase.read]
// Existing routes that change (their request schemas are in pharmacy.js and prescriptions.js):
//   GET  /pharmacy/stock?q=&storeCode=, GET /pharmacy/near-expiry?storeCode=   gain the optional store (absent = OPD_PHARMACY, as before); the answer shapes do not change.
//                                                           Blind counts (ST13): 409 count_open { countId } while the caller has an OPEN count of that store (stock, near expiry, expired and below-reorder would show the system quantity)
//   The bounce list (GET /pharmacy/bounces) and the OT implant register (POST /ot/implants/search) name patients: they need pharmacy.register.read (pharmacist), not stock.read (stores roles).
//   GET  /pharmacy/items?q=&visitId=&admissionId=           (prescriptions.js formularyQuery) with a visit or admission also lists that patient's approved non-formulary
//                                                           medicines, each marked nonFormularyApproved: true; a non-formulary item without an approved use is refused 409 non_formulary_not_approved { lines }
//   POST /pharmacy/goods-receipts                           (existing) refuses storeCode MAIN (not in RECEIPT_STORE_CODES): a receipt into the main store names an order (below)
// Reorder levels and Below reorder level (step 1)
//   GET  /pharmacy/reorder-levels?storeCode=                the store's reorder and maximum levels: ReorderLevelsAnswer                             [any of pharmacy.stock.read, pharmacy.reorder.set]
//   PUT  /pharmacy/reorder-levels                           set one item's levels (no approval, audited, ST16): setReorderLevelRequest -> { level: ReorderLevel }   [pharmacy.reorder.set]
//                                                           422 when max < reorder; 404 unknown store or item; 409 store_not_countable for TRANSIT
//   GET  /pharmacy/below-reorder?storeCode=                 the items at or below their reorder level, and bounced-often items: BelowReorderAnswer  [pharmacy.stock.read]  409 count_open for a store the caller is counting right now
// Rate contracts (E3)
//   GET  /pharmacy/rate-contracts?itemId=&vendorId=&status= contracts (current, starting later, ended) and the changes waiting: RateContractsAnswer   [pharmacy.rate_contract.read]
//   POST /pharmacy/rate-contracts                  (IK)     propose a new contract: proposeRateContractRequest -> 201 { approvalRequest } (kind pharmacy.rate_contract, op CREATE)  [pharmacy.rate_contract.propose]
//   POST /pharmacy/rate-contracts/:id/end          (IK)     propose ending one on a date: endRateContractRequest -> 201 { approvalRequest } (op END)  [pharmacy.rate_contract.propose]
//                                                           409 conflict when a change for this contract already waits (approval_pending); stale (vendor or item inactive, overlap) is refused at the decision
// Purchase orders (E4)
//   GET  /pharmacy/purchase-orders?status=&vendorId=&cursor=  a page of orders, newest first: PurchaseOrdersAnswer (status OVERDUE = approved or partly received past the expected date)  [pharmacy.purchase.read]
//   POST /pharmacy/purchase-orders                 (IK)     raise an order (this IS asking for approval): raisePurchaseOrderRequest -> 201 { order: PurchaseOrder, approvalRequest }  [pharmacy.purchase.create]
//                                                           409 no_rate_contract { lines }, 409 non_formulary_not_approved { lines }, 404 vendor or item, 422 expected date
//   GET  /pharmacy/purchase-orders/:id                      one order with its lines and receipts: { order: PurchaseOrder }; the Print page prints an APPROVED, PARTLY_RECEIVED or RECEIVED order from this  [pharmacy.purchase.read]
//   POST /pharmacy/purchase-orders/:id/cancel               cancel before any receipt, with a reason: orderActionRequest -> { order }; 409 order_not_changeable  [pharmacy.purchase.create]
//   POST /pharmacy/purchase-orders/:id/short-close          the rest will not come (PARTLY_RECEIVED only): orderActionRequest -> { order }; 409 order_not_changeable  [any of pharmacy.purchase.create, pharmacy.purchase.approve]
// Goods receipt against an order (E5)
//   GET  /pharmacy/purchase-orders/:id/receipts             the order's receipts, newest first: { receipts: [Receipt] }                              [any of pharmacy.purchase.read, pharmacy.receipt.create]
//   POST /pharmacy/purchase-orders/:id/receipts    (IK)     receive against the order into the MAIN store: receiveAgainstOrderRequest -> 201 { receipt: Receipt, order: PurchaseOrder }  [pharmacy.receipt.create]
//                                                           409 not_receivable, 409 receipt_over_due { lines, due }, 409 batch_mismatch { lines }, 409 conflict (invoice number used by this vendor), 422 too_close_to_expiry never (rejected instead)
//   GET  /pharmacy/direct-receipts?from=&to=                receipts without an order (OPD pharmacy and OT store, ST7), by date, newest first: { receipts: [DirectReceipt] }  [pharmacy.purchase.read]
// Indents (step 2)
//   POST /pharmacy/indents/usual-use                        usual use and highlight per line before saving (saves nothing): usualUseRequest -> { lines: [UsualUseLine] }  [pharmacy.indent.create]
//   POST /pharmacy/indents                         (IK)     raise an indent to the main store: raiseIndentRequest -> 201 { indent: Indent }; 404 unit outside the grant; 409 non_formulary_not_approved { lines }, 422 item_inactive
//                                                                                                                                                  [pharmacy.indent.create]
//   GET  /pharmacy/indents?status=&unitId=&cursor=          a page of indents, newest first (a unit's people see their units' only; the store keeper and materials manager see all): IndentsAnswer  [pharmacy.indent.read]
//   GET  /pharmacy/indents/:id                              one indent: { indent: Indent }                                                          [pharmacy.indent.read]
//   POST /pharmacy/indents/:id/cancel                       cancel before any issue: cancelIndentRequest -> { indent }; 409 indent_not_open     [pharmacy.indent.create]
//   GET  /pharmacy/indents/:id/issue-plan                   what the store keeper issues: IssuePlanAnswer (batches earliest expiry first, expired skipped)  [pharmacy.issue]
// Issue (step 5) and receiving transfers
//   POST /pharmacy/indents/:id/issues              (IK)     issue units per line from the main store, or close a line with a reason: issueRequest -> 201 { issue: Issue, indent: Indent }
//                                                           409 indent_not_open, 409 issue_over_request { lines }, 409 insufficient_stock { lines }, 409 conflict (stale indent version)  [pharmacy.issue]
//   GET  /pharmacy/issues?status=&toUnitId=&short=&cursor=  a page of issues, newest first; short = "1" lists acknowledged or received short only: IssuesAnswer  [any of pharmacy.indent.read, pharmacy.issue]
//   GET  /pharmacy/issues/:id                               one issue with its batch rows: { issue: Issue }                                         [any of pharmacy.indent.read, pharmacy.issue]
//   POST /pharmacy/issues/:id/acknowledge                   the consuming unit confirms it received (in full, or less with a reason; no stock moves): acknowledgeIssueRequest -> { issue }
//                                                           409 issue_state_changed; 404 an issue to a store (those are received as transfers)  [pharmacy.indent.create, for the issue's unit]
//   GET  /pharmacy/transfers?status=&storeCode=             issues to stores (a transfer IS an issue to a store; the transfer id is the issue id): { transfers: [Issue] } (IN_TRANSIT first, then newest, at most 100)  [pharmacy.count.do, for the store's unit]
//   GET  /pharmacy/transfers/:id                            { transfer: Issue }                                                                     [pharmacy.count.do, for the store's unit]
//   POST /pharmacy/transfers/:id/receive           (IK)     the store receives per batch (at most issued); a shortfall needs a reason and raises a transit loss adjustment:
//                                                           receiveTransferRequest -> { transfer: Issue, adjustment: AdjustmentSummary | null, approvalRequest: ApprovalSummary | null }  409 issue_state_changed  [pharmacy.count.do, for the store's unit]
// Counts, adjustments and expired stock (step 10)
//   GET  /pharmacy/counts?storeCode=&status=&cursor=        a page of counts, newest first: CountsAnswer                                            [any of pharmacy.count.do, pharmacy.adjustment.approve]
//   POST /pharmacy/counts                          (IK)     start a count of a store (MAIN, PHARMACY or OT), all items or one item kind: startCountRequest -> 201 { count: Count }
//                                                           409 count_open { countId, status } (the store has a count that is OPEN, or SUBMITTED with its adjustment still waiting), 409 store_not_countable (TRANSIT)  [pharmacy.count.do, for the store's unit]
//   GET  /pharmacy/counts/:id                               one count: { count: Count } (while OPEN no line carries the system quantity or a difference)  [any of pharmacy.count.do, pharmacy.adjustment.approve]
//   PUT  /pharmacy/counts/:id/lines                         record counted units per batch (each stamps the time counted; again later overwrites): recordCountRequest -> { count: Count }  409 count_not_open, 409 count_line_frozen { lines } (a figure a submit named as different is final: only its reason is added)  [pharmacy.count.do]
//   POST /pharmacy/counts/:id/unrecorded-batches   (IK)     note a batch found that the store has no record of (never added to stock): noteUnrecordedBatchRequest -> 201 { count: Count }  409 count_not_open  [pharmacy.count.do]
//   POST /pharmacy/counts/:id/submit               (IK)     submit with the reason of every difference: submitCountRequest -> { count: Count, adjustment: AdjustmentSummary | null, approvalRequest: ApprovalSummary | null }
//                                                           (no difference: the count closes, adjustment null) 409 count_lines_missing { lines }, 409 count_not_open, 409 conflict (stale version)  [pharmacy.count.do]
//   POST /pharmacy/counts/:id/cancel                        cancel an OPEN count with a reason: cancelCountRequest -> { count }; 409 count_not_open  [pharmacy.count.do]
//   GET  /pharmacy/adjustments?source=&status=&storeCode=&cursor=  a page of adjustments (counts, expired write-offs, transit losses), newest first: AdjustmentsAnswer  [any of pharmacy.count.do, pharmacy.adjustment.approve]
//   GET  /pharmacy/adjustments/:id                          one adjustment with its lines and value: { adjustment: Adjustment }                     [any of pharmacy.count.do, pharmacy.adjustment.approve]
//   GET  /pharmacy/expired?storeCode=                       expired batches with stock (absent: every store): ExpiredAnswer                         [pharmacy.stock.read; or pharmacy.count.do for the store's unit, storeCode required (404 outside the grant)]
//                                                           409 count_open { countId } for a store the caller is counting right now (blind counts: see below)
//   POST /pharmacy/expired/write-off               (IK)     propose one adjustment (reason EXPIRED) for every expired batch with stock in the store: writeOffExpiredRequest
//                                                           -> 201 { adjustment: AdjustmentSummary, approvalRequest }; 409 no_adjustment_needed; 409 approval_pending_for_store { approvalRequestId }  [pharmacy.count.do, for the store's unit]
//   Approval of a pharmacy.stock_adjustment writes the ADJUSTMENT movements in ascending batch id; 409 stock_changed { lines } when a movement would take a balance below zero.
// Approval limits (E10)
//   GET  /pharmacy/approval-limits                          the purchase and stock adjustment limit of each role, with changes waiting: PurchaseLimitsAnswer  [pharmacy.approval_limit.read]
//   POST /pharmacy/approval-limit-changes          (IK)     propose a limit for a role and scope from a date: proposePurchaseLimitChangeRequest -> 201 { approvalRequest }
//                                                           (kind pharmacy.approval_limit_change; the medical superintendent decides; asks recent re-authentication)
//                                                           409 approval_limit_change_pending { approvalRequestId }, 409 approval_limit_unchanged, 404 unknown role  [pharmacy.approval_limit.change.propose]
// Non-formulary use (E2, ST4)
//   GET  /pharmacy/non-formulary/items?q=                   active DRUG items in the item master that are not in the formulary (up to 50): { items: [StoreItem] }  [pharmacy.non_formulary.request]
//   POST /pharmacy/non-formulary                   (IK)     request the use of one such item for the patient of a current encounter (the patient is the encounter's; the caller must be its doctor):
//                                                           requestNonFormularyRequest -> 201 { use: NonFormularyUse, approvalRequest }  (kind pharmacy.non_formulary_use; the medical superintendent decides with re-authentication)
//                                                           404 encounter not the caller's or not current, 409 non_formulary_pending { approvalRequestId }, 409 non_formulary_not_needed  [pharmacy.non_formulary.request]
//   GET  /pharmacy/non-formulary?status=&cursor=            requests and uses (the requester sees their own; approvers all): NonFormularyAnswer  [any of pharmacy.non_formulary.request, pharmacy.non_formulary.approve]
//   POST /pharmacy/non-formulary/:id/withdraw               withdraw your own PENDING request: withdrawNonFormularyRequest -> { use }               [pharmacy.non_formulary.request]
// Formulary review (E9)
//   GET  /pharmacy/formulary-review                         the last 90 days (fixed windows; 180 for no use): FormularyReviewAnswer                  [pharmacy.formulary_review.read]
//
// CONTRACT NOTES. A transfer is an issue to a store: the transfer id equals the issue id, and a transfer's batch rows are the issue's rows. A purchase
// order's lines carry the pack size and the rate of the contract on the order date. Counts of one store: at most one OPEN. A list's `nextCursor` is
// opaque; null at the end. Every list that can grow is paged by cursor; "at most N" lists say so. Money: rate x packs, never typed by the user.
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  ADJUSTMENT_SOURCES,
  ADJUSTMENT_STATUSES,
  COUNT_ITEM_KINDS,
  COUNT_REASONS,
  COUNT_STATUSES,
  INDENT_STATUSES,
  ISSUE_STATUSES,
  LINE_CLOSE_REASONS,
  LIMIT_CHANGE_REASON_MAX,
  LIMIT_CHANGE_REASON_MIN,
  MAX_BATCHES_PER_LINE,
  MAX_COUNT_UNITS,
  MAX_INDENT_UNITS,
  MAX_LIMIT_PAISE,
  MAX_LINES,
  MAX_ORDER_PACKS,
  MAX_RATE_PACK_PAISE,
  MAX_REORDER_UNITS,
  NON_FORMULARY_ENCOUNTERS,
  NON_FORMULARY_STATUSES,
  ORDER_STATUSES,
  PURCHASE_LIMIT_SCOPES,
  RATE_CONTRACT_STATUSES,
  STORE_KINDS,
} from "../stores-rules.js";
import { MAX_MRP_PAISE, MAX_PACK_SIZE } from "../pharmacy-rules.js";
import { batchNo, invoiceNo, storeCode } from "./pharmacy.js";
import { hold, listCursor, noteText, orNull, requiredText, rowVersion, searchText, uuid } from "./common.js";

export * from "../stores-rules.js";
export { storeCode };

// ---- The approval kinds of this slice, with their permission pairs (maker and checker are never on one role)
export const STORES_APPROVAL_KINDS = Object.freeze({
  RATE_CONTRACT: "pharmacy.rate_contract", // propose pharmacy.rate_contract.propose, decide pharmacy.rate_contract.approve
  PURCHASE_ORDER: "pharmacy.purchase_order", // propose pharmacy.purchase.create, decide pharmacy.purchase.approve (limit scope PURCHASE_ORDER)
  STOCK_ADJUSTMENT: "pharmacy.stock_adjustment", // propose pharmacy.count.do, decide pharmacy.adjustment.approve (limit scope STOCK_ADJUSTMENT)
  NON_FORMULARY_USE: "pharmacy.non_formulary_use", // propose pharmacy.non_formulary.request, decide pharmacy.non_formulary.approve (re-authentication)
  APPROVAL_LIMIT_CHANGE: "pharmacy.approval_limit_change", // propose pharmacy.approval_limit.change.propose, decide pharmacy.approval_limit.change.approve
});
export const STORES_KIND_PERMISSIONS = Object.freeze({
  [STORES_APPROVAL_KINDS.RATE_CONTRACT]: Object.freeze({ propose: "pharmacy.rate_contract.propose", approve: "pharmacy.rate_contract.approve" }),
  [STORES_APPROVAL_KINDS.PURCHASE_ORDER]: Object.freeze({ propose: "pharmacy.purchase.create", approve: "pharmacy.purchase.approve" }),
  [STORES_APPROVAL_KINDS.STOCK_ADJUSTMENT]: Object.freeze({ propose: "pharmacy.count.do", approve: "pharmacy.adjustment.approve" }),
  [STORES_APPROVAL_KINDS.NON_FORMULARY_USE]: Object.freeze({ propose: "pharmacy.non_formulary.request", approve: "pharmacy.non_formulary.approve" }),
  [STORES_APPROVAL_KINDS.APPROVAL_LIMIT_CHANGE]: Object.freeze({ propose: "pharmacy.approval_limit.change.propose", approve: "pharmacy.approval_limit.change.approve" }),
});
export const RATE_CONTRACT_OPS = Object.freeze(["CREATE", "END"]);

// ---- Field pieces
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const noRepeats = (list) => new Set(list).size === list.length;
const wholeUnits = (message, min, max) => z.int(hold(message)).min(min, hold(message)).max(max, hold(`Enter at most ${max}`));
const UNITS_MESSAGE = "Enter whole units";
const PACKS_MESSAGE = `Enter whole packs from 1 to ${MAX_ORDER_PACKS}`;
const packs = z.int(hold(PACKS_MESSAGE)).min(1, hold(PACKS_MESSAGE)).max(MAX_ORDER_PACKS, hold(PACKS_MESSAGE));
const packCount = (message) => z.int(hold(message)).min(0, hold(message)).max(MAX_ORDER_PACKS, hold(message));
const reasonText = (what) => requiredText(200, 3, what);
const lines = (item, what, max = MAX_LINES) => z.array(item, { error: what }).min(1, hold(what)).max(max, hold(`At most ${max} lines`));
const statusEnum = (list, message = "Choose a status") => z.enum(list, { error: message });
const idParams = (what) => z.object({ id: uuid(`Not a valid ${what} id`) }).strict();

// ---- Params and queries
export const orderIdParams = idParams("purchase order");
export const indentIdParams = idParams("indent");
export const issueIdParams = idParams("issue");
export const transferIdParams = idParams("transfer");
export const countIdParams = idParams("count");
export const adjustmentIdParams = idParams("adjustment");
export const rateContractIdParams = idParams("rate contract");
export const nonFormularyIdParams = idParams("request");

const itemKindWord = z.enum(COUNT_ITEM_KINDS, { error: "Choose Drug, Consumable or Implant" });
/** GET /pharmacy/store-items?q=&kind= and GET /pharmacy/non-formulary/items?q=. */
export const storeItemsQuery = z.object({ q: orNull(searchText).optional(), kind: itemKindWord.optional() }).strict();
export const nonFormularyItemsQuery = z.object({ q: orNull(searchText).optional() }).strict();
export const storeVendorsQuery = z.object({ q: orNull(searchText).optional() }).strict();
/** GET /pharmacy/reorder-levels?storeCode= and GET /pharmacy/below-reorder?storeCode=: the store is required. */
export const storeQuery = z.object({ storeCode }).strict();
/** GET /pharmacy/expired?storeCode=: absent lists every store. */
export const expiredQuery = z.object({ storeCode: storeCode.optional() }).strict();
export const rateContractsQuery = z
  .object({ itemId: uuid("Choose the item").optional(), vendorId: uuid("Choose the vendor").optional(), status: statusEnum(RATE_CONTRACT_STATUSES).optional() })
  .strict();
export const PURCHASE_ORDER_FILTERS = Object.freeze([...ORDER_STATUSES, "OVERDUE"]);
export const purchaseOrdersQuery = z.object({ status: statusEnum(PURCHASE_ORDER_FILTERS).optional(), vendorId: uuid("Choose the vendor").optional(), cursor: listCursor.optional() }).strict();
export const directReceiptsQuery = z
  .object({ from: date.optional(), to: date.optional() })
  .strict()
  .refine((q) => q.from === undefined || q.to === undefined || q.from <= q.to, { error: "The first date is after the last", path: ["from"] });
export const indentsQuery = z.object({ status: statusEnum(INDENT_STATUSES).optional(), unitId: uuid("Choose the unit").optional(), cursor: listCursor.optional() }).strict();
export const issuesQuery = z
  .object({ status: statusEnum(ISSUE_STATUSES).optional(), toUnitId: uuid("Choose the unit").optional(), short: z.literal("1", { error: "short is 1 or absent" }).optional(), cursor: listCursor.optional() })
  .strict();
export const transfersQuery = z.object({ status: z.enum(["IN_TRANSIT", "RECEIVED"], { error: "Choose in transit or received" }).optional(), storeCode: storeCode.optional() }).strict();
export const countsQuery = z.object({ storeCode: storeCode.optional(), status: statusEnum(COUNT_STATUSES).optional(), cursor: listCursor.optional() }).strict();
export const adjustmentsQuery = z
  .object({ source: statusEnum(ADJUSTMENT_SOURCES, "Choose where the adjustment came from").optional(), status: statusEnum(ADJUSTMENT_STATUSES).optional(), storeCode: storeCode.optional(), cursor: listCursor.optional() })
  .strict();
export const nonFormularyQuery = z.object({ status: statusEnum(NON_FORMULARY_STATUSES).optional(), cursor: listCursor.optional() }).strict();

// ---- Reorder levels (PUT /pharmacy/reorder-levels)
const LEVEL_MESSAGE = "Enter whole units from 0";
const level = z.int(hold(LEVEL_MESSAGE)).min(0, hold(LEVEL_MESSAGE)).max(MAX_REORDER_UNITS, hold(`Enter at most ${MAX_REORDER_UNITS}`));
export const setReorderLevelRequest = z
  .object({ storeCode, itemId: uuid("Choose the item"), reorderLevel: level, maxLevel: level })
  .strict()
  .refine((l) => l.maxLevel >= l.reorderLevel, { error: "The maximum level is below the reorder level", path: ["maxLevel"] });

// ---- Rate contracts
const RATE_MESSAGE = `Enter the rate of a pack in paise, from 1 up to ${MAX_RATE_PACK_PAISE}`;
const PACK_SIZE_MESSAGE = `Enter how many units a pack holds, from 1 to ${MAX_PACK_SIZE}`;
/** POST /pharmacy/rate-contracts. The rate is the landed cost per pack, tax included (ST5). */
export const proposeRateContractRequest = z
  .object({
    vendorId: uuid("Choose the vendor"),
    itemId: uuid("Choose the item"),
    packSize: z.int(hold(PACK_SIZE_MESSAGE)).min(1, hold(PACK_SIZE_MESSAGE)).max(MAX_PACK_SIZE, hold(PACK_SIZE_MESSAGE)),
    ratePackPaise: z.int(hold(RATE_MESSAGE)).min(1, hold(RATE_MESSAGE)).max(MAX_RATE_PACK_PAISE, hold(RATE_MESSAGE)),
    validFrom: date,
    validTo: orNull(date).default(null),
    note: noteText(300).default(null),
  })
  .strict()
  .refine((c) => c.validTo === null || c.validTo >= c.validFrom, { error: "The contract ends before it starts", path: ["validTo"] });
/** POST /pharmacy/rate-contracts/:id/end: the last valid day (the server refuses one before the contract started). */
export const endRateContractRequest = z.object({ validTo: date, note: noteText(300).default(null) }).strict();

// ---- Purchase orders
/** POST /pharmacy/purchase-orders: the pack size and the rate of each line come from the vendor's current contract; the request never carries a price. */
export const raisePurchaseOrderRequest = z
  .object({
    vendorId: uuid("Choose the vendor"),
    expectedDate: date,
    note: noteText(300).default(null),
    lines: lines(z.object({ itemId: uuid("Choose the item"), packs }).strict(), "Add at least one item"),
  })
  .strict()
  .refine((r) => noRepeats(r.lines.map((l) => l.itemId)), { error: "Each item can be on the order only once", path: ["lines"] });
/** POST /pharmacy/purchase-orders/:id/cancel and /short-close. */
export const orderActionRequest = z.object({ version: rowVersion, reason: reasonText("Say why (at least 3 characters)") }).strict();

// ---- Goods receipt against an order
const batchPacks = z
  .object({
    batchNo,
    expiryDate: date,
    mrpPackPaise: z.int(hold("Enter the MRP of a pack in paise")).min(1, hold("Enter the MRP of a pack in paise")).max(MAX_MRP_PAISE, hold(`Enter the MRP of a pack in paise, up to ${MAX_MRP_PAISE}`)),
    // Packs that arrived in good order. A batch with less than 90 days of shelf life is REJECTED by the server (recorded, not stocked).
    packs: packCount("Enter whole packs from 0"),
    // Recorded, never stocked (ST9).
    damagedPacks: packCount("Enter whole packs from 0").default(0),
    excessPacks: packCount("Enter whole packs from 0").default(0),
  })
  .strict()
  .refine((b) => b.packs + b.damagedPacks + b.excessPacks > 0, { error: "Enter at least one pack for this batch", path: ["packs"] });
/** POST /pharmacy/purchase-orders/:id/receipts: pack size and cost come from the order line, never typed. */
export const receiveAgainstOrderRequest = z
  .object({
    invoiceNo,
    invoiceDate: date,
    lines: lines(
      z
        .object({ lineId: uuid("Not a valid order line"), batches: z.array(batchPacks, { error: "Add the batches received" }).min(1, hold("Add the batches received")).max(MAX_BATCHES_PER_LINE, hold(`At most ${MAX_BATCHES_PER_LINE} batches a line`)) })
        .strict()
        .refine((l) => noRepeats(l.batches.map((b) => b.batchNo)), { error: "Each batch can be on a line only once", path: ["batches"] }),
      "Add at least one line",
    ),
  })
  .strict()
  .refine((r) => noRepeats(r.lines.map((l) => l.lineId)), { error: "Each order line can be on the receipt only once", path: ["lines"] });

// ---- Indents
const indentUnits = z.int(hold(UNITS_MESSAGE)).min(1, hold("Enter at least 1 unit")).max(MAX_INDENT_UNITS, hold(`Enter at most ${MAX_INDENT_UNITS} units`));
const indentLine = z.object({ itemId: uuid("Choose the item"), units: indentUnits }).strict();
const noRepeatItems = { error: "Each item can be on the indent only once", path: ["lines"] };
/** POST /pharmacy/indents/usual-use: the highlight before saving. Saves nothing. */
export const usualUseRequest = z
  .object({ unitId: uuid("Choose the unit"), lines: lines(indentLine, "Add at least one item") })
  .strict()
  .refine((r) => noRepeats(r.lines.map((l) => l.itemId)), noRepeatItems);
/** POST /pharmacy/indents: at most 50 lines. */
export const raiseIndentRequest = z
  .object({ unitId: uuid("Choose the unit"), note: noteText(300).default(null), lines: lines(indentLine, "Add at least one item") })
  .strict()
  .refine((r) => noRepeats(r.lines.map((l) => l.itemId)), noRepeatItems);
export const cancelIndentRequest = z.object({ version: rowVersion, reason: orNull(reasonText("Say why (at least 3 characters)")).default(null) }).strict();

// ---- Issue
const closeReason = z
  .object({ reason: z.enum(LINE_CLOSE_REASONS, { error: "Choose why the line is closed" }), note: noteText(200).default(null) })
  .strict()
  .refine((c) => c.reason !== "OTHER" || c.note !== null, { error: "Add a note when the reason is Other", path: ["note"] });
/** POST /pharmacy/indents/:id/issues: per line the units to issue (at most still requested and in stock: the server checks) and/or a closing reason (the rest of the line is not issued). */
export const issueRequest = z
  .object({
    version: rowVersion,
    lines: lines(
      z
        .object({ lineId: uuid("Not a valid indent line"), units: z.int(hold(UNITS_MESSAGE)).min(0, hold(UNITS_MESSAGE)).max(MAX_INDENT_UNITS, hold(`Enter at most ${MAX_INDENT_UNITS}`)).default(0), close: closeReason.nullable().default(null) })
        .strict()
        .refine((l) => l.units > 0 || l.close !== null, { error: "Give the units to issue, or close the line with a reason", path: ["units"] }),
      "Issue or close at least one line",
    ),
  })
  .strict()
  .refine((r) => noRepeats(r.lines.map((l) => l.lineId)), { error: "Each line can be on the issue only once", path: ["lines"] });

const SHORT_MESSAGE = "Say why less was received (at least 3 characters)";
const receivedUnits = z.int(hold(UNITS_MESSAGE)).min(0, hold(UNITS_MESSAGE)).max(MAX_INDENT_UNITS, hold(`Enter at most ${MAX_INDENT_UNITS}`));
/** POST /pharmacy/issues/:id/acknowledge: a consuming unit; per issue line the units received (at most issued: the server checks); less than issued needs a reason. */
export const acknowledgeIssueRequest = z
  .object({ version: rowVersion, lines: lines(z.object({ lineId: uuid("Not a valid indent line"), receivedUnits }).strict(), "Confirm every line"), reason: orNull(reasonText(SHORT_MESSAGE)).default(null) })
  .strict()
  .refine((r) => noRepeats(r.lines.map((l) => l.lineId)), { error: "Each line can be on the acknowledgement only once", path: ["lines"] });
/** POST /pharmacy/transfers/:id/receive: per batch row of the issue the units received (at most issued); a shortfall needs a reason (it becomes a transit loss). */
export const receiveTransferRequest = z
  .object({ version: rowVersion, rows: lines(z.object({ rowId: uuid("Not a valid transfer row"), receivedUnits }).strict(), "Confirm every batch", 500), reason: orNull(reasonText(SHORT_MESSAGE)).default(null) })
  .strict()
  .refine((r) => noRepeats(r.rows.map((l) => l.rowId)), { error: "Each batch can be on the receipt only once", path: ["rows"] });

// ---- Counts
/** POST /pharmacy/counts: all items (itemKind null) or one kind. */
export const startCountRequest = z.object({ storeCode, itemKind: itemKindWord.nullable().default(null) }).strict();
const COUNTED_MESSAGE = "Enter the counted units, from 0";
/** PUT /pharmacy/counts/:id/lines: blind entry of the counted units per batch line (never the system quantity). */
export const recordCountRequest = z
  .object({
    entries: lines(z.object({ lineId: uuid("Not a valid count line"), countedUnits: wholeUnits(COUNTED_MESSAGE, 0, MAX_COUNT_UNITS) }).strict(), "Enter at least one count", 200),
  })
  .strict()
  .refine((r) => noRepeats(r.entries.map((l) => l.lineId)), { error: "Each line can be entered only once at a time", path: ["entries"] });
/** POST /pharmacy/counts/:id/unrecorded-batches: a batch the store has no record of. It can never be added by an adjustment. */
export const noteUnrecordedBatchRequest = z
  .object({ itemId: uuid("Choose the item"), batchNo, expiryDate: date, units: wholeUnits("Enter the units found, from 1", 1, MAX_COUNT_UNITS), note: noteText(200).default(null) })
  .strict();
const differenceReason = z
  .object({ lineId: uuid("Not a valid count line"), reason: z.enum(COUNT_REASONS, { error: "Choose why the count differs" }), note: noteText(200).default(null) })
  .strict()
  .refine((r) => r.reason !== "OTHER" || r.note !== null, { error: "Add a note when the reason is Other", path: ["note"] });
/** POST /pharmacy/counts/:id/submit: a reason for each line whose difference is not 0 (the server finds which and answers 409 count_lines_missing for one without; a reason for a line with no difference is ignored). */
export const submitCountRequest = z
  .object({ version: rowVersion, reasons: z.array(differenceReason, { error: "Give the reasons" }).max(500, hold("At most 500 reasons")).default([]) })
  .strict()
  .refine((r) => noRepeats(r.reasons.map((x) => x.lineId)), { error: "Each line can have one reason", path: ["reasons"] });
export const cancelCountRequest = z.object({ version: rowVersion, reason: reasonText("Say why (at least 3 characters)") }).strict();
/** POST /pharmacy/expired/write-off. */
export const writeOffExpiredRequest = z.object({ storeCode }).strict();

// ---- Approval limits
const roleCode = z
  .string({ error: "Choose a role" })
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,39}$/, hold("Choose a role"));
const LIMIT_MESSAGE = "Enter the limit as whole paise from 1, or leave it empty for no limit";
/** POST /pharmacy/approval-limit-changes: `maxPaise` null = no limit; effective from `validFrom` (today or later: the server checks the date). */
export const proposePurchaseLimitChangeRequest = z
  .object({
    roleCode,
    scope: z.enum(PURCHASE_LIMIT_SCOPES, { error: "Choose purchase order or stock adjustment" }),
    maxPaise: z.int(hold(LIMIT_MESSAGE)).min(1, hold(LIMIT_MESSAGE)).max(MAX_LIMIT_PAISE, hold("Enter a smaller limit")).nullable(),
    validFrom: date,
    reason: requiredText(LIMIT_CHANGE_REASON_MAX, LIMIT_CHANGE_REASON_MIN, `Say why (at least ${LIMIT_CHANGE_REASON_MIN} characters)`),
  })
  .strict();

// ---- Non-formulary use
/** POST /pharmacy/non-formulary: the encounter is today's OPD visit or a current admission (an id, never a patient). */
export const requestNonFormularyRequest = z
  .object({
    itemId: uuid("Choose the medicine"),
    encounter: z.object({ kind: z.enum(NON_FORMULARY_ENCOUNTERS, { error: "Choose a visit or an admission" }), id: uuid("Not a valid visit or admission id") }).strict(),
    reason: requiredText(500, 10, "Say why this medicine is needed (at least 10 characters)"),
  })
  .strict();
export const withdrawNonFormularyRequest = z.object({ version: rowVersion }).strict();

// ---- Response schemas (not strict: the server may add fields; every named field is required unless nullable) for what the screens read.
const id = z.string();
const instant = z.string();
const day = z.string();
const person = z.object({ staffId: z.string(), fullName: z.string() });
const paiseNum = z.number().int().min(0);
const nullablePaise = paiseNum.nullable();
const units = z.number().int().min(0);
const signedUnits = z.number().int();
const page = (name, row) => z.object({ [name]: z.array(row), nextCursor: z.string().nullable() });
const ref = z.object({ id, code: z.string(), name: z.string() });
const itemRef = z.object({ id, code: z.string(), name: z.string() });
const itemRefEssential = itemRef.extend({ essential: z.boolean() });
const highlight = z.enum(["NO_USE", "ABOVE_USUAL"]).nullable();

export const store = z.object({ id, code: z.string(), name: z.string(), kind: z.enum(STORE_KINDS), unit: ref.nullable(), active: z.boolean() });
export const storesAnswer = z.object({ stores: z.array(store) });
export const indentUnit = z.object({ id, code: z.string(), name: z.string(), kind: z.string(), holdsStock: z.boolean(), storeKind: z.enum(STORE_KINDS).nullable() });
export const indentUnitsAnswer = z.object({ units: z.array(indentUnit) });
export const storeItem = z.object({ id, code: z.string(), name: z.string(), kind: itemKindWord, essential: z.boolean(), inFormulary: z.boolean(), unitWord: z.string() });
export const storeItemsAnswer = z.object({ items: z.array(storeItem) });
export const storeVendorsAnswer = z.object({ vendors: z.array(z.object({ id, name: z.string() })) });

export const reorderLevel = z.object({ itemId: id, itemCode: z.string(), itemName: z.string(), essential: z.boolean(), reorderLevel: units, maxLevel: units, setAt: instant, setBy: person.nullable() });
export const reorderLevelsAnswer = z.object({ storeCode: z.string(), levels: z.array(reorderLevel), youCan: z.object({ set: z.boolean() }) });
/** A row of Below reorder level. reorderLevel and maxLevel are null for a bounced-often item with no level. suggestedUnits = max - usable - onOrder - inTransit, never below 0 (MAIN: the screen turns it into packs of the vendor's contract, rounded up). */
export const belowReorderRow = z.object({
  itemId: id,
  itemCode: z.string(),
  itemName: z.string(),
  itemKind: itemKindWord,
  essential: z.boolean(),
  usableUnits: units,
  reorderLevel: units.nullable(),
  maxLevel: units.nullable(),
  onOrderUnits: units,
  inTransitUnits: units,
  bounces30: units,
  bouncedOften: z.boolean(),
  suggestedUnits: units,
});
export const belowReorderAnswer = z.object({ storeCode: z.string(), storeKind: z.enum(STORE_KINDS), rows: z.array(belowReorderRow), asOf: instant });

export const rateContract = z.object({
  id,
  vendor: z.object({ id, name: z.string() }),
  item: itemRefEssential,
  packSize: z.number().int().min(1),
  ratePackPaise: paiseNum,
  validFrom: day,
  validTo: day.nullable(),
  status: z.enum(RATE_CONTRACT_STATUSES),
});
export const pendingContractChange = z.object({ approvalRequestId: id, op: z.enum(RATE_CONTRACT_OPS), contractId: id.nullable(), vendorName: z.string(), itemName: z.string(), summary: z.string(), proposedBy: person, proposedAt: instant });
export const rateContractsAnswer = z.object({ contracts: z.array(rateContract), pending: z.array(pendingContractChange), youCan: z.object({ propose: z.boolean() }) });

export const orderLine = z.object({
  id,
  item: itemRefEssential,
  packs: z.number().int().min(1),
  packSize: z.number().int().min(1),
  ratePackPaise: paiseNum,
  lineTotalPaise: paiseNum,
  acceptedPacks: z.number().int().min(0),
  duePacks: z.number().int().min(0),
  nonFormulary: z.boolean(),
});
export const purchaseOrderSummary = z.object({
  id,
  number: z.string(),
  status: z.enum(ORDER_STATUSES),
  vendor: z.object({ id, name: z.string() }),
  orderDate: day,
  expectedDate: day,
  overdue: z.boolean(),
  lineCount: z.number().int().min(0),
  totalPaise: paiseNum,
  raisedBy: person,
  approvalRequestId: id.nullable(),
  blockedBy: z.literal("above_your_limit").nullable(),
});
export const purchaseOrder = purchaseOrderSummary.extend({
  version: z.number().int(),
  note: z.string().nullable(),
  lines: z.array(orderLine),
  decidedBy: person.nullable(),
  decidedAt: instant.nullable(),
  closedReason: z.string().nullable(),
  youCan: z.object({ cancel: z.boolean(), shortClose: z.boolean(), receive: z.boolean(), print: z.boolean() }),
});
export const purchaseOrdersAnswer = page("orders", purchaseOrderSummary);
export const receiptLine = z.object({
  lineId: id,
  item: itemRef,
  batchNo: z.string(),
  expiryDate: day,
  mrpPackPaise: paiseNum,
  costPackPaise: paiseNum,
  packSize: z.number().int().min(1),
  orderedPacks: z.number().int().min(0),
  receivedBeforePacks: z.number().int().min(0),
  acceptedPacks: z.number().int().min(0),
  damagedPacks: z.number().int().min(0),
  excessPacks: z.number().int().min(0),
  rejectedPacks: z.number().int().min(0),
  stillDuePacks: z.number().int().min(0),
});
export const receipt = z.object({ id, orderId: id.nullable(), orderNumber: z.string().nullable(), invoiceNo: z.string(), invoiceDate: day, receivedAt: instant, receivedBy: person.nullable(), lines: z.array(receiptLine) });
export const receiptsAnswer = z.object({ receipts: z.array(receipt) });
export const directReceipt = z.object({ id, storeCode: z.string(), vendorName: z.string(), invoiceNo: z.string(), invoiceDate: day, receivedAt: instant, lineCount: z.number().int().min(0), receivedBy: person.nullable() });
export const directReceiptsAnswer = z.object({ receipts: z.array(directReceipt) });

export const usualUseLine = z.object({ itemId: id, units90: units, usualMonthlyUse: z.number().min(0), highlight });
export const usualUseAnswer = z.object({ lines: z.array(usualUseLine) });
export const indentLineAnswer = z.object({
  id,
  item: itemRefEssential,
  requested: z.number().int().min(1),
  issued: units,
  closedReason: z.enum(LINE_CLOSE_REASONS).nullable(),
  units90: units,
  usualMonthlyUse: z.number().min(0),
  highlight,
});
export const indentSummary = z.object({ id, number: z.string(), status: z.enum(INDENT_STATUSES), unit: ref, raisedAt: instant, raisedBy: person, lineCount: z.number().int().min(0), highlightedCount: z.number().int().min(0) });
export const indent = indentSummary.extend({ version: z.number().int(), note: z.string().nullable(), lines: z.array(indentLineAnswer), youCan: z.object({ cancel: z.boolean(), issue: z.boolean() }) });
export const indentsAnswer = page("indents", indentSummary);
export const issuePlanLine = z.object({
  lineId: id,
  item: itemRef,
  requested: z.number().int().min(1),
  issued: units,
  remaining: units,
  usableStock: units,
  maxIssue: units,
  closedReason: z.enum(LINE_CLOSE_REASONS).nullable(),
  highlight,
  batches: z.array(z.object({ batchId: id, batchNo: z.string(), expiryDate: day, onHand: units, expired: z.boolean() })),
  suggestedPicks: z.array(z.object({ batchId: id, units: z.number().int().min(1) })),
});
export const issuePlanAnswer = z.object({ indent, toStore: z.boolean(), lines: z.array(issuePlanLine) });

export const issueRow = z.object({ id, lineId: id, item: itemRef, batchId: id, batchNo: z.string(), expiryDate: day, units: z.number().int().min(1), receivedUnits: units.nullable() });
export const issueSummary = z.object({
  id,
  number: z.string(),
  status: z.enum(ISSUE_STATUSES),
  indentId: id,
  indentNumber: z.string(),
  toUnit: ref,
  toStore: z.object({ id, code: z.string() }).nullable(),
  issuedAt: instant,
  issuedBy: person,
  totalUnits: units,
  short: z.boolean(),
  shortUnits: units,
});
export const issue = issueSummary.extend({ version: z.number().int(), rows: z.array(issueRow), shortReason: z.string().nullable(), receivedAt: instant.nullable(), receivedBy: person.nullable(), youCan: z.object({ acknowledge: z.boolean(), receive: z.boolean() }) });
export const issuesAnswer = page("issues", issueSummary);
export const transfersAnswer = z.object({ transfers: z.array(issue) });

export const countLine = z.object({
  id,
  item: itemRef.extend({ kind: itemKindWord }),
  batchId: id,
  batchNo: z.string(),
  expiryDate: day,
  countedUnits: units.nullable(),
  countedAt: instant.nullable(),
  // true once a submit named this line as different from the system quantity: its counted figure is final (only a reason is added).
  revealed: z.boolean().optional(),
  // Absent or null while the count is OPEN (blind). Set once SUBMITTED: the ledger total of the batch at countedAt.
  systemUnits: signedUnits.nullable().optional(),
  differenceUnits: signedUnits.nullable().optional(),
  reason: z.enum(COUNT_REASONS).nullable().optional(),
  note: z.string().nullable().optional(),
});
export const unrecordedBatch = z.object({ id, item: itemRef, batchNo: z.string(), expiryDate: day, units: z.number().int().min(1), note: z.string().nullable() });
export const countSummary = z.object({
  id,
  number: z.string(),
  status: z.enum(COUNT_STATUSES),
  store: ref,
  itemKind: itemKindWord.nullable(),
  startedAt: instant,
  startedBy: person,
  lineCount: z.number().int().min(0),
  countedCount: z.number().int().min(0),
  adjustmentId: id.nullable(),
});
export const count = countSummary
  .extend({ version: z.number().int(), lines: z.array(countLine), unrecorded: z.array(unrecordedBatch), youCan: z.object({ record: z.boolean(), submit: z.boolean(), cancel: z.boolean() }) })
  .superRefine((c, ctx) => {
    // Blind entry (ST13): an OPEN count never shows the system quantity or a difference.
    if (c.status !== "OPEN") return;
    c.lines.forEach((l, i) => {
      if (l.systemUnits !== undefined && l.systemUnits !== null) ctx.addIssue({ code: "custom", path: ["lines", i, "systemUnits"], message: "an open count never shows the system quantity" });
      if (l.differenceUnits !== undefined && l.differenceUnits !== null) ctx.addIssue({ code: "custom", path: ["lines", i, "differenceUnits"], message: "an open count never shows a difference" });
    });
  });
export const countsAnswer = page("counts", countSummary);

export const adjustmentLine = z.object({ id, item: itemRef, batchId: id, batchNo: z.string(), expiryDate: day, differenceUnits: z.number().int().refine((n) => n !== 0), reason: z.enum(COUNT_REASONS), note: z.string().nullable(), valuePaise: paiseNum });
export const adjustmentSummary = z.object({
  id,
  number: z.string(),
  source: z.enum(ADJUSTMENT_SOURCES),
  status: z.enum(ADJUSTMENT_STATUSES),
  store: ref,
  valuePaise: paiseNum,
  lineCount: z.number().int().min(0),
  proposedBy: person,
  proposedAt: instant,
  decidedBy: person.nullable(),
  decidedAt: instant.nullable(),
  approvalRequestId: id.nullable(),
  countId: id.nullable(),
  blockedBy: z.literal("above_your_limit").nullable(),
});
export const adjustment = adjustmentSummary.extend({ lines: z.array(adjustmentLine) });
export const adjustmentsAnswer = page("adjustments", adjustmentSummary);
export const expiredRow = z.object({ store: ref, item: itemRefEssential, batchId: id, batchNo: z.string(), expiryDate: day, onHand: z.number().int().min(1), valuePaise: paiseNum });
export const expiredAnswer = z.object({ rows: z.array(expiredRow), totalValuePaise: paiseNum, writeOffWaiting: z.array(z.object({ storeCode: z.string(), approvalRequestId: id })) });

export const purchaseLimitRow = z.object({ roleCode: z.string(), roleName: z.string(), scope: z.enum(PURCHASE_LIMIT_SCOPES), maxPaise: nullablePaise, since: day, validTo: day.nullable() });
export const pendingPurchaseLimitChange = z.object({
  approvalRequestId: id,
  roleCode: z.string(),
  roleName: z.string(),
  scope: z.enum(PURCHASE_LIMIT_SCOPES),
  currentExists: z.boolean(),
  currentMaxPaise: nullablePaise,
  proposedMaxPaise: nullablePaise,
  validFrom: day,
  reason: z.string(),
  proposedBy: person,
  proposedAt: instant,
});
export const purchaseLimitsAnswer = z.object({ limits: z.array(purchaseLimitRow), pendingChanges: z.array(pendingPurchaseLimitChange), youCan: z.object({ propose: z.boolean() }) });

export const nonFormularyUse = z.object({
  id,
  status: z.enum(NON_FORMULARY_STATUSES),
  version: z.number().int(),
  item: itemRef,
  reason: z.string(),
  encounter: z.object({ kind: z.enum(NON_FORMULARY_ENCOUNTERS), id }),
  patient: z.object({ uhid: z.string(), fullName: z.string() }),
  requestedBy: person,
  requestedAt: instant,
  decidedBy: person.nullable(),
  decidedAt: instant.nullable(),
  validThrough: day.nullable(),
  approvalRequestId: id.nullable(),
});
export const nonFormularyAnswer = page("uses", nonFormularyUse);

const itemBounce = z.object({ itemId: id, itemCode: z.string(), itemName: z.string(), count: z.number().int().min(1), lastAt: instant });
export const formularyReviewAnswer = z.object({
  from: day,
  to: day,
  notInFormulary: z.array(itemBounce),
  outOfStock: z.array(itemBounce.extend({ essential: z.boolean() })),
  nonFormularyUses: z.array(z.object({ itemId: id, itemCode: z.string(), itemName: z.string(), count: z.number().int().min(1), reasons: z.array(z.string()) })),
  noUse180: z.array(z.object({ itemId: id, itemCode: z.string(), itemName: z.string(), essential: z.boolean(), lastUsedOn: day.nullable() })),
});
