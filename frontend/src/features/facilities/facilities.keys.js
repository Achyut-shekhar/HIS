// TanStack Query keys of the facilities feature (maintenance requests, assets, preventive maintenance, breakdowns). Fixed words, ids (random UUIDs), months and
// filters: never a description, a place, a note or anything typed (an answer may carry them in its data, never in a key). Everything under ["facilities"] lives
// in memory only and is emptied by queryClient.clear() when the session ends. Defined once for the three builders (requests, assets, upkeep) so none edits this
// file; after a change invalidate the list and the row together, and the counts. A breakdown changes its asset, the asset's requests and the counts too.
const ALL = Object.freeze(["facilities"]);

export const facilitiesKeys = Object.freeze({
  all: ALL,
  // ---- requests
  /** GET /facilities/lookups. */
  lookups: Object.freeze([...ALL, "lookups"]),
  /** POST /facilities/lookups/assets (the raise form's asset picker for one unit). */
  lookupAssets: (unitId) => Object.freeze([...ALL, "lookups", "assets", unitId]),
  /** POST /facilities/requests/search (filters and tab only). */
  requests: (filters = {}) => Object.freeze([...ALL, "requests", "list", filters]),
  /** POST /facilities/requests/mine/search. */
  myRequests: (filters = {}) => Object.freeze([...ALL, "requests", "mine", filters]),
  /** POST /facilities/requests/work/search. */
  myWork: (filters = {}) => Object.freeze([...ALL, "requests", "work", filters]),
  /** POST /facilities/requests/sign-off/search. */
  toSignOff: (filters = {}) => Object.freeze([...ALL, "requests", "sign-off", filters]),
  /** GET /facilities/requests/:id. */
  request: (id) => Object.freeze([...ALL, "requests", "one", id]),
  /** The photo of a request (an object URL is made from it; the key holds only the id). */
  requestPhoto: (id) => Object.freeze([...ALL, "requests", "one", id, "photo"]),
  /** GET /facilities/requests/counts: polled every 60 seconds. */
  counts: Object.freeze([...ALL, "requests", "counts"]),
  /** POST /facilities/escalations/search. */
  escalations: (filters = {}) => Object.freeze([...ALL, "escalations", filters]),
  /** GET /facilities/limits. */
  limits: Object.freeze([...ALL, "limits"]),
  // ---- assets
  /** POST /facilities/assets/search. */
  assets: (filters = {}) => Object.freeze([...ALL, "assets", "list", filters]),
  /** GET /facilities/assets/:id (the whole asset page: contracts, PM, calibration, breakdowns, requests). */
  asset: (id) => Object.freeze([...ALL, "assets", "one", id]),
  /** GET /facilities/assets/:id/machine-options. */
  machineOptions: (id) => Object.freeze([...ALL, "assets", "one", id, "machine-options"]),
  /** POST /facilities/lookups/staff and /vendors (a search over people: the text never goes in the key, the caller adds the text's length and a counter). */
  staffPicker: () => Object.freeze([...ALL, "lookups", "staff"]),
  vendorPicker: (q = "") => Object.freeze([...ALL, "lookups", "vendors", q]),
  // ---- upkeep and breakdowns
  /** POST /facilities/upkeep/due/search. */
  upkeepDue: (filters = {}) => Object.freeze([...ALL, "upkeep", "due", filters]),
  /** POST /facilities/contracts/ending/search. */
  contractsEnding: (filters = {}) => Object.freeze([...ALL, "upkeep", "contracts-ending", filters]),
  /** GET /facilities/upkeep/counts: polled every 60 seconds. */
  upkeepCounts: Object.freeze([...ALL, "upkeep", "counts"]),
  /** POST /facilities/breakdowns/search. */
  breakdowns: (filters = {}) => Object.freeze([...ALL, "breakdowns", "list", filters]),
  /** GET /facilities/breakdowns/:id. */
  breakdown: (id) => Object.freeze([...ALL, "breakdowns", "one", id]),
  /** GET /facilities/downtime/report?month=&kind=. */
  downtimeReport: (month = "", kind = "") => Object.freeze([...ALL, "downtime", month, kind]),
  // ---- slice 33: cleaning (filters hold ids, enums and dates only; a note, a reason or a name is never in a key)
  /** GET /facilities/cleaning/lookups. */
  cleaningLookups: Object.freeze([...ALL, "cleaning", "lookups"]),
  /** GET /facilities/cleaning/areas?unitId=&includeInactive=. */
  cleaningAreas: (filters = {}) => Object.freeze([...ALL, "cleaning", "areas", "list", filters]),
  /** GET /facilities/cleaning/areas/:id. */
  cleaningArea: (id) => Object.freeze([...ALL, "cleaning", "areas", "one", id]),
  /** POST /facilities/cleaning/rounds/search. */
  cleaningRounds: (filters = {}) => Object.freeze([...ALL, "cleaning", "rounds", "list", filters]),
  /** GET /facilities/cleaning/rounds/:id. */
  cleaningRound: (id) => Object.freeze([...ALL, "cleaning", "rounds", "one", id]),
  /** POST /facilities/cleaning/compliance/report. */
  cleaningReport: (filters = {}) => Object.freeze([...ALL, "cleaning", "report", filters]),
  /** GET /facilities/cleaning/counts: polled every 60 seconds. */
  cleaningCounts: Object.freeze([...ALL, "cleaning", "counts"]),
  // ---- slice 33: biomedical waste
  /** GET /facilities/waste/lookups. */
  wasteLookups: Object.freeze([...ALL, "waste", "lookups"]),
  /** POST /facilities/waste/entries/search. */
  wasteEntries: (filters = {}) => Object.freeze([...ALL, "waste", "entries", filters]),
  /** GET /facilities/waste/waiting. */
  wasteWaiting: Object.freeze([...ALL, "waste", "waiting"]),
  /** GET /facilities/waste/operators?includeInactive=. */
  wasteOperators: (includeInactive = false) => Object.freeze([...ALL, "waste", "operators", includeInactive]),
  /** POST /facilities/waste/handovers/search. */
  wasteHandovers: (filters = {}) => Object.freeze([...ALL, "waste", "handovers", "list", filters]),
  /** GET /facilities/waste/handovers/:id. */
  wasteHandover: (id) => Object.freeze([...ALL, "waste", "handovers", "one", id]),
  /** POST /facilities/waste/report/daily. */
  wasteDailyReport: (filters = {}) => Object.freeze([...ALL, "waste", "report", "daily", filters]),
  /** POST /facilities/waste/report/monthly. */
  wasteMonthlyReport: (year = 0, unitId = "") => Object.freeze([...ALL, "waste", "report", "monthly", year, unitId]),
  /** GET /facilities/waste/counts: polled every 60 seconds. */
  wasteCounts: Object.freeze([...ALL, "waste", "counts"]),
  // ---- slice 33: licences, statutory duties, the calendar and alerts
  /** GET /facilities/compliance/lookups. */
  complianceLookups: Object.freeze([...ALL, "compliance", "lookups"]),
  /** POST /facilities/compliance/lookups/assets (the text never goes in the key: the caller adds a counter). */
  complianceAssetPicker: () => Object.freeze([...ALL, "compliance", "lookups", "assets"]),
  /** POST /facilities/licences/search. */
  licences: (filters = {}) => Object.freeze([...ALL, "compliance", "licences", "list", filters]),
  /** GET /facilities/licences/:id. */
  licence: (id) => Object.freeze([...ALL, "compliance", "licences", "one", id]),
  /** GET /facilities/licences/expired. */
  expiredLicences: Object.freeze([...ALL, "compliance", "licences", "expired"]),
  /** POST /facilities/duties/search. */
  duties: (filters = {}) => Object.freeze([...ALL, "compliance", "duties", "list", filters]),
  /** GET /facilities/duties/:id. */
  duty: (id) => Object.freeze([...ALL, "compliance", "duties", "one", id]),
  /** POST /facilities/compliance/calendar. */
  calendar: (filters = {}) => Object.freeze([...ALL, "compliance", "calendar", filters]),
  /** POST /facilities/compliance/alerts/search. */
  alerts: (filters = {}) => Object.freeze([...ALL, "compliance", "alerts", filters]),
  /** GET /facilities/compliance/mine. */
  myCompliance: Object.freeze([...ALL, "compliance", "mine"]),
  /** GET /facilities/compliance/counts: polled every 60 seconds. */
  complianceCounts: Object.freeze([...ALL, "compliance", "counts"]),
});
