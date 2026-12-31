// TanStack Query keys of the billing feature. Every key the feature uses is
// here, so a key is never typed twice. Keys hold fixed words, ids (random
// UUIDs) and the catalogue search text: service names and codes, never
// patient data (the fees due and receipts carry patients in their data,
// never in a key).
//
// Everything under ["billing"] lives in memory only and is emptied by
// queryClient.clear() when the session ends. (The CSV exports' keys come with
// the CSV import in slice 2b.)
const ALL = Object.freeze(["billing"]);

export const billingKeys = Object.freeze({
  all: ALL,
  /** GET /billing/price-lists: every list, CASH first. */
  priceLists: Object.freeze([...ALL, "price-lists"]),
  /** GET /billing/services?q=&category=: one search, page by page. */
  services: ({ q = null, category = null } = {}) => Object.freeze([...ALL, "services", Object.freeze({ q, category })]),
  /** GET /billing/services/:id: one service (ServiceSummary). */
  service: (id) => Object.freeze([...ALL, "service", id]),
  /** GET /billing/services/:id/tariffs: a service's prices in every list, and its pending changes. */
  serviceTariffs: (id) => Object.freeze([...ALL, "service-tariffs", id]),
  /** GET /billing/departments: active departments, for the catalogue form. */
  departments: Object.freeze([...ALL, "departments"]),
  /** GET /billing/cashier-sessions/current: my open cashier session, or null. */
  cashierSession: Object.freeze([...ALL, "cashier-session", "current"]),
  /** GET /opd/dues: today's fees due at the cashier. */
  dues: Object.freeze([...ALL, "dues"]),
  /** GET /opd/order-dues: cash visits with unpaid order items, any day. */
  orderDues: Object.freeze([...ALL, "order-dues"]),
  /** GET /billing/dues?endKind=&state=: the Dues page (patients whose stay ended with money due), page by page (slice 25). */
  ipDues: ({ state }) => Object.freeze([...ALL, "ip-dues", Object.freeze({ state })]),
  /** GET /pharmacy/medicine-dues: prepared dispenses not yet paid (slice 8). */
  medicineDues: Object.freeze([...ALL, "medicine-dues"]),
  /** GET /opd/visits/:id/bill: one visit's OPD bill. */
  bill: (visitId) => Object.freeze([...ALL, "bill", visitId]),
  /** GET /billing/receipts/:id: one receipt. */
  receipt: (id) => Object.freeze([...ALL, "receipt", id]),
  /** GET /billing/charge-exceptions: charges that could not be priced. */
  chargeExceptions: Object.freeze([...ALL, "charge-exceptions"]),
  /** GET /billing/charge-exceptions?includeResolved=: one list (open ones, or all). */
  chargeExceptionList: (includeResolved) => Object.freeze([...ALL, "charge-exceptions", Object.freeze({ includeResolved })]),
  /** GET /billing/day-closes: the closed days, newest first. */
  dayCloses: Object.freeze([...ALL, "day-closes"]),
  /** GET /billing/day-closes/preview/:date: the totals and sessions of one earlier business date. */
  dayClosePreview: (date) => Object.freeze([...ALL, "day-close-preview", date]),
  /** POST /billing/discounts/search { from, to }: a read sent as POST because rows carry patient names. */
  discounts: (from, to) => Object.freeze([...ALL, "discounts", Object.freeze({ from, to })]),
  /** POST /billing/refunds/search { from, to, status }. */
  refunds: (from, to, status) => Object.freeze([...ALL, "refunds", Object.freeze({ from, to, status })]),
  /** GET /billing/refunds/to-pay: approved refunds the cashier pays. */
  refundsToPay: Object.freeze([...ALL, "refunds-to-pay"]),
  /** GET /billing/refunds/:id: one refund (the voucher). */
  refund: (id) => Object.freeze([...ALL, "refund", id]),
  /** POST /billing/deposits/search { lowOnly }: the deposits list (the typed text is kept out of the key: it can name a patient; a search counter is in it). */
  deposits: ({ lowOnly, searchNo }) => Object.freeze([...ALL, "deposits", Object.freeze({ lowOnly, searchNo })]),
  /** GET /billing/admissions/:id/deposits: one admission's deposit status, balance and receipts. */
  admissionDeposits: (admissionId) => Object.freeze([...ALL, "admission-deposits", admissionId]),
  /** POST /billing/ip-accounts/search { status }: the inpatient bill accounts (typed text kept out of the key; a search counter is in it). */
  ipAccounts: ({ status, searchNo, interimToday = false }) => Object.freeze([...ALL, "ip-accounts", Object.freeze({ status, searchNo, interimToday })]),
  /** GET /billing/admissions/:id/bill: one admission's inpatient bill account, live from the ledger (slice 24). */
  ipAccount: (admissionId) => Object.freeze([...ALL, "ip-account", admissionId]),
  /** GET /billing/ip-bills/:id: one frozen bill snapshot. */
  ipBill: (billId) => Object.freeze([...ALL, "ip-bill", billId]),
});

export const billingMutationKeys = Object.freeze({
  checkTariffChange: Object.freeze([...ALL, "tariff-change", "check"]),
  proposeTariffChange: Object.freeze([...ALL, "tariff-change", "propose"]),
  checkCatalogueChange: Object.freeze([...ALL, "catalogue-change", "check"]),
  proposeCatalogueChange: Object.freeze([...ALL, "catalogue-change", "propose"]),
  openSession: Object.freeze([...ALL, "cashier-session", "open"]),
  takeDeposit: Object.freeze([...ALL, "deposit", "take"]),
  closeSession: Object.freeze([...ALL, "cashier-session", "close"]),
  collect: Object.freeze([...ALL, "payment", "collect"]),
  collectOrders: Object.freeze([...ALL, "payment", "collect-orders"]),
  collectMedicines: Object.freeze([...ALL, "payment", "collect-medicines"]),
  proposeDiscount: Object.freeze([...ALL, "discount", "propose"]),
  withdrawDiscount: Object.freeze([...ALL, "discount", "withdraw"]),
  proposeRefund: Object.freeze([...ALL, "refund", "propose"]),
  withdrawRefund: Object.freeze([...ALL, "refund", "withdraw"]),
  payRefund: Object.freeze([...ALL, "refund", "pay"]),
  closeDay: Object.freeze([...ALL, "day-close", "close"]),
  exportDay: Object.freeze([...ALL, "day-close", "export"]),
  priceException: Object.freeze([...ALL, "charge-exception", "price"]),
});
