// Maintenance requests and biomedical equipment (Phase 2 slice 32, Facilities 1 and 2), pure. Nothing here reads the clock: callers pass `now` (an instant,
// a Date or an ISO string) or `today` (a hospital date, YYYY-MM-DD). The database's SQL (the state-machine trigger HIS41, the overdue test, the repeat-fault
// count, the PM and calibration due dates, the flags the lists filter on) mirrors these rules exactly and a test proves both agree (a PM due on 29 February,
// a limit crossed at exactly the minute, a repeat fault exactly 30 days back).
//
// DECISIONS WHERE THE SPEC WAS SILENT (listed in the handover with FA1 to FA20):
//  - A limit is "crossed" when MORE than the limit has passed: assigned at exactly 30:00.000 of a 30-minute limit is in time; one millisecond later it is late.
//  - Both clocks (Assign within, Done within) run from the instant the request was RAISED, even if the priority changes later; the limit used is the one in
//    force at the raise for the priority the request has NOW (limitInForce). Waiting for parts never stops a clock (FA4).
//  - Nobody works a request they raised: the raiser can never be the assignee (assigneeRefusal IS_RAISER). The most robust reading of E1; the cost is that a
//    technician who reports a fault in their own work area needs a colleague to fix it.
//  - Nobody signs off, or closes without sign-off, work they are the assignee of or marked done, in any round (request.workedByIds: the staff with a WORK_DONE event, as the database refuses).
//  - A repeat fault counts other, not cancelled requests on the same asset raised BEFORE this one and not earlier than 30 x 24 hours before it (a request
//    raised exactly 30 x 24 hours before counts).
//  - Calibration shares the PM date rules (done on not in the future and not more than 30 days back). A calibration that FAILED has no valid-until date;
//    it is due on its own date (the callers pass the FAIL's done on as latestValidUntil), so the asset is flagged until a later PASS (FC-M4, hospital decision to confirm with FA8).
import { addMonths, daysBetween, hospitalDate, isDateOnly, startOfHospitalDay } from "./dates.js";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const instantMs = (v) => (v instanceof Date ? v.getTime() : new Date(v).getTime());
const iso = (ms) => new Date(ms).toISOString();

// ---- Request states, priorities, categories
export const REQUEST_STATES = Object.freeze(["NEW", "ASSIGNED", "IN_PROGRESS", "DONE", "CLOSED", "CANCELLED"]);
export const REQUEST_STATE_LABELS = Object.freeze({
  NEW: "New",
  ASSIGNED: "Assigned",
  IN_PROGRESS: "In progress",
  DONE: "Waiting for sign-off",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
});
/** The states in which a request is still being worked (not DONE, CLOSED or CANCELLED). */
export const REQUEST_OPEN_STATES = Object.freeze(["NEW", "ASSIGNED", "IN_PROGRESS"]);

export const PRIORITIES = Object.freeze(["CRITICAL", "HIGH", "NORMAL", "LOW"]);
export const PRIORITY_LABELS = Object.freeze({ CRITICAL: "Critical", HIGH: "High", NORMAL: "Normal", LOW: "Low" });
export const DEFAULT_PRIORITY = "NORMAL";
/** FA2 starting values (minutes): the facilities manager changes them, with a reason and a history. */
export const DEFAULT_PRIORITY_LIMITS = Object.freeze({
  CRITICAL: Object.freeze({ assignWithinMinutes: 30, doneWithinMinutes: 4 * 60 }),
  HIGH: Object.freeze({ assignWithinMinutes: 2 * 60, doneWithinMinutes: 24 * 60 }),
  NORMAL: Object.freeze({ assignWithinMinutes: 8 * 60, doneWithinMinutes: 72 * 60 }),
  LOW: Object.freeze({ assignWithinMinutes: 24 * 60, doneWithinMinutes: 7 * 24 * 60 }),
});
export const LIMIT_MIN_MINUTES = 1;
export const LIMIT_MAX_MINUTES = 30 * 24 * 60;

/** FA1. */
export const REQUEST_CATEGORIES = Object.freeze(["ELECTRICAL", "PLUMBING", "CIVIL", "CARPENTRY", "AIR_CONDITIONING", "LIFT", "MEDICAL_GAS", "BIOMEDICAL", "OTHER"]);
export const REQUEST_CATEGORY_LABELS = Object.freeze({
  ELECTRICAL: "Electrical",
  PLUMBING: "Plumbing",
  CIVIL: "Civil",
  CARPENTRY: "Carpentry",
  AIR_CONDITIONING: "Air conditioning",
  LIFT: "Lift",
  MEDICAL_GAS: "Medical gas",
  BIOMEDICAL: "Biomedical equipment",
  OTHER: "Other",
});

// ---- Text limits
export const PLACE_MIN = 3;
export const PLACE_MAX = 120;
export const DESCRIPTION_MIN = 10;
export const DESCRIPTION_MAX = 1000;
export const ACTION_TAKEN_MIN = 10;
export const ACTION_TAKEN_MAX = 1000;
export const REASON_MIN = 10;
export const REASON_MAX = 500;
export const NOTE_MIN = 3;
export const NOTE_MAX = 500;

// ---- The request machine
export const REQUEST_ACTIONS = Object.freeze(["ASSIGN", "REASSIGN", "START", "WAITING_PARTS", "WORK_DONE", "SIGN_OFF_FIXED", "SIGN_OFF_NOT_FIXED", "CLOSE_WITHOUT_SIGN_OFF", "CANCEL", "ADD_PHOTO"]);
/** Where each action may start and where it ends (ADD_PHOTO and WAITING_PARTS change no state). */
export const REQUEST_ACTION_STATES = Object.freeze({
  ASSIGN: Object.freeze({ from: Object.freeze(["NEW"]), to: "ASSIGNED" }),
  REASSIGN: Object.freeze({ from: Object.freeze(["ASSIGNED", "IN_PROGRESS"]), to: "ASSIGNED" }),
  START: Object.freeze({ from: Object.freeze(["ASSIGNED"]), to: "IN_PROGRESS" }),
  WAITING_PARTS: Object.freeze({ from: Object.freeze(["IN_PROGRESS"]), to: "IN_PROGRESS" }),
  WORK_DONE: Object.freeze({ from: Object.freeze(["IN_PROGRESS"]), to: "DONE" }),
  SIGN_OFF_FIXED: Object.freeze({ from: Object.freeze(["DONE"]), to: "CLOSED" }),
  SIGN_OFF_NOT_FIXED: Object.freeze({ from: Object.freeze(["DONE"]), to: "ASSIGNED" }), // back to the same technician; the reopen count goes up
  CLOSE_WITHOUT_SIGN_OFF: Object.freeze({ from: Object.freeze(["DONE"]), to: "CLOSED" }),
  CANCEL: Object.freeze({ from: Object.freeze(["NEW", "ASSIGNED", "IN_PROGRESS"]), to: "CANCELLED" }),
  ADD_PHOTO: Object.freeze({ from: Object.freeze(["NEW"]), to: "NEW" }),
});
/** Every state change the database trigger (HIS41) accepts. */
export const REQUEST_TRANSITIONS = Object.freeze({
  NEW: Object.freeze(["ASSIGNED", "CANCELLED"]),
  ASSIGNED: Object.freeze(["ASSIGNED", "IN_PROGRESS", "CANCELLED"]),
  IN_PROGRESS: Object.freeze(["ASSIGNED", "DONE", "CANCELLED"]),
  DONE: Object.freeze(["CLOSED", "ASSIGNED"]),
  CLOSED: Object.freeze([]),
  CANCELLED: Object.freeze([]),
});
export const requestTransitionAllowed = (from, to) => (REQUEST_TRANSITIONS[from] ?? []).includes(to);

export const REQUEST_EVENT_KINDS = Object.freeze([
  "RAISED",
  "ASSIGNED",
  "REASSIGNED",
  "STARTED",
  "WAITING_FOR_PARTS",
  "PARTS_RECEIVED",
  "WORK_DONE",
  "SIGNED_OFF",
  "NOT_FIXED",
  "CLOSED_WITHOUT_SIGN_OFF",
  "CANCELLED",
  "PHOTO_ADDED",
  "ESCALATED",
  "BREAKDOWN_LOGGED",
]);
export const REQUEST_EVENT_LABELS = Object.freeze({
  RAISED: "Raised",
  ASSIGNED: "Assigned",
  REASSIGNED: "Assigned to someone else",
  STARTED: "Work started",
  WAITING_FOR_PARTS: "Waiting for parts",
  PARTS_RECEIVED: "Parts received",
  WORK_DONE: "Work done",
  SIGNED_OFF: "Signed off as fixed",
  NOT_FIXED: "Signed off as not fixed",
  CLOSED_WITHOUT_SIGN_OFF: "Closed without sign-off",
  CANCELLED: "Cancelled",
  PHOTO_ADDED: "Photo added",
  ESCALATED: "Escalated",
  BREAKDOWN_LOGGED: "Breakdown logged",
});

/** FA6: the facilities manager may close a DONE request without sign-off once it has waited MORE than this many hours. */
export const CLOSE_WITHOUT_SIGN_OFF_HOURS = 72;
/** The instant from which a manager may close a request that was marked done at `doneAt` (strictly after: at exactly 72 hours it is still too early). */
export const closeWithoutSignOffOpensAt = (doneAt) => iso(instantMs(doneAt) + CLOSE_WITHOUT_SIGN_OFF_HOURS * HOUR);

/**
 * Why an action is refused, or null when it is allowed. null | one of:
 *   WRONG_STATE (problem request_not_open), NOT_ASSIGNEE (not_your_request), DID_THE_WORK (sign_off_not_allowed: the person is the assignee or marked it done),
 *   NOT_ALLOWED (forbidden: not the raiser, manager or sign-off holder this action needs), TOO_EARLY (close_too_early).
 * actor: { staffId, mayManage, maySignOff } where mayManage is facilities.request.manage for the request's category and maySignOff is
 * facilities.request.sign_off for the request's unit (the caller works both out). request: { state, raisedById, assigneeId, doneById, doneAt }.
 * The state is checked first so a stale screen always hears "reload", whoever it is.
 */
export function actionRefusal(action, { actor, request, now }) {
  const spec = REQUEST_ACTION_STATES[action];
  if (!spec) throw new TypeError("unknown action");
  if (!spec.from.includes(request.state)) return "WRONG_STATE";
  const me = actor.staffId;
  const didTheWork = me !== null && me !== undefined && (me === request.assigneeId || me === request.doneById || (request.workedByIds ?? []).includes(me));
  switch (action) {
    case "ASSIGN":
    case "REASSIGN":
      return actor.mayManage ? null : "NOT_ALLOWED";
    case "START":
    case "WAITING_PARTS":
    case "WORK_DONE":
      return me !== null && me !== undefined && me === request.assigneeId ? null : "NOT_ASSIGNEE";
    case "SIGN_OFF_FIXED":
    case "SIGN_OFF_NOT_FIXED":
      if (didTheWork) return "DID_THE_WORK";
      return me === request.raisedById || actor.maySignOff ? null : "NOT_ALLOWED";
    case "CLOSE_WITHOUT_SIGN_OFF":
      if (!actor.mayManage) return "NOT_ALLOWED";
      if (didTheWork) return "DID_THE_WORK";
      return instantMs(now) > instantMs(closeWithoutSignOffOpensAt(request.doneAt)) ? null : "TOO_EARLY";
    case "CANCEL":
      return actor.mayManage || (request.state === "NEW" && me === request.raisedById) ? null : "NOT_ALLOWED";
    case "ADD_PHOTO":
      return me === request.raisedById ? null : "NOT_ALLOWED";
    default:
      return "NOT_ALLOWED";
  }
}

/** The actions this actor may take now (the youCan flags of a request are made from this). */
export function allowedActions(ctx) {
  return REQUEST_ACTIONS.filter((a) => actionRefusal(a, ctx) === null);
}

/** Who may be assigned: never the person who raised the request (nobody works what they raised). null or "IS_RAISER" (problem assignee_not_allowed). */
export function assigneeRefusal({ assigneeStaffId, raisedById }) {
  return assigneeStaffId === raisedById ? "IS_RAISER" : null;
}
export const ASSIGNEE_REFUSALS = Object.freeze(["IS_RAISER", "NOT_A_TECHNICIAN", "NOT_A_BIOMEDICAL_ENGINEER", "NOT_ACTIVE"]);
export const ASSIGNEE_REFUSAL_LABELS = Object.freeze({
  IS_RAISER: "The person who raised a request cannot be the one who works it.",
  NOT_A_TECHNICIAN: "This person is not a maintenance technician.",
  NOT_A_BIOMEDICAL_ENGINEER: "Biomedical requests go to a biomedical engineer.",
  NOT_ACTIVE: "This person is not on active duty.",
});

// ---- Limits, overdue and escalation
/** The limit row in force at `at`: the latest of the priority's history rows with effectiveFrom <= at (the oldest when `at` is before them all). */
export function limitInForce(history, priority, at) {
  const rows = history.filter((r) => r.priority === priority).sort((a, b) => instantMs(a.effectiveFrom) - instantMs(b.effectiveFrom));
  if (rows.length === 0) return null;
  const t = instantMs(at);
  let found = rows[0];
  for (const r of rows) if (instantMs(r.effectiveFrom) <= t) found = r;
  return { assignWithinMinutes: found.assignWithinMinutes, doneWithinMinutes: found.doneWithinMinutes };
}

/** The instant a limit of `minutes` that started at `startedAt` runs out. */
export const deadlineFor = (startedAt, minutes) => iso(instantMs(startedAt) + minutes * MINUTE);

/** True while the limit holds: `at` is not more than `minutes` after `startedAt` (at exactly the minute it still holds). */
export function withinLimit(startedAt, at, minutes) {
  return instantMs(at) - instantMs(startedAt) <= minutes * MINUTE;
}

export const OVERDUE_KINDS = Object.freeze(["NOT_ASSIGNED", "NOT_DONE"]);
export const OVERDUE_KIND_LABELS = Object.freeze({ NOT_ASSIGNED: "Not assigned in time", NOT_DONE: "Not done in time" });

/**
 * The overdue kinds of a request now (also the kinds the escalation job would write, less those already written):
 * NOT_ASSIGNED = still NEW past Assign within; NOT_DONE = not DONE, CLOSED or CANCELLED past Done within. Both limits are those in force at the raise.
 * request: { state, raisedAt, assignWithinMinutes, doneWithinMinutes }.
 */
export function overdueKinds({ state, raisedAt, assignWithinMinutes, doneWithinMinutes }, now) {
  const kinds = [];
  if (state === "NEW" && !withinLimit(raisedAt, now, assignWithinMinutes)) kinds.push("NOT_ASSIGNED");
  if (REQUEST_OPEN_STATES.includes(state) && !withinLimit(raisedAt, now, doneWithinMinutes)) kinds.push("NOT_DONE");
  return kinds;
}
export const isOverdue = (request, now) => overdueKinds(request, now).length > 0;

/** The escalations the job writes now: the overdue kinds with none written yet (at most one per request and kind). */
export function escalationsToWrite(request, now, alreadyWritten = []) {
  return overdueKinds(request, now).filter((k) => !alreadyWritten.includes(k));
}
/** FA11: who sees an escalation: the facilities manager sees all; the medical superintendent's Critical maintenance list shows the CRITICAL ones. */
export const escalationIsCritical = (priority) => priority === "CRITICAL";
/** The escalation job: every 15 minutes (cron), a stale run after 60 minutes. */
export const ESCALATION_JOB = Object.freeze({ name: "facilities.escalations", cron: "*/15 * * * *", staleAfterMinutes: 60 });

// ---- Repeat faults (FA3)
export const REPEAT_FAULT_OTHER_REQUESTS = 2;
export const REPEAT_FAULT_DAYS = 30;
/** The earliest raise instant that counts toward a repeat fault of a request raised at `raisedAt` (inclusive; 30 x 24 hours back, not calendar days). */
export const repeatFaultWindowStart = (raisedAt) => iso(instantMs(raisedAt) - REPEAT_FAULT_DAYS * DAY);
/** How many of `otherRaisedAts` (other requests on the same asset, cancelled ones already left out) fall in the window before `raisedAt`. */
export function repeatFaultCount(raisedAt, otherRaisedAts) {
  const end = instantMs(raisedAt);
  const start = instantMs(repeatFaultWindowStart(raisedAt));
  return otherRaisedAts.filter((t) => instantMs(t) < end && instantMs(t) >= start).length;
}
export const isRepeatFault = (raisedAt, otherRaisedAts) => repeatFaultCount(raisedAt, otherRaisedAts) >= REPEAT_FAULT_OTHER_REQUESTS;

// ---- Assets
export const ASSET_KINDS = Object.freeze(["BIOMEDICAL", "FACILITY"]);
export const ASSET_KIND_LABELS = Object.freeze({ BIOMEDICAL: "Biomedical equipment", FACILITY: "Facility" });
export const ASSET_CODE_PREFIX = Object.freeze({ BIOMEDICAL: "BME", FACILITY: "FAC" });
/** FA1: the asset categories of each kind (stored as the code; "OTHER" exists in both kinds). */
export const ASSET_CATEGORIES = Object.freeze({
  BIOMEDICAL: Object.freeze(["VENTILATOR", "PATIENT_MONITOR", "DEFIBRILLATOR", "INFUSION_PUMP", "SYRINGE_PUMP", "ECG_MACHINE", "X_RAY", "CT", "ULTRASOUND", "LAB_ANALYSER", "AUTOCLAVE", "OTHER"]),
  FACILITY: Object.freeze(["AIR_CONDITIONER", "GENERATOR", "LIFT", "UPS", "MEDICAL_GAS", "WATER_SYSTEM", "OTHER"]),
});
export const ASSET_CATEGORY_LABELS = Object.freeze({
  VENTILATOR: "Ventilator",
  PATIENT_MONITOR: "Patient monitor",
  DEFIBRILLATOR: "Defibrillator",
  INFUSION_PUMP: "Infusion pump",
  SYRINGE_PUMP: "Syringe pump",
  ECG_MACHINE: "ECG machine",
  X_RAY: "X-ray",
  CT: "CT",
  ULTRASOUND: "Ultrasound",
  LAB_ANALYSER: "Lab analyser",
  AUTOCLAVE: "Autoclave",
  AIR_CONDITIONER: "Air conditioner",
  GENERATOR: "Generator",
  LIFT: "Lift",
  UPS: "UPS",
  MEDICAL_GAS: "Medical gas",
  WATER_SYSTEM: "Water system",
  OTHER: "Other",
});
export const assetCategoryAllowed = (kind, category) => (ASSET_CATEGORIES[kind] ?? []).includes(category);
export const ALL_ASSET_CATEGORIES = Object.freeze([...new Set([...ASSET_CATEGORIES.BIOMEDICAL, ...ASSET_CATEGORIES.FACILITY])]);

export const CRITICALITIES = Object.freeze(["LIFE_SUPPORT", "HIGH", "NORMAL"]);
export const CRITICALITY_LABELS = Object.freeze({ LIFE_SUPPORT: "Life support", HIGH: "High", NORMAL: "Normal" });
export const ASSET_STATUSES = Object.freeze(["IN_SERVICE", "OUT_OF_SERVICE", "RETIRED"]);
export const ASSET_STATUS_LABELS = Object.freeze({ IN_SERVICE: "In service", OUT_OF_SERVICE: "Out of service", RETIRED: "Retired" });
export const INTERVAL_MIN_MONTHS = 1;
export const INTERVAL_MAX_MONTHS = 120;
export const ASSET_NAME_MAX = 120;
export const ASSET_TEXT_MAX = 80;

/** A request that names a BIOMEDICAL asset is always category BIOMEDICAL (the server sets it). */
export const categoryForAsset = (assetKind, chosen) => (assetKind === "BIOMEDICAL" ? "BIOMEDICAL" : chosen);

// ---- Service contracts
export const CONTRACT_KINDS = Object.freeze(["WARRANTY", "AMC", "CMC"]);
export const CONTRACT_KIND_LABELS = Object.freeze({ WARRANTY: "Warranty", AMC: "Annual maintenance contract", CMC: "Comprehensive maintenance contract" });
/** FA13: a current contract ending within this many days is flagged (ending today counts; 60 days left counts). */
export const CONTRACT_ENDING_DAYS = 60;
/** The Contracts ending list also shows contracts that ended up to this many days ago. */
export const CONTRACT_ENDED_LOOKBACK_DAYS = 30;
/** Current = covers `today` (starts on or before it, ends on or after it). */
export const contractIsCurrent = (c, today) => c.startsOn <= today && c.endsOn >= today;
/** The contract the asset is covered by today: the current one ending last (null when none). */
export function currentContract(contracts, today) {
  const current = contracts.filter((c) => contractIsCurrent(c, today));
  if (current.length === 0) return null;
  return current.reduce((best, c) => (c.endsOn > best.endsOn ? c : best));
}
/** Whether a contract belongs on the Contracts ending list: it ends from 30 days ago up to 60 days ahead (both inclusive). */
export function contractListed(endsOn, today) {
  const left = daysBetween(today, endsOn);
  return left >= -CONTRACT_ENDED_LOOKBACK_DAYS && left <= CONTRACT_ENDING_DAYS;
}

// ---- Preventive maintenance and calibration
export const FLAG_SOON_DAYS = 14;
export const MAINTENANCE_BACKDATE_DAYS = 30;
export const PM_RESULTS = Object.freeze(["OK", "NEEDS_REPAIR"]);
export const PM_RESULT_LABELS = Object.freeze({ OK: "OK", NEEDS_REPAIR: "Needs repair" });
export const CALIBRATION_RESULTS = Object.freeze(["PASS", "FAIL"]);
export const CALIBRATION_RESULT_LABELS = Object.freeze({ PASS: "Pass", FAIL: "Fail" });
export const DONE_BY_KINDS = Object.freeze(["INTERNAL", "VENDOR"]);
export const DONE_BY_KIND_LABELS = Object.freeze({ INTERNAL: "Our staff", VENDOR: "Vendor" });
/** Raised by a failed calibration: the text of the breakdown it opens. */
export const FAILED_CALIBRATION_REASON = "Failed calibration";

/** The next PM due date: the last PM's date plus `everyMonths` (clamped to the month end), else the commissioning date plus it; null when the asset has no PM. */
export function nextPmDueOn({ lastPmOn, commissionedOn, everyMonths }) {
  if (everyMonths === null || everyMonths === undefined) return null;
  assertInterval(everyMonths);
  return addMonths(lastPmOn ?? commissionedOn, everyMonths);
}
/** The date a calibration done on `doneOn` stays valid to: done on + `everyMonths`; null for a FAIL or when the asset has no calibration interval. */
export function calibrationValidUntilFor(doneOn, everyMonths, result = "PASS") {
  if (!isDateOnly(doneOn)) throw new TypeError("doneOn must be YYYY-MM-DD");
  if (result === "FAIL" || everyMonths === null || everyMonths === undefined) return null;
  assertInterval(everyMonths);
  return addMonths(doneOn, everyMonths);
}
/** The date the next calibration is counted from: the latest calibration's valid-until, or its own done-on date for a FAIL (due at once). SQL (CAL_DUE_FROM in upkeep.repo.js) mirrors this. */
export function calibrationDueFrom({ result, doneOn, validUntil }) {
  return result === "FAIL" ? doneOn : validUntil ?? null;
}
/** The date the next calibration is due: the latest calibration's valid-until (a FAIL passes its own done-on date, so it is due at once), else the commissioning date plus the interval; null when there is no interval. */
export function calibrationDueOn({ latestValidUntil, commissionedOn, everyMonths }) {
  if (everyMonths === null || everyMonths === undefined) return null;
  assertInterval(everyMonths);
  return latestValidUntil ?? addMonths(commissionedOn, everyMonths);
}
function assertInterval(months) {
  if (!Number.isInteger(months) || months < INTERVAL_MIN_MONTHS || months > INTERVAL_MAX_MONTHS) throw new RangeError("the interval must be a whole number of months from 1 to 120");
}

/** PM or calibration done on `doneOn` is allowed when it is not after today and not more than 30 days back (30 days back is allowed). */
export function maintenanceDoneOnProblem(doneOn, today) {
  const age = daysBetween(doneOn, today);
  if (age < 0) return "IN_THE_FUTURE";
  return age > MAINTENANCE_BACKDATE_DAYS ? "TOO_OLD" : null;
}

export const DUE_FLAGS = Object.freeze(["PM_OVERDUE", "PM_DUE_SOON", "CALIBRATION_OVERDUE", "CALIBRATION_DUE_SOON"]);
export const ASSET_FLAGS = Object.freeze([...DUE_FLAGS, "CONTRACT_ENDING", "NO_CONTRACT"]);
export const ASSET_FLAG_LABELS = Object.freeze({
  PM_OVERDUE: "PM overdue",
  PM_DUE_SOON: "PM due soon",
  CALIBRATION_OVERDUE: "Calibration overdue",
  CALIBRATION_DUE_SOON: "Calibration due soon",
  CONTRACT_ENDING: "Contract ending",
  NO_CONTRACT: "No contract",
});
/** Overdue = due before today; due soon = due from today up to 14 days ahead (14 days left counts). null when it is further off or has no date. */
export function dueState(dueOn, today) {
  if (dueOn === null || dueOn === undefined) return null;
  const left = daysBetween(today, dueOn);
  if (left < 0) return "OVERDUE";
  return left <= FLAG_SOON_DAYS ? "DUE_SOON" : null;
}
/**
 * The flags of an asset on `today` (a RETIRED asset has none). asset: { status, criticality, pmDueOn, calibrationDueOn, contracts: [{ startsOn, endsOn }] }.
 * Overdue is a flag only: the equipment is not blocked from use (FA7).
 */
export function assetFlags(asset, today) {
  if (asset.status === "RETIRED") return [];
  const flags = [];
  const pm = dueState(asset.pmDueOn, today);
  if (pm === "OVERDUE") flags.push("PM_OVERDUE");
  if (pm === "DUE_SOON") flags.push("PM_DUE_SOON");
  const cal = dueState(asset.calibrationDueOn, today);
  if (cal === "OVERDUE") flags.push("CALIBRATION_OVERDUE");
  if (cal === "DUE_SOON") flags.push("CALIBRATION_DUE_SOON");
  const current = currentContract(asset.contracts ?? [], today);
  if (current !== null && daysBetween(today, current.endsOn) <= CONTRACT_ENDING_DAYS) flags.push("CONTRACT_ENDING");
  if (current === null && (asset.criticality === "LIFE_SUPPORT" || asset.criticality === "HIGH")) flags.push("NO_CONTRACT");
  return flags;
}

// ---- Breakdowns and downtime
export const BREAKDOWN_BACKDATE_HOURS = 24;
export const BREAKDOWN_STATUSES = Object.freeze(["OPEN", "REPAIRED"]);
export const BREAKDOWN_STATUS_LABELS = Object.freeze({ OPEN: "Open", REPAIRED: "Back in service" });
/** FA14: a breakdown starts now or up to 24 hours back (exactly 24 hours is allowed); never in the future. null or IN_THE_FUTURE | TOO_OLD. */
export function breakdownStartProblem(startedAt, now) {
  const age = instantMs(now) - instantMs(startedAt);
  if (age < 0) return "IN_THE_FUTURE";
  return age > BREAKDOWN_BACKDATE_HOURS * HOUR ? "TOO_OLD" : null;
}
/** Back in service: not before the breakdown started, not in the future. null or BEFORE_START | IN_THE_FUTURE. */
export function repairedAtProblem(repairedAt, startedAt, now) {
  if (instantMs(repairedAt) > instantMs(now)) return "IN_THE_FUTURE";
  return instantMs(repairedAt) < instantMs(startedAt) ? "BEFORE_START" : null;
}
export const TIME_PROBLEMS = Object.freeze(["IN_THE_FUTURE", "TOO_OLD", "BEFORE_START", "BEFORE_LAST_REPAIR"]);
export const TIME_PROBLEM_LABELS = Object.freeze({
  IN_THE_FUTURE: "This cannot be in the future.",
  TOO_OLD: "This is too long ago.",
  BEFORE_START: "This is before the breakdown started.",
  BEFORE_LAST_REPAIR: "This is before the asset's last repair.",
});
/** Whole minutes down (an open breakdown counts to `now`). */
export function downtimeMinutes(startedAt, repairedAt, now) {
  const end = repairedAt === null || repairedAt === undefined ? instantMs(now) : instantMs(repairedAt);
  return Math.max(0, Math.round((end - instantMs(startedAt)) / MINUTE));
}
/** The window of a hospital month "YYYY-MM": from 00:00 on the 1st to 00:00 on the 1st of the next month, cut at `now` for the running month. */
export function monthWindow(month, now) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new TypeError("month must be YYYY-MM");
  const first = `${month}-01`;
  const from = startOfHospitalDay(first).getTime();
  const to = startOfHospitalDay(addMonths(first, 1)).getTime();
  return { from: iso(from), to: iso(Math.min(to, Math.max(from, instantMs(now)))) };
}
/** Minutes of one breakdown inside a month window (an open one runs to `now`). */
export function downtimeInMonth({ startedAt, repairedAt }, month, now) {
  const w = monthWindow(month, now);
  const start = Math.max(instantMs(startedAt), instantMs(w.from));
  const end = Math.min(repairedAt === null || repairedAt === undefined ? instantMs(now) : instantMs(repairedAt), instantMs(w.to));
  return Math.max(0, Math.round((end - start) / MINUTE));
}
/** Uptime % of the month window, one decimal (100 when the window is empty). Overlapping breakdowns cannot occur: one open breakdown per asset. */
export function uptimePercent(downMinutes, month, now) {
  const w = monthWindow(month, now);
  const total = Math.round((instantMs(w.to) - instantMs(w.from)) / MINUTE);
  if (total <= 0) return 100;
  return Math.round(Math.min(100, Math.max(0, 100 - (downMinutes / total) * 100)) * 10) / 10;
}
/** The hospital month "YYYY-MM" an instant falls in. */
export const hospitalMonth = (instant) => hospitalDate(new Date(instantMs(instant))).slice(0, 7);

// ---- Photos (E2a, FA10)
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const PHOTO_MEDIA_TYPES = Object.freeze(["image/jpeg", "image/png", "image/webp"]);
export const PHOTO_EXTENSIONS = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" });
const startsWith = (bytes, sig, at = 0) => bytes.length >= at + sig.length && sig.every((b, i) => bytes[at + i] === b);
/** The media type by MAGIC BYTES (never the Content-Type header): JPEG FF D8 FF, PNG 89 'PNG' 0D 0A 1A 0A, WebP 'RIFF' size 'WEBP'. null when none matches. */
export function sniffPhotoType(bytes) {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}
/** null | TOO_LARGE (over 2 MB) | NOT_IMAGE (empty, or not JPEG, PNG or WebP by its first bytes). Size is checked first. */
export function photoProblem(bytes) {
  if (bytes.length > PHOTO_MAX_BYTES) return "TOO_LARGE";
  return sniffPhotoType(bytes) === null ? "NOT_IMAGE" : null;
}

// ---- Words for the screens
export const REQUEST_TABS = Object.freeze(["NEW", "ASSIGNED", "IN_PROGRESS", "WAITING_FOR_SIGN_OFF", "ESCALATED", "CLOSED"]);
export const REQUEST_TAB_LABELS = Object.freeze({
  NEW: "New",
  ASSIGNED: "Assigned",
  IN_PROGRESS: "In progress",
  WAITING_FOR_SIGN_OFF: "Waiting for sign-off",
  ESCALATED: "Escalated",
  CLOSED: "Closed",
});
export const SIGN_OFF_OUTCOMES = Object.freeze(["FIXED", "NOT_FIXED"]);
export const SIGN_OFF_OUTCOME_LABELS = Object.freeze({ FIXED: "Fixed", NOT_FIXED: "Not fixed" });
