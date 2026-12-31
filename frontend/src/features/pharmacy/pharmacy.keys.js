// TanStack Query keys of the pharmacy feature. Fixed words, ids (random UUIDs),
// dates and the drug-name search of the stock list: never patient data (the
// answers carry patients in their data, never in a key).
//
// Everything under ["pharmacy"] lives in memory only and is emptied by
// queryClient.clear() when the session ends.
const ALL = Object.freeze(["pharmacy"]);

export const pharmacyKeys = Object.freeze({
  all: ALL,
  /** GET /pharmacy/vendors. */
  vendors: Object.freeze([...ALL, "vendors"]),
  /** GET /pharmacy/goods-receipts: the recent receipts. */
  receipts: Object.freeze([...ALL, "receipts"]),
  /** GET /pharmacy/stock?q=&storeCode=: stock by item and batch (storeCode "" = the OPD pharmacy). */
  stock: (q = "", storeCode = "") => Object.freeze([...ALL, "stock", q, storeCode]),
  /** GET /pharmacy/near-expiry: the prefix of every store (nearExpiryOf adds the store). */
  nearExpiry: Object.freeze([...ALL, "near-expiry"]),
  nearExpiryOf: (storeCode = "") => Object.freeze([...ALL, "near-expiry", storeCode]),
  /** GET /pharmacy/store-directory: the stores and their kinds (the stock pages store picker). */
  storeDirectory: Object.freeze([...ALL, "store-directory"]),
  /** GET /pharmacy/expired?storeCode= ("" = every store). */
  expired: (storeCode = "") => Object.freeze([...ALL, "expired", storeCode]),
  /** GET /pharmacy/prescriptions/:id/dispense-plan. */
  plan: (prescriptionId) => Object.freeze([...ALL, "plan", prescriptionId]),
  /** GET /pharmacy/dispenses?status=. */
  dispenses: (status) => Object.freeze([...ALL, "dispenses", status]),
  /** GET /pharmacy/dispenses/:id. */
  dispense: (id) => Object.freeze([...ALL, "dispense", id]),
  /** GET /pharmacy/bounces?date=. */
  bounces: (date) => Object.freeze([...ALL, "bounces", date]),
  /** GET /pharmacy/registers/h1 or /narcotic ?from=&to=. */
  register: (kind, from, to) => Object.freeze([...ALL, "register", kind, from, to]),
  /** POST /ot/implants/search with the filters typed (item, serial, dates), never patient data in a key. */
  implants: (filters) => Object.freeze([...ALL, "implants", filters]),
  /** Everything of the masters screens (formulary, dose rules, vendors). */
  masters: Object.freeze([...ALL, "masters"]),
  /** POST /pharmacy/masters/formulary/search for one tab, with the words typed (drug names, never patient data). */
  formulary: (kind, includeInactive, q) => Object.freeze([...ALL, "masters", "formulary", kind, includeInactive, q]),
  /** GET /pharmacy/masters/dose-rules. */
  doseRules: Object.freeze([...ALL, "masters", "dose-rules"]),
  /** GET /pharmacy/medication-orders?tab= (the Medicine orders tabs). */
  medicineOrders: (tab) => Object.freeze([...ALL, "medicine-orders", tab]),
  /** GET /pharmacy/ward-dispensing: admissions with verified orders. */
  wardDispensing: Object.freeze([...ALL, "ward-dispensing"]),
  /** GET /pharmacy/ward-dispensing/:admissionId. */
  wardDispensingOf: (admissionId) => Object.freeze([...ALL, "ward-dispensing", admissionId]),
  /** GET /pharmacy/medication-returns?status=. */
  medicationReturns: (status) => Object.freeze([...ALL, "medication-returns", status]),
  /** POST /pharmacy/masters/vendors/search. */
  vendorList: (includeInactive, q) => Object.freeze([...ALL, "masters", "vendors", includeInactive, q]),
});

export const pharmacyMutationKeys = Object.freeze({
  /** The drug search: a mutation, so the typed words never become a key. */
  itemSearch: Object.freeze([...ALL, "item-search"]),
  genericSearch: Object.freeze([...ALL, "generic-search"]),
  checkMasterChange: Object.freeze([...ALL, "master-check"]),
  proposeMasterChange: Object.freeze([...ALL, "master-propose"]),
  createReceipt: Object.freeze([...ALL, "receipt-create"]),
  createDispense: (prescriptionId) => Object.freeze([...ALL, "dispense-create", prescriptionId]),
  handOver: (id) => Object.freeze([...ALL, "hand-over", id]),
  verifyOrder: (id) => Object.freeze([...ALL, "medication-verify", id]),
  rejectOrder: (id) => Object.freeze([...ALL, "medication-reject", id]),
  wardDispense: (admissionId) => Object.freeze([...ALL, "ward-dispense", admissionId]),
  labelPrint: (admissionId) => Object.freeze([...ALL, "label-print", admissionId]),
  cancelLine: (lineId) => Object.freeze([...ALL, "ward-line-cancel", lineId]),
  checkReturn: (id) => Object.freeze([...ALL, "medication-return-check", id]),
  cancelDispense: (id) => Object.freeze([...ALL, "dispense-cancel", id]),
});
