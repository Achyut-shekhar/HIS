// TanStack Query keys of the workforce feature (rosters, attendance, leave and swaps). Fixed words, ids (random UUIDs), dates and filters: never a name, a
// leave reason or anything typed (an answer may carry them in its data, never in a key). Everything under ["workforce"] lives in memory only and is emptied
// by queryClient.clear() when the session ends. Defined once for the three builders (roster, attendance, leave) so none edits this file; invalidate a
// document's list and its row together, and ALL of a roster's keys after any roster change (a leave or swap approval changes rosters too: the approval
// kinds invalidate workforceKeys.all).
const ALL = Object.freeze(["workforce"]);

export const workforceKeys = Object.freeze({
  all: ALL,
  // ---- rosters and staffing norms
  /** GET /hr/roster-scopes. */
  scopes: Object.freeze([...ALL, "scopes"]),
  /** GET /hr/staffing-norms?unitId=|departmentId=&asOf=. */
  norms: (scope = {}, asOf = "") => Object.freeze([...ALL, "norms", scope, asOf]),
  /** GET /hr/rosters?unitId=&departmentId=&from=&to=&status=&cursor=. */
  rosters: (filters = {}) => Object.freeze([...ALL, "rosters", filters]),
  /** GET /hr/rosters/:id. */
  roster: (id) => Object.freeze([...ALL, "roster", id]),
  /** GET /hr/rosters/:id/candidates. */
  candidates: (id) => Object.freeze([...ALL, "roster", id, "candidates"]),
  // ---- attendance
  /** POST /hr/attendance/search (a search over people: the key holds the filters, ids and dates only). */
  attendance: (filters = {}) => Object.freeze([...ALL, "attendance", filters]),
  /** GET /hr/attendance/imports. */
  imports: Object.freeze([...ALL, "imports"]),
  /** GET /hr/units/:unitId/shift-staff. */
  shiftStaff: (unitId) => Object.freeze([...ALL, "shift-staff", unitId]),
  // ---- leave and swaps
  /** GET /hr/me/shifts?from=&to=. */
  myShifts: (range = {}) => Object.freeze([...ALL, "me", "shifts", range]),
  /** GET /hr/me/leave. */
  myLeave: Object.freeze([...ALL, "me", "leave"]),
  /** GET /hr/me/swaps. */
  mySwaps: Object.freeze([...ALL, "me", "swaps"]),
  /** POST /hr/leave/search. */
  leaveList: (filters = {}) => Object.freeze([...ALL, "leave", "list", filters]),
  /** GET /hr/leave/:id. */
  leave: (id) => Object.freeze([...ALL, "leave", id]),
  /** POST /hr/me/leave/cover-options and POST /hr/leave/cover-options (staffId = an id, or "me"). */
  coverOptions: (staffId = "me", from = "", to = "") => Object.freeze([...ALL, "cover-options", staffId, from, to]),
  /** POST /hr/swaps/options. */
  swapOptions: (entryId) => Object.freeze([...ALL, "swap-options", entryId]),
  // ---- training, renewals and exit (slice 31). Keys hold ids, dates and filters only (never a name, a note or a reason). Invalidate a list and its row together.
  /** GET /hr/training/courses. */
  courses: (includeInactive = false) => Object.freeze([...ALL, "training", "courses", includeInactive]),
  /** GET /hr/training/requirements. */
  requirements: Object.freeze([...ALL, "training", "requirements"]),
  /** GET /hr/training/sessions?from=&to=&courseId=&status=. */
  trainingSessions: (filters = {}) => Object.freeze([...ALL, "training", "sessions", filters]),
  /** GET /hr/training/sessions/:id. */
  trainingSession: (id) => Object.freeze([...ALL, "training", "session", id]),
  /** POST /hr/training/due/search (filters only). */
  trainingDue: (filters = {}) => Object.freeze([...ALL, "training", "due", filters]),
  /** POST /hr/training/people/search (a picker: the key holds the typed text's length never its value: pass { courseId, length }). */
  trainingPeople: (filters = {}) => Object.freeze([...ALL, "training", "people", filters]),
  /** GET /hr/staff/:id/training. */
  staffTraining: (staffId) => Object.freeze([...ALL, "training", "staff", staffId]),
  /** GET /hr/me/training. */
  myTraining: Object.freeze([...ALL, "me", "training"]),
  /** POST /hr/renewals/search. */
  renewals: (filters = {}) => Object.freeze([...ALL, "renewals", "list", filters]),
  /** POST /hr/renewals/alerts/search. */
  renewalAlerts: (filters = {}) => Object.freeze([...ALL, "renewals", "alerts", filters]),
  /** GET /hr/renewals/expired-count. */
  expiredCount: Object.freeze([...ALL, "renewals", "expired-count"]),
  /** POST /hr/exits/search. */
  exits: (filters = {}) => Object.freeze([...ALL, "exits", "list", filters]),
  /** GET /hr/exits/:id. */
  exit: (id) => Object.freeze([...ALL, "exits", "one", id]),
  /** GET /hr/staff/:id/exit. */
  staffExit: (staffId) => Object.freeze([...ALL, "exits", "staff", staffId]),
  /** POST /hr/clearance/search. */
  clearance: (filters = {}) => Object.freeze([...ALL, "exits", "clearance", filters]),
});
