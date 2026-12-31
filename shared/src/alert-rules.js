// The alert engine (Phase 2 slice 34, Quality and governance), pure. Nothing here reads the clock: callers pass `now` (an instant, a Date or an ISO string).
// The database's SQL (the escalation job's "is it due" test, the overdue flag, the setting in force, the median and 90th percentile of the report) mirrors
// these rules exactly and a test proves both agree (a deadline exactly at a job run; the 92-day range; a setting that takes effect exactly at a level's start).
//
// QG numbers refer to the hospital decisions of docs/decisions/0038-incidents-alerts.md (kept in the handover's open decisions, section 11S).
//
// DECISIONS WHERE THE SPEC WAS SILENT:
//  - A level's deadline is "due" when now is AT or AFTER it (a job run at exactly the deadline escalates). The same test is the Overdue badge.
//  - A level with no deadline (the top level of a lab or radiology alert) shows Overdue 15 minutes after it started (TOP_LEVEL_OVERDUE_MINUTES), by the same
//    "at or after" test. Its setting cannot be changed (there is no minutes value to change).
//  - Minutes to acknowledge run from the alert's RAISE to the acknowledgement (not from the start of the level it was acknowledged at), so the median says how
//    long a critical result waited in all.
//  - Median and 90th percentile are the linear-interpolation percentiles PostgreSQL's percentile_cont gives, rounded to 1 decimal.
//  - A setting is in force for a level that STARTS at or after its effective_from; where two versions share an effective_from, the later one wins (QG13).
//  - A report or search range is at most 92 days counting both ends (so to - from is at most 91 days).
//  - The kind's severity: a serious incident is HIGH, the critical value and critical finding are CRITICAL.
import { daysBetween } from "./dates.js";
import { CRITICAL_ESCALATION_MINUTES } from "./lab-rules.js";

const MINUTE = 60_000;
const instantMs = (v) => (v instanceof Date ? v.getTime() : new Date(v).getTime());
const iso = (ms) => new Date(ms).toISOString();

// ---- Words
export const ALERT_SEVERITIES = Object.freeze(["CRITICAL", "HIGH", "NORMAL"]);
export const ALERT_SEVERITY_LABELS = Object.freeze({ CRITICAL: "Critical", HIGH: "High", NORMAL: "Normal" });
export const ALERT_STATUSES = Object.freeze(["OPEN", "ACKNOWLEDGED", "SETTLED", "CANCELLED"]);
export const ALERT_STATUS_LABELS = Object.freeze({ OPEN: "Open", ACKNOWLEDGED: "Acknowledged", SETTLED: "Settled by its source", CANCELLED: "Cancelled" });
export const ALERT_CHANNELS = Object.freeze(["PORTAL"]);
export const ALERT_SETTLED_REASONS = Object.freeze(["SOURCE_CLOSED", "SOURCE_WITHDRAWN"]);
export const ALERT_SETTLED_REASON_LABELS = Object.freeze({ SOURCE_CLOSED: "The source was closed", SOURCE_WITHDRAWN: "The source was withdrawn" });
export const ALERT_EVENT_KINDS = Object.freeze(["RAISED", "ESCALATED", "LEVEL_SKIPPED", "ACKNOWLEDGED", "SETTLED", "CANCELLED"]);
export const ALERT_EVENT_LABELS = Object.freeze({
  RAISED: "Raised",
  ESCALATED: "Moved up a level",
  LEVEL_SKIPPED: "Level skipped: nobody to tell",
  ACKNOWLEDGED: "Acknowledged",
  SETTLED: "Settled",
  CANCELLED: "Cancelled",
});
/** How the recipients of a level are found when the level starts (QG10). */
export const ALERT_RECIPIENT_TYPES = Object.freeze(["NAMED", "DEPARTMENT_HEADS", "ROLE_HOLDERS"]);
export const ALERT_RECIPIENT_TYPE_LABELS = Object.freeze({
  NAMED: "The person named (the ordering doctor)",
  DEPARTMENT_HEADS: "Heads of the department",
  ROLE_HOLDERS: "Holders of the role",
});

export const ALERT_LIMITS = Object.freeze({ titleMax: 200, ackNoteMin: 3, ackNoteMax: 500, reasonMin: 3, reasonMax: 300 });
/** The tabs of My alerts. */
export const MY_ALERT_TABS = Object.freeze(["OPEN", "ACKNOWLEDGED_BY_ME", "LAST_7_DAYS"]);
export const MY_ALERT_TAB_LABELS = Object.freeze({ OPEN: "Open", ACKNOWLEDGED_BY_ME: "Acknowledged by me", LAST_7_DAYS: "Last 7 days" });
/** The shown-overdue wait of a level that has no deadline, in minutes. */
export const TOP_LEVEL_OVERDUE_MINUTES = 15;
/** The most days (counting both ends) the alert search and the acknowledgement-times report cover. */
export const ALERT_RANGE_DAYS = 92;
/** How often the bell polls the count, in milliseconds. */
export const BELL_POLL_MS = 30_000;

// ---- The kinds catalogue (E3, QG10, QG11)
/** A recipient role code, as the roles table holds it. */
export const ROLE_MEDICAL_SUPERINTENDENT = "medical_superintendent";
export const ROLE_QUALITY_TEAM = "quality_team";
export const ROLE_HEAD_OF_DEPARTMENT = "head_of_department";
export const ROLE_PRESIDENT = "president";

const level = (n, type, defaultMinutes, roles = []) => Object.freeze({ level: n, type, roles: Object.freeze(roles), defaultMinutes });

/**
 * kind -> { label, severity, sourceKind (the source table), open(sourceId) the frontend path the Open button goes to, levels }.
 * A level is { level (1-based), type: ALERT_RECIPIENT_TYPES, roles (for ROLE_HOLDERS), defaultMinutes (null: no deadline) }.
 *   ROLE_HOLDERS       holders of the roles through a live grant (hospital-wide, or covering the alert's unit when it has one), not exited
 *   NAMED              the alert's named staff member (the ordering doctor)
 *   DEPARTMENT_HEADS   holders of head_of_department whose staff record is in the alert's department
 * Recipients are resolved when the level starts; a level with none is skipped (LEVEL_SKIPPED).
 * The path of a critical value or finding is its list page (it has no page of its own): /lab/critical lists lab and radiology entries alike.
 */
export const ALERT_KINDS = Object.freeze({
  "quality.serious_incident": Object.freeze({
    label: "Serious incident",
    severity: "HIGH",
    sourceKind: "qa_incident",
    open: (sourceId) => `/quality/incidents/${sourceId}`,
    levels: Object.freeze([level(1, "ROLE_HOLDERS", 30, [ROLE_MEDICAL_SUPERINTENDENT, ROLE_QUALITY_TEAM])]),
  }),
  "lab.critical_value": Object.freeze({
    label: "Lab critical value",
    severity: "CRITICAL",
    sourceKind: "lab_critical_entry",
    open: () => "/lab/critical",
    levels: Object.freeze([
      level(1, "NAMED", CRITICAL_ESCALATION_MINUTES),
      level(2, "DEPARTMENT_HEADS", 15, [ROLE_HEAD_OF_DEPARTMENT]),
      level(3, "ROLE_HOLDERS", null, [ROLE_MEDICAL_SUPERINTENDENT]),
    ]),
  }),
  "radiology.critical_finding": Object.freeze({
    label: "Radiology critical finding",
    severity: "CRITICAL",
    sourceKind: "rad_critical_entry",
    open: () => "/lab/critical",
    levels: Object.freeze([
      level(1, "NAMED", CRITICAL_ESCALATION_MINUTES),
      level(2, "DEPARTMENT_HEADS", 15, [ROLE_HEAD_OF_DEPARTMENT]),
      level(3, "ROLE_HOLDERS", null, [ROLE_MEDICAL_SUPERINTENDENT]),
    ]),
  }),
  // Slice 35 (FC14): a complaint goes to the heads of its department with a day to acknowledge, then to the medical superintendent and the quality team (no deadline).
  // A department with no head goes straight to level 2 through the skipped level. Settled when the complaint is closed or withdrawn.
  "quality.complaint": Object.freeze({
    label: "Complaint",
    severity: "NORMAL",
    sourceKind: "qa_complaint",
    open: (sourceId) => `/quality/complaints/${sourceId}`,
    levels: Object.freeze([
      level(1, "DEPARTMENT_HEADS", 1440, [ROLE_HEAD_OF_DEPARTMENT]),
      level(2, "ROLE_HOLDERS", null, [ROLE_MEDICAL_SUPERINTENDENT, ROLE_QUALITY_TEAM]),
    ]),
  }),
  // Slice 36: "Yesterday's digest is ready" (no patient data), one level, no deadline, settled by nothing (it is acknowledged or left). The audience depends on the digest:
  // the president when it is LIVE, the medical superintendent when it is SHADOW. The engine's levels cannot say "depends on the digest", so the level lists both roles and the
  // digest job (mis.digest) raises the alert with only the right role as its recipient (it passes the role at raise time); the kind never reaches the president for a SHADOW digest.
  "mis.digest": Object.freeze({
    label: "Daily digest",
    severity: "NORMAL",
    sourceKind: "mis_digest",
    open: () => "/mis/digest",
    levels: Object.freeze([level(1, "ROLE_HOLDERS", null, [ROLE_PRESIDENT, ROLE_MEDICAL_SUPERINTENDENT])]),
  }),
  // Slice 37 (the monthly MIS): all three have one level and no deadline, so no setting slot. The jobs raise them with the recipients they pass at raise time
  // (the scorecard alert goes to the one doctor, the built alert to the medical superintendent, the released alert to the heads of department, the quality team and the president).
  "mis.scorecard_ready": Object.freeze({
    label: "Your monthly scorecard",
    severity: "NORMAL",
    sourceKind: "mis_scorecard",
    open: () => "/mis/my-scorecard",
    levels: Object.freeze([level(1, "NAMED", null)]),
  }),
  "mis.monthly_released": Object.freeze({
    label: "Monthly MIS released",
    severity: "NORMAL",
    sourceKind: "mis_monthly_pack",
    open: (sourceId) => `/mis/monthly/${sourceId}`,
    levels: Object.freeze([level(1, "ROLE_HOLDERS", null, [ROLE_HEAD_OF_DEPARTMENT, ROLE_QUALITY_TEAM, ROLE_PRESIDENT])]),
  }),
  "mis.monthly_built": Object.freeze({
    label: "Monthly MIS built",
    severity: "NORMAL",
    sourceKind: "mis_monthly_pack",
    open: (sourceId) => `/mis/monthly/${sourceId}`,
    levels: Object.freeze([level(1, "ROLE_HOLDERS", null, [ROLE_MEDICAL_SUPERINTENDENT])]),
  }),
});
export const ALERT_KIND_CODES = Object.freeze(Object.keys(ALERT_KINDS));
export const isAlertKind = (kind) => Object.hasOwn(ALERT_KINDS, kind);
export const ALERT_KIND_LABELS = Object.freeze(Object.fromEntries(ALERT_KIND_CODES.map((k) => [k, ALERT_KINDS[k].label])));
/** The most levels any kind has (the contract's bound on a level number). */
export const MAX_ALERT_LEVEL = Math.max(...ALERT_KIND_CODES.map((k) => ALERT_KINDS[k].levels.length));

/** The spec of a level of a kind, or undefined. */
export const levelSpec = (kind, n) => ALERT_KINDS[kind]?.levels.find((l) => l.level === n);
/** The number of the last level of a kind (0 for an unknown kind). */
export const lastLevel = (kind) => ALERT_KINDS[kind]?.levels.length ?? 0;
/** The level after `n`, or null at the top. */
export const nextLevel = (kind, n) => (levelSpec(kind, n + 1) ? n + 1 : null);
/** Whether a level has a deadline (and so a setting that can change). */
export const levelHasDeadline = (kind, n) => {
  const spec = levelSpec(kind, n);
  return spec !== undefined && spec.defaultMinutes !== null;
};
/** Every (kind, level) that has a deadline, in catalogue order: what the settings screen lists and what the settings table is seeded with. */
export const ALERT_SETTING_SLOTS = Object.freeze(
  ALERT_KIND_CODES.flatMap((kind) =>
    ALERT_KINDS[kind].levels.filter((l) => l.defaultMinutes !== null).map((l) => Object.freeze({ kind, level: l.level, defaultMinutes: l.defaultMinutes })),
  ),
);
/** The path the Open button goes to for an alert of `kind` from `sourceId`, or null for an unknown kind. */
export const alertOpenPath = (kind, sourceId) => (isAlertKind(kind) ? ALERT_KINDS[kind].open(sourceId) : null);
/** The critical-entry list page, and the permissions that open it (the doctor who is told of a critical value holds none of them). */
export const CRITICAL_LIST_PATH = "/lab/critical";
export const CRITICAL_LIST_PERMISSIONS = Object.freeze(["lab.critical.record", "lab.critical.oversee", "radiology.critical.record"]);
/**
 * The path of the Open button for a viewer. A critical value or finding opens the list page for someone who may use it; anyone else (the ordering doctor, the head of department) is sent to the
 * outpatient visit it was ordered in, where the result card has its own Acknowledge, and gets the list page when the entry is not an outpatient visit's (`visitId` null). The caller passes `visitId` only for a viewer who holds opd.visit.read hospital-wide, as the visit page refuses anyone else.
 */
export const alertOpenPathFor = (kind, sourceId, { visitId = null, canOpenCriticalList = false } = {}) => {
  const path = alertOpenPath(kind, sourceId);
  if (path === CRITICAL_LIST_PATH && !canOpenCriticalList && visitId) return `/opd/visits/${visitId}`;
  return path;
};

// ---- Acknowledgement times (QG11, QG13)
export const ACK_MINUTES_MIN = 5;
export const ACK_MINUTES_MAX = 1440;
export const ACK_MINUTES_STEP = 5;
/** A valid acknowledgement time: a whole number of minutes from 5 to 1440 and a multiple of 5. */
export const isValidAckMinutes = (m) => Number.isSafeInteger(m) && m >= ACK_MINUTES_MIN && m <= ACK_MINUTES_MAX && m % ACK_MINUTES_STEP === 0;

/** The default minutes of a (kind, level), or null when the level has no deadline or does not exist. */
export const defaultAckMinutes = (kind, n) => levelSpec(kind, n)?.defaultMinutes ?? null;

/**
 * The minutes in force for a level that starts at `levelStartedAt`: the version of that (kind, level) with the latest `effectiveFrom` not after the start
 * (ties: the later in the list wins, so pass versions oldest first); the catalogue's default when none applies. `versions`: [{ kind, level, minutes, effectiveFrom }].
 * Null when the level has no deadline.
 */
export function ackMinutesInForce(versions, kind, n, levelStartedAt) {
  if (!levelHasDeadline(kind, n)) return null;
  const start = instantMs(levelStartedAt);
  let best = null;
  for (const v of versions) {
    if (v.kind !== kind || v.level !== n) continue;
    const from = instantMs(v.effectiveFrom);
    if (from > start) continue;
    if (best === null || from >= best.from) best = { from, minutes: v.minutes };
  }
  return best === null ? defaultAckMinutes(kind, n) : best.minutes;
}

/** The deadline of a level that started at `levelStartedAt` with `minutes` to acknowledge (an ISO instant), or null when there is no deadline. */
export const levelDeadline = (levelStartedAt, minutes) => (minutes === null || minutes === undefined ? null : iso(instantMs(levelStartedAt) + minutes * MINUTE));

/** Whether a deadline has been reached: now is at or after it. A null deadline is never reached. */
export const isLevelDue = (levelDueAt, now) => levelDueAt !== null && levelDueAt !== undefined && instantMs(now) >= instantMs(levelDueAt);

/**
 * Whether an alert shows Overdue: it is OPEN and its level's deadline is reached, or (no deadline) it has been at its level for TOP_LEVEL_OVERDUE_MINUTES.
 * `alert`: { status, levelStartedAt, levelDueAt }.
 */
export function isAlertOverdue(alert, now) {
  if (alert.status !== "OPEN") return false;
  if (alert.levelDueAt !== null && alert.levelDueAt !== undefined) return isLevelDue(alert.levelDueAt, now);
  return instantMs(now) >= instantMs(alert.levelStartedAt) + TOP_LEVEL_OVERDUE_MINUTES * MINUTE;
}

/**
 * Whether the escalation job moves an alert up a level now: it is OPEN, its level has a deadline that is reached, and there is a level above.
 * `alert`: { kind, status, level, levelDueAt }. At the top level the alert stays open (and overdue).
 */
export function shouldEscalate(alert, now) {
  return alert.status === "OPEN" && isLevelDue(alert.levelDueAt, now) && nextLevel(alert.kind, alert.level) !== null;
}

/** An OPEN alert with no recipient at any level so far has nobody to tell (QG12); `recipientCount` counts the recipients of every level reached. */
export const hasNobodyToTell = (alert, recipientCount) => alert.status === "OPEN" && recipientCount === 0;

// ---- Statistics (the acknowledgement-times report)
/** Minutes from the raise to the acknowledgement (fractional, never negative). */
export const minutesToAcknowledge = (raisedAt, acknowledgedAt) => Math.max(0, (instantMs(acknowledgedAt) - instantMs(raisedAt)) / MINUTE);
const round1 = (x) => Math.round(x * 10) / 10;
/** The linear-interpolation percentile (p from 0 to 1) of numbers, as PostgreSQL's percentile_cont; null for none. Not rounded. */
export function percentileCont(values, p) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
/** { count, medianMinutes, p90Minutes } of minutes-to-acknowledge values, the two rounded to 1 decimal; null for none. */
export function ackStats(minutes) {
  if (minutes.length === 0) return { count: 0, medianMinutes: null, p90Minutes: null };
  return { count: minutes.length, medianMinutes: round1(percentileCont(minutes, 0.5)), p90Minutes: round1(percentileCont(minutes, 0.9)) };
}

// ---- Date ranges
export const RANGE_PROBLEMS = Object.freeze(["REVERSED", "TOO_LONG"]);
export const RANGE_PROBLEM_LABELS = Object.freeze({ REVERSED: "The first date is after the last date.", TOO_LONG: "Choose at most 92 days." });
/** Why a from-to range (hospital dates, both ends counted) is refused, or null; `maxDays` defaults to ALERT_RANGE_DAYS. */
export function rangeProblem(from, to, maxDays = ALERT_RANGE_DAYS) {
  const span = daysBetween(from, to);
  if (span < 0) return "REVERSED";
  if (span + 1 > maxDays) return "TOO_LONG";
  return null;
}
