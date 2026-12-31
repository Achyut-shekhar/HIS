// Rosters, staffing norms, leave and swaps (Phase 2 slice 30, Hospital HR 3 and 5), pure. Nothing here reads the clock: callers pass `today` (a
// hospital date, YYYY-MM-DD) or `now` (an instant). The shift bounds come from ONE function (rosterShiftBounds); the SQL of the backend that needs
// them mirrors it exactly and a test proves both agree (a NIGHT shift across midnight IST and the GENERAL shift). Dates are hospital dates; instants
// are ISO strings (UTC).
//
// A shift key is { date, shift }: `date` is the hospital date the shift STARTS on (a NIGHT shift belongs to the day it starts). The nursing shifts
// MORNING 08:00-14:00, EVENING 14:00-20:00, NIGHT 20:00-08:00 are shifts.js (unchanged); GENERAL 09:00-17:00 is new here (WF2).
import { addDays, daysBetween, isDateOnly, startOfHospitalDay } from "./dates.js";
import { SHIFT_LABELS as NURSING_SHIFT_LABELS, SHIFTS as NURSING_SHIFTS, shiftBounds } from "./shifts.js";

const MIN = 60_000;
const HOUR = 60 * MIN;

// ---- Shifts
export const ROSTER_SHIFTS = Object.freeze([...NURSING_SHIFTS, "GENERAL"]);
export const ROSTER_SHIFT_LABELS = Object.freeze({ ...NURSING_SHIFT_LABELS, GENERAL: "General (09:00 to 17:00)" });
/** WF2: the general shift of a department, hospital time, minutes after midnight. */
export const GENERAL_START_MINUTES = 9 * 60;
export const GENERAL_END_MINUTES = 17 * 60;
/** The shifts a unit roster may use (nursing) and a department roster may use (a doctor's roster: GENERAL and NIGHT, also the nursing day shifts). */
export const UNIT_ROSTER_SHIFTS = NURSING_SHIFTS;
export const DEPARTMENT_ROSTER_SHIFTS = ROSTER_SHIFTS;
/** The kinds of unit that keep a nursing roster (the database enum of unit kinds also has others, which have no roster). */
export const ROSTER_UNIT_KINDS = Object.freeze(["WARD", "ICU", "EMERGENCY", "OT", "OPD"]);
export const ROSTER_SCOPE_KINDS = Object.freeze(["UNIT", "DEPARTMENT"]);

const isShiftKey = (key) => !!key && isDateOnly(key.date) && ROSTER_SHIFTS.includes(key.shift);

/** Whether a shift may be rostered in a scope of this kind ("UNIT" or "DEPARTMENT"). */
export function shiftAllowedInScope(scopeKind, shift) {
  const allowed = scopeKind === "UNIT" ? UNIT_ROSTER_SHIFTS : scopeKind === "DEPARTMENT" ? DEPARTMENT_ROSTER_SHIFTS : [];
  return allowed.includes(shift);
}

/**
 * The bounds { date, shift, start, end } (ISO; start inclusive, end exclusive) of a shift key, GENERAL included. TypeError for a malformed key.
 * The three nursing shifts are shifts.js; a NIGHT shift ends at 08:00 the next hospital day.
 */
export function rosterShiftBounds(key) {
  if (!isShiftKey(key)) throw new TypeError("expected a shift key { date, shift }");
  if (key.shift !== "GENERAL") return shiftBounds(key);
  const sod = startOfHospitalDay(key.date).getTime();
  return { date: key.date, shift: "GENERAL", start: new Date(sod + GENERAL_START_MINUTES * MIN).toISOString(), end: new Date(sod + GENERAL_END_MINUTES * MIN).toISOString() };
}

/** The length of a shift in hours (MORNING 6, EVENING 6, NIGHT 12, GENERAL 8). */
export function shiftHours(shift) {
  const { start, end } = rosterShiftBounds({ date: "2026-01-05", shift });
  return (Date.parse(end) - Date.parse(start)) / HOUR;
}

// ---- Weeks (WF1)
/** Weeks ahead of this one a roster may be made for. */
export const ROSTER_WEEKS_AHEAD = 8;
const weekdayOf = (date) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
};
/** True when a hospital date is a Monday (a calendar fact, independent of the time zone). */
export const isMonday = (date) => isDateOnly(date) && weekdayOf(date) === 1;
/** The Monday on or before a hospital date: the Monday of 2026-12-27 (a Sunday) is 2026-12-21. */
export function mondayOf(date) {
  if (!isDateOnly(date)) throw new TypeError("expected a real YYYY-MM-DD date");
  const wd = weekdayOf(date);
  return addDays(date, -((wd + 6) % 7));
}
/** The seven dates of the week starting on a Monday, Monday first. */
export function weekDates(weekStart) {
  if (!isMonday(weekStart)) throw new TypeError("expected a Monday");
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}
/** The Mondays a roster may be made for on `today`: this week to ROSTER_WEEKS_AHEAD weeks ahead, { first, last }. */
export function allowedWeekRange(today) {
  const first = mondayOf(today);
  return { first, last: addDays(first, 7 * ROSTER_WEEKS_AHEAD) };
}
/** Whether `weekStart` is a Monday inside the allowed range on `today`. */
export function isAllowedWeekStart(weekStart, today) {
  if (!isMonday(weekStart)) return false;
  const { first, last } = allowedWeekRange(today);
  return weekStart >= first && weekStart <= last;
}
/** The Monday of the week before. */
export const previousWeekStart = (weekStart) => addDays(weekStart, -7);

// ---- Staffing norms (E2) and the required number
export const NORM_PATIENTS_PER_STAFF_MAX = 20;
export const NORM_MINIMUM_STAFF_MAX = 50;
/**
 * Required staff for a shift = the larger of the norm's minimum and ceil(active beds / patientsPerStaff). A unit or department without beds, or a
 * norm without a ratio, uses the minimum only. `norm` is { patientsPerStaff: 1..20 | null, minimumStaff: 0..50 }; no norm needs nobody (0).
 */
export function requiredStaff(norm, activeBeds) {
  if (!norm) return 0;
  const minimum = Number.isInteger(norm.minimumStaff) && norm.minimumStaff > 0 ? norm.minimumStaff : 0;
  const ratio = norm.patientsPerStaff;
  const beds = Number.isInteger(activeBeds) && activeBeds > 0 ? activeBeds : 0;
  const byRatio = Number.isInteger(ratio) && ratio > 0 && beds > 0 ? Math.ceil(beds / ratio) : 0;
  return Math.max(minimum, byRatio);
}
/**
 * The norm in force for a shift on a date: among the norms of that shift valid from a date on or before it, the one with the latest `validFrom`
 * (a later row in the list wins a tie, so pass them oldest first). null when none.
 */
export function normInForce(norms, shift, date) {
  let best = null;
  for (const n of norms ?? []) {
    if (n.shift === shift && n.validFrom <= date && (best === null || n.validFrom >= best.validFrom)) best = n;
  }
  return best;
}

// ---- Entries, coverage, shortfalls
export const ENTRY_STATUSES = Object.freeze(["ON_DUTY", "ON_LEAVE"]);
export const ENTRY_SOURCES = Object.freeze(["PLANNED", "COVER", "SWAP", "AMENDED"]);
export const ENTRY_SOURCE_LABELS = Object.freeze({ PLANNED: "Planned", COVER: "Cover for leave", SWAP: "Swap", AMENDED: "Amended" });

/**
 * Required against rostered for every date of the week and every shift that has a norm in force that date:
 * [{ date, shift, required, rostered }], in date then shift order. `entries` are { date, shift, status } (only ON_DUTY counts); `norms` are
 * { shift, validFrom, patientsPerStaff, minimumStaff }; `activeBeds` the unit's active beds (null for a department).
 */
export function rosterCoverage({ weekStart, entries, norms, activeBeds }) {
  const out = [];
  for (const date of weekDates(weekStart)) {
    for (const shift of ROSTER_SHIFTS) {
      const norm = normInForce(norms, shift, date);
      if (!norm) continue;
      const required = requiredStaff(norm, activeBeds);
      const rostered = (entries ?? []).filter((e) => e.date === date && e.shift === shift && e.status === "ON_DUTY").length;
      out.push({ date, shift, required, rostered });
    }
  }
  return out;
}
/** The coverage rows where fewer are rostered than required: [{ date, shift, required, rostered }]. */
export const rosterShortfalls = (input) => rosterCoverage(input).filter((c) => c.rostered < c.required);

/** The note of an acknowledged shortfall: at least 10 characters (E3). */
export const ACK_NOTE_MIN = 10;
export const ACK_NOTE_MAX = 200;
export const sameShortfall = (a, b) => a.date === b.date && a.shift === b.shift;
/**
 * The shortfalls not yet acknowledged by `acknowledgements` ([{ date, shift, note }], notes at least ACK_NOTE_MIN long once trimmed). Publishing
 * and amending are refused (roster_shortfall) while this is not empty.
 */
export function unacknowledgedShortfalls(shortfalls, acknowledgements) {
  return shortfalls.filter((s) => !(acknowledgements ?? []).some((a) => sameShortfall(a, s) && typeof a.note === "string" && a.note.trim().length >= ACK_NOTE_MIN));
}

// ---- Warnings (WF13): never refusals
export const REST_MIN_HOURS = 8;
export const WEEK_MAX_HOURS = 48;
export const WARNING_KINDS = Object.freeze(["REST_UNDER_8H", "OVER_48H", "REGISTRATION_NOT_CURRENT", "NOT_ROSTERABLE"]);
export const WARNING_LABELS = Object.freeze({
  REST_UNDER_8H: "Less than 8 hours between two shifts",
  OVER_48H: "More than 48 hours in the week",
  REGISTRATION_NOT_CURRENT: "Professional registration not current on the shift's date",
  NOT_ROSTERABLE: "This person can no longer be rostered (suspended, moved or left): the shift does not count toward the target",
});
/**
 * Warnings over a week's entries ([{ staffId, date, shift, status }], ON_DUTY only): REST_UNDER_8H for the later of two shifts of one person with
 * less than 8 hours between the end of the first and the start of the second (an overlap counts), and OVER_48H for a person with more than 48 hours
 * of ON_DUTY shifts in the week. Rest warnings carry the shift they are on; week warnings carry `hours`. Order: by person, then time.
 * (REGISTRATION_NOT_CURRENT needs the registers, so the server adds it.)
 */
export function rosterWarnings(entries) {
  const byStaff = new Map();
  for (const e of entries ?? []) {
    if (e.status !== "ON_DUTY") continue;
    const b = rosterShiftBounds({ date: e.date, shift: e.shift });
    (byStaff.get(e.staffId) ?? byStaff.set(e.staffId, []).get(e.staffId)).push({ ...e, s: Date.parse(b.start), t: Date.parse(b.end) });
  }
  const out = [];
  for (const [staffId, list] of [...byStaff.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    list.sort((a, b) => a.s - b.s || a.t - b.t);
    let hours = 0;
    for (let i = 0; i < list.length; i++) {
      hours += (list[i].t - list[i].s) / HOUR;
      if (i > 0 && (list[i].s - list[i - 1].t) / HOUR < REST_MIN_HOURS) {
        out.push({ kind: "REST_UNDER_8H", staffId, date: list[i].date, shift: list[i].shift, hours: Math.round(((list[i].s - list[i - 1].t) / HOUR) * 100) / 100 });
      }
    }
    if (hours > WEEK_MAX_HOURS) out.push({ kind: "OVER_48H", staffId, date: null, shift: null, hours });
  }
  return out;
}

// ---- Who can be rostered (E3): the reasons an entry is refused
export const NOT_ROSTERABLE_REASONS = Object.freeze(["NOT_A_NURSE", "WRONG_DEPARTMENT", "NOT_ACTIVE", "AFTER_LAST_WORKING_DAY", "ON_LEAVE", "SHIFT_NOT_ALLOWED", "OUTSIDE_WEEK"]);
export const NOT_ROSTERABLE_LABELS = Object.freeze({
  NOT_A_NURSE: "This person's designation is not a nursing role",
  WRONG_DEPARTMENT: "This person is not in the department",
  NOT_ACTIVE: "This person is not active (suspended or exited)",
  AFTER_LAST_WORKING_DAY: "This is after the person's last working date",
  ON_LEAVE: "This person is on approved leave for that shift",
  SHIFT_NOT_ALLOWED: "This shift is not used by this roster",
  OUTSIDE_WEEK: "This date is not in the roster's week",
});
/** Staff statuses that may be rostered, or be asked for leave or a swap. */
export const ROSTERABLE_STAFF_STATUSES = Object.freeze(["ACTIVE", "NOTICE"]);

// ---- Roster, leave and swap state machines
export const ROSTER_STATUSES = Object.freeze(["DRAFT", "PUBLISHED"]);
export const ROSTER_STATUS_LABELS = Object.freeze({ DRAFT: "Draft", PUBLISHED: "Published" });
export const ROSTER_TRANSITIONS = Object.freeze({ DRAFT: Object.freeze(["PUBLISHED"]), PUBLISHED: Object.freeze([]) });

export const LEAVE_STATUSES = Object.freeze(["WAITING", "APPROVED", "REJECTED", "WITHDRAWN", "CANCELLED"]);
export const LEAVE_STATUS_LABELS = Object.freeze({ WAITING: "Waiting for approval", APPROVED: "Approved", REJECTED: "Rejected", WITHDRAWN: "Withdrawn", CANCELLED: "Cancelled" });
export const LEAVE_TRANSITIONS = Object.freeze({
  WAITING: Object.freeze(["APPROVED", "REJECTED", "WITHDRAWN"]),
  APPROVED: Object.freeze(["CANCELLED"]),
  REJECTED: Object.freeze([]),
  WITHDRAWN: Object.freeze([]),
  CANCELLED: Object.freeze([]),
});

export const SWAP_STATUSES = Object.freeze(["PROPOSED", "AGREED", "DECLINED", "WITHDRAWN", "APPROVED", "REJECTED"]);
export const SWAP_STATUS_LABELS = Object.freeze({
  PROPOSED: "Waiting for the other person",
  AGREED: "Agreed, waiting for approval",
  DECLINED: "Declined",
  WITHDRAWN: "Withdrawn",
  APPROVED: "Approved",
  REJECTED: "Rejected",
});
export const SWAP_TRANSITIONS = Object.freeze({
  PROPOSED: Object.freeze(["AGREED", "DECLINED", "WITHDRAWN"]),
  AGREED: Object.freeze(["APPROVED", "REJECTED", "WITHDRAWN"]),
  DECLINED: Object.freeze([]),
  WITHDRAWN: Object.freeze([]),
  APPROVED: Object.freeze([]),
  REJECTED: Object.freeze([]),
});

const MACHINES = Object.freeze({ roster: ROSTER_TRANSITIONS, leave: LEAVE_TRANSITIONS, swap: SWAP_TRANSITIONS });
/** Whether a roster, leave or swap may move from one status to another: canTransition("leave", "WAITING", "APPROVED"). False for anything unknown. */
export function canTransition(machine, from, to) {
  const table = MACHINES[machine];
  return !!table && Object.hasOwn(table, from) && table[from].includes(to);
}
/** A status nothing moves on from. */
export const isTerminal = (machine, status) => !!MACHINES[machine] && Object.hasOwn(MACHINES[machine], status) && MACHINES[machine][status].length === 0;

// ---- Leave (E5)
export const LEAVE_TYPES = Object.freeze(["CASUAL", "SICK", "EARNED", "MATERNITY", "OTHER"]);
export const LEAVE_TYPE_LABELS = Object.freeze({ CASUAL: "Casual", SICK: "Sick", EARNED: "Earned", MATERNITY: "Maternity", OTHER: "Other" });
export const LEAVE_MAX_DAYS = 180;
export const LEAVE_REASON_MAX = 500;
/** WF10: sick leave may start up to 7 days back; other leave starts today or later. */
export const SICK_LEAVE_DAYS_BACK = 7;
/** The first date a leave of this type may start on `today`. */
export const leaveFirstDate = (type, today) => (type === "SICK" ? addDays(today, -SICK_LEAVE_DAYS_BACK) : today);
/** Days of a leave, from and to included. */
export const leaveDays = (from, to) => daysBetween(from, to) + 1;
/**
 * The first rule a leave's dates break, or null: "BAD_DATES" (not real dates), "TO_BEFORE_FROM", "TOO_LONG" (over 180 days),
 * "TOO_EARLY" (before leaveFirstDate).
 */
export function leaveDateProblem(type, from, to, today) {
  if (!isDateOnly(from) || !isDateOnly(to) || !isDateOnly(today)) return "BAD_DATES";
  if (to < from) return "TO_BEFORE_FROM";
  if (leaveDays(from, to) > LEAVE_MAX_DAYS) return "TOO_LONG";
  if (from < leaveFirstDate(type, today)) return "TOO_EARLY";
  return null;
}
/** Whether two leaves (from, to inclusive) overlap. */
export const leavesOverlap = (a, b) => a.from <= b.to && b.from <= a.to;
/** WF11: an approved leave is cancelled only before its first day. */
export const leaveCancellable = (leave, today) => leave.status === "APPROVED" && today < leave.from;
/** Who decides leave for a person (WF14): the nursing superintendent for a nursing designation, else the head of their department, else the HR manager. */
export const LEAVE_DECIDERS = Object.freeze(["NURSING_SUPERINTENDENT", "HEAD_OF_DEPARTMENT", "HR_MANAGER"]);
export function leaveDecider({ isNursing, hasDepartment }) {
  return isNursing ? "NURSING_SUPERINTENDENT" : hasDepartment ? "HEAD_OF_DEPARTMENT" : "HR_MANAGER";
}

// ---- Swaps (E6)
/** A swap is proposed for a shift starting more than 2 hours from now. */
export const SWAP_MIN_LEAD_HOURS = 2;
export function swapLeadOk(startsAt, now) {
  const s = startsAt instanceof Date ? startsAt.getTime() : Date.parse(startsAt);
  const n = now instanceof Date ? now.getTime() : Date.parse(now);
  return Number.isFinite(s) && Number.isFinite(n) && s - n > SWAP_MIN_LEAD_HOURS * HOUR;
}

/** Why a swap cannot be applied at approval (409 swap_unavailable { reason }). */
export const SWAP_REFUSALS = Object.freeze(["SHIFT_CHANGED", "ALREADY_STARTED", "ON_LEAVE", "NOT_ACTIVE", "NOT_ROSTERABLE", "DOUBLE_BOOKED"]);
export const SWAP_REFUSAL_LABELS = Object.freeze({
  SHIFT_CHANGED: "One of the shifts was changed or taken off the roster",
  ALREADY_STARTED: "One of the shifts has already started",
  ON_LEAVE: "One of the two people is on leave for the shift they would take",
  NOT_ACTIVE: "One of the two people is no longer active",
  NOT_ROSTERABLE: "One of the two people cannot be rostered on that shift",
  DOUBLE_BOOKED: "One of the two people already has an overlapping shift",
});

// ---- Limits shared with the request contracts
export const ROSTER_ENTRIES_PER_REQUEST = 200;
export const COVER_SHIFTS_MAX = 400;
