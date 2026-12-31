// The red-flag catalogue (Phase 2 slice 36, Quality and governance), pure. A red flag is a rule the medical superintendent can change: the signals are
// registered in code (the module that owns the data evaluates them; docs/decisions/0040-red-flags-digest.md) and this catalogue holds their codes, labels, ranges and defaults for both
// sides. The MS edits threshold, severity, owner and on/off as dated versions (table mis_red_flag_rule_version); version 1 of each signal is these defaults.
//
// RF numbers refer to the hospital decisions of docs/decisions/0040-red-flags-digest.md (kept in the handover's open decisions, section 11U). RF1: the twelve
// signals, their thresholds, severities and owners are defaults until the hospital decides. RF7: no patient identity in a signal's items.
//
// DECISIONS WHERE THE SPEC WAS SILENT:
//  - A threshold is a whole number in the signal's unit (DAYS or HOURS), inside [min, max] inclusive.
//  - Severities sort HIGH first, then MEDIUM, then LOW (SEVERITIES order); compareSeverity sorts that way.
//  - An owner is { kind: "ROLE", roleCode } or { kind: "STAFF", staffId }; nothing else (no both, no neither).
//  - A link's permission is the one that opens the screen the link goes to; the frontend shows the link only to a reader who holds it.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === "string" && UUID.test(v);

export const SEVERITIES = Object.freeze(["HIGH", "MEDIUM", "LOW"]);
export const SEVERITY_LABELS = Object.freeze({ HIGH: "High", MEDIUM: "Medium", LOW: "Low" });
export const THRESHOLD_UNITS = Object.freeze(["DAYS", "HOURS"]);
export const THRESHOLD_UNIT_LABELS = Object.freeze({ DAYS: "days", HOURS: "hours" });
export const OWNER_KINDS = Object.freeze(["ROLE", "STAFF"]);
export const OWNER_KIND_LABELS = Object.freeze({ ROLE: "A role", STAFF: "A person" });

/** What an item of a fired flag may carry (spec E1): at most 50 items, ref and label bounded; the full count is kept apart. */
export const RED_FLAG_ITEM_LIMITS = Object.freeze({ itemsMax: 50, refMax: 60, labelMax: 120, reasonMin: 5, reasonMax: 300, roleCodeMax: 60 });
/** How many holders of a role the digest names as the owner (spec E4). */
export const OWNER_HOLDERS_SHOWN = 3;

// ---- Where an item opens (linkKey -> staff screen and the permission it needs)
/**
 * linkKey -> { path (a pattern: ":id" is replaced by the item's linkId; a path without ":id" is a list page), permission, label, withId }.
 * Paths are those of frontend/src/features (the router); the frontend shows the link only if the reader holds the permission.
 */
const link = (path, permission, label) => Object.freeze({ path, permission, label, withId: path.includes(":id") });
export const RED_FLAG_LINKS = Object.freeze({
  review: link("/quality/reviews/:id", "quality.review.read", "Open the review"),
  reviews: link("/quality/reviews", "quality.review.read", "Open Reviews"),
  incident: link("/quality/incidents/:id", "quality.incident.read", "Open the incident"),
  complaint: link("/quality/complaints/:id", "quality.complaint.read", "Open the complaint"),
  licence: link("/facilities/licences/:id", "facilities.licence.read", "Open the licence"),
  duty: link("/facilities/duties/:id", "facilities.licence.read", "Open the duty"),
  waste_handover: link("/facilities/waste/handover", "facilities.waste.handover", "Open Waste handover"),
  expired_registrations: link("/workforce/expired-registrations", "hr.renewal.read", "Open Expired registrations"),
  day_close: link("/billing/day-close", "billing.day_close", "Open Day close"),
  not_billed: link("/billing/not-billed", "billing.not_billed.read", "Open Not billed"),
  visits_left_open: link("/opd/left-open", "opd.queue.read", "Open Visits left open"),
  alert: link("/alerts/:id", "alerts.read_all", "Open the alert"),
  background_jobs: link("/admin/jobs", "platform.jobs.read", "Open Background jobs"),
});
export const RED_FLAG_LINK_KEYS = Object.freeze(Object.keys(RED_FLAG_LINKS));
export const isLinkKey = (key) => Object.hasOwn(RED_FLAG_LINKS, key);
/**
 * The staff path an item opens, or null (unknown key, or a path with an id and no id given). A linkId that is not a uuid is never put in a path.
 */
export function redFlagLinkPath(linkKey, linkId = null) {
  const l = isLinkKey(linkKey) ? RED_FLAG_LINKS[linkKey] : null;
  if (!l) return null;
  if (!l.withId) return l.path;
  return typeof linkId === "string" && isUuid(linkId) ? l.path.replace(":id", linkId.toLowerCase()) : null;
}

// ---- The twelve signals (spec E2)
const sig = (label, module, thresholdUnit, defaultThreshold, min, max, defaultSeverity, defaultOwnerRole, linkKey, summary) =>
  Object.freeze({ label, module, thresholdUnit, defaultThreshold, min, max, defaultSeverity, defaultOwnerRole, linkKey, summary });

/** code -> { label, module, thresholdUnit, defaultThreshold, min, max, defaultSeverity, defaultOwnerRole, linkKey, summary (what counts) }. */
export const RED_FLAG_SIGNALS = Object.freeze({
  "quality.review_overdue": sig("Death and LAMA reviews past their limit", "quality", "DAYS", 7, 1, 30, "HIGH", "quality_team", "review", "Case reviews not closed, queued more than the threshold days before today"),
  "quality.incident_overdue": sig("Incident investigations and actions overdue", "quality", "DAYS", 0, 0, 30, "HIGH", "quality_team", "incident", "Open investigations and not-done actions whose due date plus the threshold is before today"),
  "quality.complaint_overdue": sig("Complaints not replied to in time", "quality", "DAYS", 0, 0, 30, "MEDIUM", "quality_team", "complaint", "Open complaints whose reply due date plus the threshold is before today"),
  "facilities.licence_expired": sig("Licences expired", "facilities", "DAYS", 0, 0, 30, "HIGH", "admin_head", "licence", "Licences expired for more than the threshold days"),
  "facilities.duty_overdue": sig("Statutory duties overdue", "facilities", "DAYS", 0, 0, 60, "MEDIUM", "admin_head", "duty", "Statutory duties overdue by more than the threshold days"),
  "facilities.waste_stored_long": sig("Biomedical waste stored too long", "facilities", "HOURS", 48, 24, 96, "HIGH", "waste_incharge", "waste_handover", "Bags not handed over, recorded more than the threshold hours ago (one item per unit)"),
  "hr.registration_expired": sig("Clinical staff with an expired registration", "hr", "DAYS", 0, 0, 30, "HIGH", "hr_manager", "expired_registrations", "Active clinical staff whose registration expired more than the threshold days ago"),
  "billing.day_close_pending": sig("Cash days not closed or not matched", "billing", "DAYS", 1, 0, 7, "MEDIUM", "billing_head", "day_close", "Cashier days not closed more than the threshold days after the day, and day closes with an unexplained difference"),
  "billing.not_billed": sig("Work done and not billed", "billing", "DAYS", 2, 0, 30, "MEDIUM", "billing_head", "not_billed", "Not-billed items older than the threshold days (one item per department)"),
  "opd.visits_left_open": sig("OPD visits left open", "opd", "DAYS", 1, 1, 7, "LOW", "opd_coordinator", "visits_left_open", "OPD visits still open, the visit date the threshold days or more before today (one item per department)"),
  "platform.alert_unacknowledged": sig("Alerts nobody acknowledged at the last level", "mis", "HOURS", 2, 1, 72, "HIGH", "medical_superintendent", "alert", "Open alerts at their last level for more than the threshold hours (the kind, never the title)"),
  "platform.job_missed": sig("Required daily jobs not done on time", "mis", "HOURS", 0, 0, 24, "HIGH", "it_admin", "background_jobs", "Daily jobs with no success by their deadline plus the threshold hours"),
});
export const RED_FLAG_CODES = Object.freeze(Object.keys(RED_FLAG_SIGNALS));
export const isRedFlagCode = (code) => typeof code === "string" && Object.hasOwn(RED_FLAG_SIGNALS, code);
export const redFlagLabel = (code) => RED_FLAG_SIGNALS[code]?.label ?? code;
/** The signal codes of one owning module ("quality", "facilities", "hr", "billing", "opd", "mis"), in catalogue order. */
export const redFlagCodesOf = (module) => RED_FLAG_CODES.filter((c) => RED_FLAG_SIGNALS[c].module === module);

// ---- Pure helpers
/** Whether `n` is a valid threshold for `code`: a whole number inside the signal's range, both ends included. False for an unknown code. */
export function thresholdInRange(code, n) {
  const s = isRedFlagCode(code) ? RED_FLAG_SIGNALS[code] : null;
  return s !== null && Number.isSafeInteger(n) && n >= s.min && n <= s.max;
}
/** The threshold in words, "7 days" or "1 hour". */
export function thresholdText(code, n) {
  const s = RED_FLAG_SIGNALS[code];
  if (!s) return String(n);
  const unit = THRESHOLD_UNIT_LABELS[s.thresholdUnit];
  return n === 1 ? `1 ${unit.slice(0, -1)}` : `${n} ${unit}`;
}
export const isSeverity = (s) => SEVERITIES.includes(s);
/** Sort order: negative when `a` is the more severe (HIGH before MEDIUM before LOW). An unknown severity sorts last. */
export function compareSeverity(a, b) {
  const rank = (s) => (SEVERITIES.indexOf(s) === -1 ? SEVERITIES.length : SEVERITIES.indexOf(s));
  return rank(a) - rank(b);
}
/** A role code as the roles table writes it. */
export const isRoleCode = (v) => typeof v === "string" && /^[a-z][a-z0-9_]{1,59}$/.test(v);
/**
 * Whether an owner is well shaped: { kind: "ROLE", roleCode } or { kind: "STAFF", staffId } and nothing else.
 * Returns null when it is, else "NOT_AN_OWNER" | "UNKNOWN_KIND" | "ROLE_CODE" | "STAFF_ID" | "EXTRA".
 */
export function ownerProblem(owner) {
  if (owner === null || typeof owner !== "object" || Array.isArray(owner)) return "NOT_AN_OWNER";
  const keys = Object.keys(owner);
  if (owner.kind === "ROLE") {
    if (!isRoleCode(owner.roleCode)) return "ROLE_CODE";
    return keys.every((k) => k === "kind" || k === "roleCode") ? null : "EXTRA";
  }
  if (owner.kind === "STAFF") {
    if (typeof owner.staffId !== "string" || !isUuid(owner.staffId)) return "STAFF_ID";
    return keys.every((k) => k === "kind" || k === "staffId") ? null : "EXTRA";
  }
  return "UNKNOWN_KIND";
}
export const isValidOwner = (owner) => ownerProblem(owner) === null;
/** The default owner of a signal's version 1: its role. */
export const defaultOwner = (code) => (isRedFlagCode(code) ? { kind: "ROLE", roleCode: RED_FLAG_SIGNALS[code].defaultOwnerRole } : null);
/** The rule version 1 of every signal from the defaults: [{ code, version: 1, threshold, severity, owner, enabled: true }], catalogue order. */
export const defaultRuleVersions = () =>
  RED_FLAG_CODES.map((code) => ({
    code,
    version: 1,
    threshold: RED_FLAG_SIGNALS[code].defaultThreshold,
    severity: RED_FLAG_SIGNALS[code].defaultSeverity,
    owner: defaultOwner(code),
    enabled: true,
  }));
/** Whether two rule values are the same (threshold, severity, owner, enabled): an unchanged new version is refused (redflag_rule_unchanged). */
export function sameRule(a, b) {
  const o = (x) => (x.kind === "ROLE" ? `R:${x.roleCode}` : `S:${String(x.staffId).toLowerCase()}`);
  return a.threshold === b.threshold && a.severity === b.severity && a.enabled === b.enabled && o(a.owner) === o(b.owner);
}
/** Why an item list is refused, or null: at most 50 items, each { ref (1..60), label (1..120) }. */
export function itemsProblem(items) {
  if (!Array.isArray(items)) return "NOT_A_LIST";
  if (items.length > RED_FLAG_ITEM_LIMITS.itemsMax) return "TOO_MANY";
  for (const it of items) {
    if (it === null || typeof it !== "object") return "BAD_ITEM";
    if (typeof it.ref !== "string" || it.ref.length < 1 || it.ref.length > RED_FLAG_ITEM_LIMITS.refMax) return "BAD_REF";
    if (typeof it.label !== "string" || it.label.length < 1 || it.label.length > RED_FLAG_ITEM_LIMITS.labelMax) return "BAD_LABEL";
  }
  return null;
}
