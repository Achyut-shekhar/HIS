// Exit of staff (Phase 2 slice 31, Hospital HR 8), pure. Nothing here reads the clock: callers pass `today` (a hospital date) or `now` (an instant).
// The access end instant, the state machine and the clearance items come only from here; the SQL that checks them mirrors them exactly and a test
// proves both agree (a last working day of 31 December, the first second after it).
import { addDays, isDateOnly, startOfHospitalDay } from "./dates.js";

// ---- Kinds, states
export const EXIT_KINDS = Object.freeze(["RESIGNATION", "RETIREMENT", "TERMINATION", "END_OF_CONTRACT", "DEATH", "OTHER"]);
export const EXIT_KIND_LABELS = Object.freeze({ RESIGNATION: "Resignation", RETIREMENT: "Retirement", TERMINATION: "Termination", END_OF_CONTRACT: "End of contract", DEATH: "Death", OTHER: "Other" });
export const EXIT_STATUSES = Object.freeze(["OPEN", "COMPLETED", "WITHDRAWN"]);
export const EXIT_STATUS_LABELS = Object.freeze({ OPEN: "Serving notice", COMPLETED: "Left", WITHDRAWN: "Withdrawn" });
/** OPEN becomes COMPLETED (only the 00:01 job, after the last working day) or WITHDRAWN (before access ends). COMPLETED and WITHDRAWN are final. */
export const EXIT_TRANSITIONS = Object.freeze({ OPEN: Object.freeze(["COMPLETED", "WITHDRAWN"]), COMPLETED: Object.freeze([]), WITHDRAWN: Object.freeze([]) });
export const exitTransitionAllowed = (from, to) => (EXIT_TRANSITIONS[from] ?? []).includes(to);

/** The staff statuses a person may be in when an exit is recorded (never EXITED; TE12: a person who left is not reopened). */
export const EXITABLE_STAFF_STATUSES = Object.freeze(["ACTIVE", "NOTICE", "SUSPENDED"]);
/** The staff status after an exit is recorded: ACTIVE becomes NOTICE, SUSPENDED stays SUSPENDED, NOTICE stays NOTICE. */
export const statusAfterRecording = (status) => (status === "ACTIVE" ? "NOTICE" : status);
/** The staff status after an exit is withdrawn: NOTICE returns to ACTIVE; SUSPENDED stays SUSPENDED. */
export const statusAfterWithdrawal = (status) => (status === "NOTICE" ? "ACTIVE" : status);

export const EXIT_NOTE_MAX = 500;
export const EXIT_REASON_MIN = 10;
export const EXIT_REASON_MAX = 300;
/** Kinds for which "End access now" is meant (a termination for cause or a death); the route allows it for any open exit, the screen suggests these. */
export const END_NOW_KINDS = Object.freeze(["TERMINATION", "DEATH"]);

// ---- Dates and the access end
/**
 * TE8: the instant a login's access ends: 00:00:00 Asia/Kolkata on the day AFTER the last working date, as an ISO UTC string. A login works at
 * 23:59:59 IST on the last working day and is refused from 00:00:00 IST the next day (the 00:00:01 check of the plan). 31 December rolls into 1 January.
 */
export function accessEndsAtFor(lastWorkingDate) {
  if (!isDateOnly(lastWorkingDate)) throw new TypeError("lastWorkingDate must be YYYY-MM-DD");
  return startOfHospitalDay(addDays(lastWorkingDate, 1)).toISOString();
}
/** Whether a login may still work at `now` (an instant): access ends exactly at accessEndsAtFor(lastWorkingDate), refused from that instant on. */
export function accessOpenAt(now, lastWorkingDate) {
  const t = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return t < new Date(accessEndsAtFor(lastWorkingDate)).getTime();
}
/** What is wrong with a last working date, or null: "BEFORE_NOTICE" (before the notice date) or "BEFORE_TODAY" (the last working day is today or later). */
export function lastWorkingDateProblem(lastWorkingDate, noticeGivenOn, today) {
  if (noticeGivenOn && lastWorkingDate < noticeGivenOn) return "BEFORE_NOTICE";
  if (lastWorkingDate < today) return "BEFORE_TODAY";
  return null;
}
/** The 00:01 job takes an OPEN exit once its last working date is before the run's hospital date. */
export const exitDueForJob = (lastWorkingDate, today) => lastWorkingDate < today;
/** End access now: the last working date becomes today if it was later. */
export const lastWorkingDateAfterEndNow = (lastWorkingDate, today) => (lastWorkingDate > today ? today : lastWorkingDate);

// ---- Clearance (TE9, TE10)
export const CLEARANCE_ITEMS = Object.freeze(["DEPARTMENT", "IT", "STORES", "ACCOUNTS", "HR"]);
export const CLEARANCE_ITEM_LABELS = Object.freeze({
  DEPARTMENT: "Handover of duties",
  IT: "Logins, devices and tokens",
  STORES: "Items issued (keys, instruments, uniforms)",
  ACCOUNTS: "Advances and dues",
  HR: "ID card, documents and exit interview",
});
export const CLEARANCE_FUNCTION_LABELS = Object.freeze({ DEPARTMENT: "Department", IT: "IT", STORES: "Stores", ACCOUNTS: "Accounts", HR: "HR" });
export const CLEARANCE_OUTCOMES = Object.freeze(["CLEAR", "DUES_NOTED"]);
export const CLEARANCE_OUTCOME_LABELS = Object.freeze({ CLEAR: "Clear", DUES_NOTED: "Dues noted" });
export const CLEARANCE_NOTE_MAX = 300;
export const CLEARANCE_NOTE_MIN_FOR_DUES = 5;
export const CLEARANCE_STATES = Object.freeze(["WAITING", "CLEARED"]);

const HR_ROLES = Object.freeze(["hr_manager", "hr_executive"]);
/**
 * The role codes of the people who clear an item (each must hold hr.exit.clear and one of these roles hospital-wide; never the leaver). DEPARTMENT: the
 * nursing superintendent for nursing staff (a role with required_profession NURSING), else the department's head, with no head HR. Pass
 * { nursing, hasHead } for the leaver.
 */
export function clearanceRoles(item, { nursing = false, hasHead = false } = {}) {
  switch (item) {
    case "DEPARTMENT":
      if (nursing) return ["nursing_superintendent"];
      return hasHead ? ["head_of_department"] : [...HR_ROLES];
    case "IT":
      return ["it_admin"];
    case "STORES":
      return ["store_keeper", "materials_manager"];
    case "ACCOUNTS":
      return ["billing_head"];
    case "HR":
      return [...HR_ROLES];
    default:
      throw new TypeError("unknown clearance item");
  }
}
/** Every role that can clear any item (the seed grants hr.exit.clear to these). */
export const CLEARANCE_ROLE_CODES = Object.freeze(["it_admin", "store_keeper", "materials_manager", "billing_head", "head_of_department", "nursing_superintendent", "hr_manager", "hr_executive"]);
/** A note is required when the outcome is DUES_NOTED. */
export const clearanceNoteRequired = (outcome) => outcome === "DUES_NOTED";
/** "Clearance complete" when every item is cleared (before or after the last working day; TE11: it never holds back the end of access). */
export const clearanceComplete = (items) => items.length > 0 && items.every((i) => i.state === "CLEARED");
export const clearanceProgress = (items) => ({ cleared: items.filter((i) => i.state === "CLEARED").length, total: items.length });

// ---- Warnings shown when an exit is recorded or the date changes (counts only, never names)
export const EXIT_WARNING_KINDS = Object.freeze(["ROSTERED_AFTER", "TRAINING_AFTER", "LEAVE_AFTER", "SWAP_AFTER"]);
export const EXIT_WARNING_LABELS = Object.freeze({
  ROSTERED_AFTER: "Shifts on rosters after the last working day: the roster keeper must change them",
  TRAINING_AFTER: "Training sessions booked after the last working day",
  LEAVE_AFTER: "Leave that reaches past the last working day",
  SWAP_AFTER: "Shift swaps waiting that reach past the last working day",
});
