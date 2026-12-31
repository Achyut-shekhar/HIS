// TanStack Query keys of the Stores feature. Fixed words, ids (random UUIDs), store codes, dates and filters: never patient data (an answer may carry a
// patient in its data, never in a key). Everything under ["stores"] lives in memory only and is emptied by queryClient.clear() when the session ends.
// Each builder adds its keys below its own comment line; invalidate a document's list and its row together.
const ALL = Object.freeze(["stores"]);

export const storesKeys = Object.freeze({
  all: ALL,
  /** GET /pharmacy/store-directory. */
  stores: Object.freeze([...ALL, "stores"]),
  /** GET /pharmacy/indent-units. */
  indentUnits: Object.freeze([...ALL, "indent-units"]),
  /** GET /pharmacy/store-items?q=&kind=. */
  items: (q = "", kind = "") => Object.freeze([...ALL, "items", q, kind]),
  /** GET /pharmacy/store-vendors?q=. */
  vendors: (q = "") => Object.freeze([...ALL, "vendors", q]),
  // ---- masters (reorder levels, rate contracts, limits, formulary review, non-formulary)
  /** GET /pharmacy/reorder-levels?storeCode=. */
  reorderLevels: (storeCode) => Object.freeze([...ALL, "reorder-levels", storeCode]),
  /** GET /pharmacy/rate-contracts?itemId=&vendorId=&status=. */
  rateContracts: (filters = {}) => Object.freeze([...ALL, "rate-contracts", filters]),
  /** GET /pharmacy/approval-limits. */
  approvalLimits: Object.freeze([...ALL, "approval-limits"]),
  /** GET /pharmacy/formulary-review. */
  formularyReview: Object.freeze([...ALL, "formulary-review"]),
  /** GET /pharmacy/non-formulary?status=. */
  nonFormulary: (status = "") => Object.freeze([...ALL, "non-formulary", status]),
  /** GET /pharmacy/non-formulary/items?q=. */
  nonFormularyItems: (q = "") => Object.freeze([...ALL, "non-formulary-items", q]),
  // ---- purchase (purchase orders, receipts, Below reorder level)
  /** GET /pharmacy/below-reorder?storeCode=. */
  belowReorder: (storeCode) => Object.freeze([...ALL, "below-reorder", storeCode]),
  /** GET /pharmacy/purchase-orders?status=&vendorId=. */
  orders: (filters = {}) => Object.freeze([...ALL, "orders", filters]),
  /** GET /pharmacy/purchase-orders/:id. */
  order: (id) => Object.freeze([...ALL, "order", id]),
  /** GET /pharmacy/purchase-orders/:id/receipts. */
  orderReceipts: (id) => Object.freeze([...ALL, "order-receipts", id]),
  /** GET /pharmacy/direct-receipts?from=&to=. */
  directReceipts: (from = "", to = "") => Object.freeze([...ALL, "direct-receipts", from, to]),
  // ---- stock (indents, issue, transfers, counts, adjustments, expired)
  /** GET /pharmacy/indents?status=&unitId=. */
  indents: (filters = {}) => Object.freeze([...ALL, "indents", filters]),
  /** GET /pharmacy/indents/:id. */
  indent: (id) => Object.freeze([...ALL, "indent", id]),
  /** GET /pharmacy/indents/:id/issue-plan. */
  issuePlan: (id) => Object.freeze([...ALL, "issue-plan", id]),
  /** GET /pharmacy/issues?status=&toUnitId=&short=. */
  issues: (filters = {}) => Object.freeze([...ALL, "issues", filters]),
  /** GET /pharmacy/issues/:id. */
  issue: (id) => Object.freeze([...ALL, "issue", id]),
  /** GET /pharmacy/transfers?status=&storeCode=. */
  transfers: (filters = {}) => Object.freeze([...ALL, "transfers", filters]),
  /** GET /pharmacy/transfers/:id. */
  transfer: (id) => Object.freeze([...ALL, "transfer", id]),
  /** GET /pharmacy/counts?storeCode=&status=. */
  counts: (filters = {}) => Object.freeze([...ALL, "counts", filters]),
  /** GET /pharmacy/counts/:id. */
  count: (id) => Object.freeze([...ALL, "count", id]),
  /** GET /pharmacy/adjustments?source=&status=&storeCode=. */
  adjustments: (filters = {}) => Object.freeze([...ALL, "adjustments", filters]),
  /** GET /pharmacy/adjustments/:id. */
  adjustment: (id) => Object.freeze([...ALL, "adjustment", id]),
  /** GET /pharmacy/expired?storeCode=. */
  expired: (storeCode = "") => Object.freeze([...ALL, "expired", storeCode]),
});
