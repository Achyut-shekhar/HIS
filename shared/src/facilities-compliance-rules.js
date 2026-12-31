// Housekeeping area schedules, biomedical waste, licences and the statutory calendar (Phase 2 slice 33, Facilities 3 to 5), pure. Nothing here reads the
// clock: callers pass `now` (an instant, a Date or an ISO string) or `today` (a hospital date, YYYY-MM-DD). The database's SQL (the round, waste entry and
// handover triggers, HIS41, the flags and alert queries the lists filter on) mirrors these rules exactly and a test proves both agree (a duty due on
// 29 February, a month's end, a licence expiring on the last day of a month, a round exactly at its window's end, an entry exactly 48 hours old).
//
// DECISIONS WHERE THE SPEC WAS SILENT OR AMBIGUOUS (all listed in the handover with FB1 to FB24; the hospital confirms):
//  - Weekday masks: bit 0 is Monday ... bit 6 is Sunday (ISO order); 127 is every day.
//  - A round's window is INCLUSIVE: done at exactly due + window is on time; one millisecond later is Late. A round may be done from exactly 30 minutes
//    before its due time (inclusive). A round "past its window" is one read when now is MORE than due + window.
//  - Compliance counts: a round is counted once its window has passed (now > due + window), or at once when it is MISSED or CANCELLED, or already done
//    (done rounds count from the moment they are done only when their window has passed too: a round done early and on time today is not counted until its
//    window ends, so a day's share does not move all day). due = onTime + late + missed + open; cancelled rounds are counted apart and are not due.
//    Extra and redo rounds count like any other round (they too must be done).
//  - The share done on time is onTime / due as a percentage with one decimal; null when nothing is due.
//  - A waste entry's back-date: today, or yesterday while the hospital time is BEFORE 10:00 (at 10:00:00.000 it has closed). The 48-hour flag shows when the
//    entry is MORE than 48 hours old (at exactly 48 hours it is not flagged). The operator's weight differs when it is MORE than 5% from ours (exactly 5%
//    is not flagged), compared in integer grams.
//  - kgToGrams is as strict as rupeesToPaise: digits, an optional "." and 1 to 3 decimals; no sign, comma, space, exponent, ".5", "5." or leading zeros.
//    gramsToKg always prints 3 decimals ("1.250").
//  - A licence is EXPIRED when no term is in force today and at least one term has ended before today, even if a later term is recorded to start in the
//    future (the licence is not in force in the gap: the stricter reading of "expired until a new term is recorded"). A term followed by a later term
//    (valid from after its valid-until) is renewed: it raises no renewal-due or expiring flag and no alert.
//  - Alert days: the Expired alert falls on valid-until + 1 (the first day the Expired flag shows) and the duty Overdue alert on due date + 1; "day 0" of the
//    spec is read as the first day after. When the lead time is exactly 30 days the 30-day alert is not written apart from the lead-time one (same day).
//  - A duty in FIXED mode steps from its first due date by whole frequencies until the date is after the date done (so the database rule "next due after the
//    last done" holds when a return is filed years late); both modes clamp to a month's end (31 January plus 1 month is 28 or 29 February).
import { addDays, addMonths, daysBetween, hospitalDate, isDateOnly, startOfHospitalDay } from "./dates.js";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const instantMs = (v) => (v instanceof Date ? v.getTime() : new Date(v).getTime());
const iso = (ms) => new Date(ms).toISOString();
const assertDate = (d) => {
  if (!isDateOnly(d)) throw new TypeError("expected a real YYYY-MM-DD date");
};

// ===================================================================================================================================================
// Housekeeping: areas, slots, rounds
// ===================================================================================================================================================

/** FB1: labels only; the supervisor sets each area's slots. */
export const RISK_LEVELS = Object.freeze(["HIGH", "MODERATE", "LOW"]);
export const RISK_LEVEL_LABELS = Object.freeze({ HIGH: "High", MODERATE: "Moderate", LOW: "Low" });

export const AREA_NAME_MIN = 3;
export const AREA_NAME_MAX = 80;
/** An area is limited to this many ACTIVE slots. */
export const MAX_ACTIVE_SLOTS = 24;

export const SLOT_KINDS = Object.freeze(["ROUTINE", "DEEP"]);
export const SLOT_KIND_LABELS = Object.freeze({ ROUTINE: "Routine", DEEP: "Deep cleaning" });
/** A round is made from a slot (ROUTINE, DEEP), asked for (EXTRA) or made after a failed inspection (REDO). */
export const ROUND_KINDS = Object.freeze(["ROUTINE", "DEEP", "EXTRA", "REDO"]);
export const ROUND_KIND_LABELS = Object.freeze({ ROUTINE: "Routine", DEEP: "Deep cleaning", EXTRA: "Extra cleaning", REDO: "Redo after a failed inspection" });

/** FB2: minutes after the due time within which a round counts as on time. */
export const DEFAULT_WINDOW_MINUTES = Object.freeze({ ROUTINE: 60, DEEP: 240 });
export const WINDOW_MIN_MINUTES = 15;
export const WINDOW_MAX_MINUTES = 720;
/** FB2: a round may be done from this long before its due time. */
export const EARLY_START_MINUTES = 30;
/** A redo round is due now with this window. */
export const REDO_WINDOW_MINUTES = 60;
/** FB5. */
export const EXTRA_URGENCIES = Object.freeze(["URGENT", "NORMAL"]);
export const EXTRA_URGENCY_LABELS = Object.freeze({ URGENT: "Urgent", NORMAL: "Normal" });
export const EXTRA_WINDOW_MINUTES = Object.freeze({ URGENT: 30, NORMAL: 120 });

export const NOTE_MAX = 300;
export const CLEAN_REASON_MIN = 5;
export const CLEAN_REASON_MAX = 300;

export const EVERY_DAY_MASK = 127;
export const WEEKDAYS = Object.freeze(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]);
export const WEEKDAY_LABELS = Object.freeze({ MONDAY: "Monday", TUESDAY: "Tuesday", WEDNESDAY: "Wednesday", THURSDAY: "Thursday", FRIDAY: "Friday", SATURDAY: "Saturday", SUNDAY: "Sunday" });

/** 0 (Monday) to 6 (Sunday) for a hospital date. */
export function weekdayIndex(dateOnly) {
  assertDate(dateOnly);
  const [y, m, d] = dateOnly.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}
/** A mask from weekday indexes (0 Monday to 6 Sunday); throws on anything else. */
export function maskFromWeekdays(indexes) {
  let mask = 0;
  for (const i of indexes) {
    if (!Number.isInteger(i) || i < 0 || i > 6) throw new RangeError("a weekday is 0 (Monday) to 6 (Sunday)");
    mask |= 1 << i;
  }
  return mask;
}
export const isWeekdayMask = (n) => Number.isInteger(n) && n >= 1 && n <= 127;
/** The weekday indexes (0 to 6, ascending) a mask runs on. */
export const weekdaysOfMask = (mask) => [0, 1, 2, 3, 4, 5, 6].filter((i) => (mask & (1 << i)) !== 0);
/** Whether a slot with this mask makes a round on this hospital date. */
export const slotRunsOn = (mask, dateOnly) => (mask & (1 << weekdayIndex(dateOnly))) !== 0;

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTimeOfDay = (s) => typeof s === "string" && TIME_OF_DAY.test(s);
/** The instant a slot's round is due on a hospital date. */
export function roundDueAt(dateOnly, timeOfDay) {
  if (!isTimeOfDay(timeOfDay)) throw new TypeError("time of day must be HH:MM");
  const [h, m] = timeOfDay.split(":").map(Number);
  return iso(startOfHospitalDay(dateOnly).getTime() + (h * 60 + m) * MINUTE);
}
export const isWindowMinutes = (n) => Number.isInteger(n) && n >= WINDOW_MIN_MINUTES && n <= WINDOW_MAX_MINUTES;
export const defaultWindowFor = (slotKind) => DEFAULT_WINDOW_MINUTES[slotKind] ?? null;

// ---- Round states
export const ROUND_STATES = Object.freeze(["DUE", "DONE", "PASSED", "FAILED", "MISSED", "CANCELLED"]);
export const ROUND_STATE_LABELS = Object.freeze({ DUE: "Due", DONE: "Done", PASSED: "Passed inspection", FAILED: "Failed inspection", MISSED: "Missed", CANCELLED: "Cancelled" });
/** Every state change the database trigger (HIS41) accepts; nothing moves back. */
export const ROUND_TRANSITIONS = Object.freeze({
  DUE: Object.freeze(["DONE", "MISSED", "CANCELLED"]),
  DONE: Object.freeze(["PASSED", "FAILED"]),
  PASSED: Object.freeze([]),
  FAILED: Object.freeze([]),
  MISSED: Object.freeze([]),
  CANCELLED: Object.freeze([]),
});
export const roundTransitionAllowed = (from, to) => (ROUND_TRANSITIONS[from] ?? []).includes(to);
/** The states in which a round has been cleaned (it was done by someone). */
export const ROUND_DONE_STATES = Object.freeze(["DONE", "PASSED", "FAILED"]);

/** Who may take each action: DONE needs facilities.cleaning.work for the unit; INSPECT and CANCEL need facilities.cleaning.manage; MISS is the job's alone. */
export const ROUND_ACTIONS = Object.freeze(["DONE", "INSPECT", "CANCEL"]);
export const INSPECTION_RESULTS = Object.freeze(["PASS", "FAIL"]);
export const INSPECTION_RESULT_LABELS = Object.freeze({ PASS: "Pass", FAIL: "Fail" });

/** The instant a round's window ends (due + window). */
export const roundWindowEnd = (dueAt, windowMinutes) => iso(instantMs(dueAt) + windowMinutes * MINUTE);
/** The instant a round may first be done (30 minutes before it is due). */
export const roundOpensAt = (dueAt) => iso(instantMs(dueAt) - EARLY_START_MINUTES * MINUTE);

/**
 * Late, computed on read. A round not yet done is Late once now is MORE than due + window after its due time; a round done (any done state) is Late when it was
 * done MORE than the window after its due time. MISSED and CANCELLED rounds are not Late (they have their own state). round: { state, dueAt, windowMinutes, doneAt }.
 */
export function roundIsLate(round, now) {
  const end = instantMs(round.dueAt) + round.windowMinutes * MINUTE;
  if (ROUND_DONE_STATES.includes(round.state)) return round.doneAt !== null && round.doneAt !== undefined && instantMs(round.doneAt) > end;
  if (round.state === "DUE") return instantMs(now) > end;
  return false;
}

/** The job marks a DUE round MISSED only when its hospital date is before today AND its window (which may run past midnight) has ended. round: { state, roundOn, dueAt, windowMinutes }. */
export const roundShouldBeMissed = ({ state, roundOn, dueAt, windowMinutes }, today, now) =>
  state === "DUE" && roundOn < today && instantMs(now) > instantMs(dueAt) + windowMinutes * MINUTE;

/** The due time and window of a redo round made at `now` after a failed inspection. */
export const redoRoundTimes = (now) => ({ dueAt: iso(instantMs(now)), windowMinutes: REDO_WINDOW_MINUTES });
/** The due time and window of an extra cleaning asked for at `now`. */
export function extraRoundTimes(urgency, now) {
  const windowMinutes = EXTRA_WINDOW_MINUTES[urgency];
  if (windowMinutes === undefined) throw new TypeError("urgency must be URGENT or NORMAL");
  return { dueAt: iso(instantMs(now)), windowMinutes };
}

/**
 * Why a round action is refused, or null when it is allowed. null | one of:
 *   WRONG_STATE (problem round_not_due), TOO_EARLY (round_window_not_open { opensAt }), NOT_ALLOWED (forbidden), IS_DOER (inspect_own_round).
 * actor: { staffId, mayWork, mayManage } (mayWork = facilities.cleaning.work for the round's unit; mayManage = facilities.cleaning.manage).
 * round: { state, dueAt, doneById }. The state is checked first so a stale screen always hears "reload".
 */
export function roundActionRefusal(action, { actor, round, now }) {
  switch (action) {
    case "DONE":
      if (round.state !== "DUE") return "WRONG_STATE";
      if (!actor.mayWork) return "NOT_ALLOWED";
      return instantMs(now) < instantMs(roundOpensAt(round.dueAt)) ? "TOO_EARLY" : null;
    case "INSPECT":
      if (round.state !== "DONE") return "WRONG_STATE";
      if (!actor.mayManage) return "NOT_ALLOWED";
      return actor.staffId !== null && actor.staffId !== undefined && actor.staffId === round.doneById ? "IS_DOER" : null;
    case "CANCEL":
      if (round.state !== "DUE") return "WRONG_STATE";
      return actor.mayManage ? null : "NOT_ALLOWED";
    default:
      throw new TypeError("unknown action");
  }
}
export const allowedRoundActions = (ctx) => ROUND_ACTIONS.filter((a) => roundActionRefusal(a, ctx) === null);
export const ROUND_REFUSALS = Object.freeze(["WRONG_STATE", "TOO_EARLY", "NOT_ALLOWED", "IS_DOER"]);

/** Who may ask for an extra cleaning: a holder of facilities.cleaning.request for the unit, or the supervisor (facilities.cleaning.manage). */
export const mayAskForExtra = ({ mayRequest, mayManage }) => mayRequest === true || mayManage === true;

// ---- Compliance counts
export const REPORT_GROUPS = Object.freeze(["AREA", "DAY", "WEEK", "RANGE"]);
export const REPORT_GROUP_LABELS = Object.freeze({ AREA: "By area", DAY: "By day", WEEK: "By week", RANGE: "Whole range" });
export const REPORT_MAX_DAYS = 92;

/** The Monday of the week a hospital date falls in. */
export const weekStart = (dateOnly) => addDays(dateOnly, -weekdayIndex(dateOnly));

/** null | BAD_DATE | REVERSED | TOO_LONG. The range is inclusive on both ends; at most `maxDays` days (92 days is allowed, 93 is not). */
export function dateRangeProblem(from, to, maxDays = REPORT_MAX_DAYS) {
  if (!isDateOnly(from) || !isDateOnly(to)) return "BAD_DATE";
  const span = daysBetween(from, to);
  if (span < 0) return "REVERSED";
  return span + 1 > maxDays ? "TOO_LONG" : null;
}

/**
 * Whether a round is counted by the compliance report at `now`: its window has ended (now MORE than due + window), or it is MISSED or CANCELLED.
 * round: { state, dueAt, windowMinutes }.
 */
export function roundIsCounted(round, now) {
  if (round.state === "MISSED" || round.state === "CANCELLED") return true;
  return instantMs(now) > instantMs(round.dueAt) + round.windowMinutes * MINUTE;
}

export const EMPTY_ROUND_COUNTS = Object.freeze({ due: 0, onTime: 0, late: 0, missed: 0, open: 0, cancelled: 0, inspected: 0, inspectionsFailed: 0 });
/**
 * The report's counts over `rounds` (each { state, dueAt, windowMinutes, doneAt }) at `now`:
 *   cancelled         CANCELLED rounds (not due);
 *   due               every other counted round = onTime + late + missed + open;
 *   onTime / late     counted rounds done within / after their window;
 *   missed            MISSED rounds;
 *   open              counted rounds still DUE (past their window, not done);
 *   inspected         counted rounds PASSED or FAILED; inspectionsFailed the FAILED ones.
 */
export function complianceCounts(rounds, now) {
  const c = { ...EMPTY_ROUND_COUNTS };
  for (const r of rounds) {
    if (!roundIsCounted(r, now)) continue;
    if (r.state === "CANCELLED") {
      c.cancelled += 1;
      continue;
    }
    c.due += 1;
    if (r.state === "MISSED") c.missed += 1;
    else if (r.state === "DUE") c.open += 1;
    else if (roundIsLate(r, now)) c.late += 1;
    else c.onTime += 1;
    if (r.state === "PASSED" || r.state === "FAILED") c.inspected += 1;
    if (r.state === "FAILED") c.inspectionsFailed += 1;
  }
  return c;
}
/** The share done on time, a percentage with one decimal; null when nothing is due. */
export function onTimeShare({ onTime, due }) {
  if (!due) return null;
  return Math.round((onTime / due) * 1000) / 10;
}

// ===================================================================================================================================================
// Biomedical waste
// ===================================================================================================================================================

/** FB6: the in-charge confirms the list against the rules in force and the hospital's authorisation. */
export const WASTE_CATEGORIES = Object.freeze(["YELLOW", "RED", "WHITE", "BLUE"]);
export const WASTE_CATEGORY_LABELS = Object.freeze({ YELLOW: "Yellow", RED: "Red", WHITE: "White (translucent)", BLUE: "Blue" });
/** What goes in each bag, for the screens (confirmed by the waste in-charge). */
export const WASTE_CATEGORY_CONTENTS = Object.freeze({
  YELLOW: "Anatomical, soiled and infectious waste",
  RED: "Contaminated plastic waste such as tubing, catheters and gloves",
  WHITE: "Sharps",
  BLUE: "Glassware and metallic implants",
});
export const wasteCategoryTitle = (category) => (WASTE_CATEGORY_LABELS[category] ? `${WASTE_CATEGORY_LABELS[category]}: ${WASTE_CATEGORY_CONTENTS[category]}` : "Unknown");

/** FB7. */
export const WASTE_BAGS_MIN = 1;
export const WASTE_BAGS_MAX = 999;
export const WASTE_GRAMS_MIN = 1;
export const WASTE_GRAMS_MAX = 200_000;
export const WASTE_REASON_MIN = 5;
export const WASTE_REASON_MAX = 300;
export const isWasteBags = (n) => Number.isInteger(n) && n >= WASTE_BAGS_MIN && n <= WASTE_BAGS_MAX;
export const isWasteGrams = (n) => Number.isSafeInteger(n) && n >= WASTE_GRAMS_MIN && n <= WASTE_GRAMS_MAX;

const KG = /^(0|[1-9][0-9]{0,5})(?:\.([0-9]{1,3}))?$/;
/**
 * "1.25" -> { ok: true, grams: 1250 }. Digits, an optional "." and 1 to 3 decimals, at most 6 whole digits (a handover's total may be over a tonne; an entry's range is 1 g to 200 kg); no sign, comma, space, exponent, leading zeros (except
 * "0" and "0.xxx"), ".5" or "5.". The shape only: 0 and amounts over 200 kg are shapes too (wasteGramsProblem checks the range). Otherwise { ok: false, message },
 * never echoing the text.
 */
export function kgToGrams(text) {
  const message = "Write the weight in kilograms with up to 3 decimals, for example 2.5 or 0.125";
  if (typeof text !== "string") return { ok: false, message };
  const m = KG.exec(text);
  if (!m) return { ok: false, message };
  return { ok: true, grams: Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0")) };
}
/** 1250 -> "1.250". Throws a TypeError on anything but a safe integer >= 0. */
export function gramsToKg(grams) {
  if (!Number.isSafeInteger(grams) || grams < 0) throw new TypeError("gramsToKg needs a whole number of grams from 0");
  const digits = String(grams).padStart(4, "0");
  return `${digits.slice(0, -3)}.${digits.slice(-3)}`;
}
/** null | OUT_OF_RANGE: grams from 1 g to 200 kg. */
export const wasteGramsProblem = (grams) => (isWasteGrams(grams) ? null : "OUT_OF_RANGE");

/** FB8: the back-date cut-off, hospital time. */
export const WASTE_BACKDATE_CUTOFF_MINUTES = 10 * 60;
/** Minutes since the hospital day began (0 to 1439) at an instant. */
export function hospitalMinuteOfDay(now) {
  return Math.floor((instantMs(now) - startOfHospitalDay(hospitalDate(new Date(instantMs(now)))).getTime()) / MINUTE);
}
/** null | IN_THE_FUTURE | TOO_OLD (problem waste_date_not_allowed { reason }): today; yesterday only before 10:00 hospital time. */
export function wasteDateProblem(date, now) {
  if (!isDateOnly(date)) return "TOO_OLD";
  const today = hospitalDate(new Date(instantMs(now)));
  if (date > today) return "IN_THE_FUTURE";
  if (date === today) return null;
  if (date === addDays(today, -1) && hospitalMinuteOfDay(now) * MINUTE < WASTE_BACKDATE_CUTOFF_MINUTES * MINUTE) return null;
  return "TOO_OLD";
}
export const WASTE_DATE_PROBLEMS = Object.freeze(["IN_THE_FUTURE", "TOO_OLD"]);

/** FB11: a waiting entry flagged when MORE than 48 hours old (exactly 48 hours is not flagged). */
export const WASTE_STORAGE_LIMIT_HOURS = 48;
export const wasteAgeHours = (recordedAt, now) => Math.max(0, Math.floor((instantMs(now) - instantMs(recordedAt)) / HOUR));
export const wasteIsOver48Hours = (recordedAt, now) => instantMs(now) - instantMs(recordedAt) > WASTE_STORAGE_LIMIT_HOURS * HOUR;
/** Over 48 hours applies only to an entry still waiting (not voided, not handed over). */
export const wasteEntryFlags = ({ voided, handedOver, recordedAt }, now) => (!voided && !handedOver && wasteIsOver48Hours(recordedAt, now) ? ["OVER_48_HOURS"] : []);
export const WASTE_ENTRY_FLAGS = Object.freeze(["OVER_48_HOURS"]);
export const WASTE_ENTRY_FLAG_LABELS = Object.freeze({ OVER_48_HOURS: "Over 48 hours" });

export const WASTE_ENTRY_STATUSES = Object.freeze(["WAITING", "HANDED_OVER", "VOIDED"]);
export const WASTE_ENTRY_STATUS_LABELS = Object.freeze({ WAITING: "Waiting for handover", HANDED_OVER: "Handed over", VOIDED: "Voided" });
export const wasteEntryStatus = ({ voided, handedOver }) => (voided ? "VOIDED" : handedOver ? "HANDED_OVER" : "WAITING");

/**
 * Who may correct an entry, or the reason not. null | VOIDED (conflict) | HANDED_OVER (waste_entry_handed_over) | NOT_YOURS (waste_entry_not_yours).
 * actor: { staffId, isIncharge } (isIncharge = facilities.waste.handover, which the waste in-charge holds hospital-wide); entry: { voided, handedOver, recordedById }.
 * The state is checked first so a stale screen hears "reload".
 */
export function wasteCorrectRefusal({ actor, entry }) {
  if (entry.voided) return "VOIDED";
  if (entry.handedOver) return "HANDED_OVER";
  if (actor.isIncharge === true) return null;
  return actor.staffId !== null && actor.staffId !== undefined && actor.staffId === entry.recordedById ? null : "NOT_YOURS";
}

/** FB12: the operator's measured weight differs when it is MORE than 5% from ours (integer maths, never a float). */
export const WASTE_DIFFERENCE_PERCENT = 5;
/** { differenceGrams (operator minus ours), percent (one decimal, of ours), flagged }; null until the operator's weight is known. */
export function weightDifference(ourGrams, operatorGrams) {
  if (operatorGrams === null || operatorGrams === undefined) return null;
  if (!Number.isSafeInteger(ourGrams) || ourGrams < 1 || !Number.isSafeInteger(operatorGrams) || operatorGrams < 0) throw new TypeError("weights are whole grams");
  const differenceGrams = operatorGrams - ourGrams;
  return {
    differenceGrams,
    percent: Math.round((Math.abs(differenceGrams) * 1000) / ourGrams) / 10,
    flagged: Math.abs(differenceGrams) * 100 > WASTE_DIFFERENCE_PERCENT * ourGrams,
  };
}

/** FB13 and the empty case. null | OPERATOR_INACTIVE (operator_inactive) | AUTHORISATION_ENDED (operator_authorisation_ended) | NO_ENTRIES (handover_empty). */
export function handoverRefusal({ operator, handoverDate, entryCount }) {
  if (!operator.active) return "OPERATOR_INACTIVE";
  if (operator.authorisedUntil < handoverDate) return "AUTHORISATION_ENDED";
  return entryCount > 0 ? null : "NO_ENTRIES";
}
/** Whether an operator's authorisation covers a date (valid until is inclusive). */
export const authorisationCovers = (authorisedUntil, dateOnly) => authorisedUntil >= dateOnly;

/** The handover lines: one per category present (in category order) with the bags and grams of the entries taken. entries: [{ category, bags, grams }]. */
export function handoverLines(entries) {
  const lines = [];
  for (const category of WASTE_CATEGORIES) {
    const mine = entries.filter((e) => e.category === category);
    if (mine.length === 0) continue;
    lines.push({ category, bags: mine.reduce((s, e) => s + e.bags, 0), grams: mine.reduce((s, e) => s + e.grams, 0) });
  }
  return lines;
}
export const handoverTotals = (lines) => ({ bags: lines.reduce((s, l) => s + l.bags, 0), grams: lines.reduce((s, l) => s + l.grams, 0) });

export const HANDOVER_NUMBER_PATTERN = /^BMW-[0-9]{4}-[0-9]{6}$/;
export const OPERATOR_NAME_MIN = 3;
export const OPERATOR_NAME_MAX = 120;
export const AUTHORISATION_NO_MIN = 3;
export const AUTHORISATION_NO_MAX = 60;
export const VEHICLE_NO_MIN = 4;
export const VEHICLE_NO_MAX = 20;
export const COLLECTOR_NAME_MIN = 2;
export const COLLECTOR_NAME_MAX = 80;
export const MANIFEST_NO_MIN = 3;
export const MANIFEST_NO_MAX = 60;
export const PHONE_PATTERN = /^\+?[0-9][0-9 -]{5,18}[0-9]$/;

// ===================================================================================================================================================
// Licences
// ===================================================================================================================================================

export const LICENCE_KINDS = Object.freeze([
  "CLINICAL_ESTABLISHMENT",
  "FIRE_SAFETY",
  "POLLUTION_CONTROL",
  "BIOMEDICAL_WASTE",
  "RADIATION",
  "DRUG",
  "NDPS",
  "PCPNDT",
  "BLOOD_BANK",
  "LIFT",
  "FOOD_SAFETY",
  "TRADE",
  "OTHER",
]);
export const LICENCE_KIND_LABELS = Object.freeze({
  CLINICAL_ESTABLISHMENT: "Clinical establishment registration",
  FIRE_SAFETY: "Fire safety certificate (NOC)",
  POLLUTION_CONTROL: "Pollution control consent",
  BIOMEDICAL_WASTE: "Biomedical waste authorisation",
  RADIATION: "Radiation (AERB) licence",
  DRUG: "Drug licence",
  NDPS: "Narcotic drugs (NDPS) licence",
  PCPNDT: "PCPNDT registration",
  BLOOD_BANK: "Blood bank licence",
  LIFT: "Lift licence",
  FOOD_SAFETY: "Food safety licence",
  TRADE: "Trade licence",
  OTHER: "Other",
});
export const LICENCE_STATES = Object.freeze(["ACTIVE", "SURRENDERED"]);
export const LICENCE_STATE_LABELS = Object.freeze({ ACTIVE: "Active", SURRENDERED: "Surrendered" });

export const LICENCE_NAME_MIN = 3;
export const LICENCE_NAME_MAX = 120;
export const AUTHORITY_MIN = 3;
export const AUTHORITY_MAX = 120;
/** FB15. */
export const LICENCE_LEAD_MIN = 15;
export const LICENCE_LEAD_MAX = 365;
export const LICENCE_LEAD_DEFAULT = 90;
export const LICENCE_NUMBER_MIN = 1;
export const LICENCE_NUMBER_MAX = 80;
export const FILED_AT_MIN = 3;
export const FILED_AT_MAX = 200;
export const NO_EXPIRY_REASON_MIN = 5;
export const NO_EXPIRY_REASON_MAX = 200;
export const APPLICATION_REF_MIN = 3;
export const APPLICATION_REF_MAX = 80;
export const COMPLIANCE_NOTE_MIN = 3;
export const COMPLIANCE_NOTE_MAX = 500;
export const COMPLIANCE_REASON_MIN = 5;
export const COMPLIANCE_REASON_MAX = 300;
export const isLicenceLeadDays = (n) => Number.isInteger(n) && n >= LICENCE_LEAD_MIN && n <= LICENCE_LEAD_MAX;

/**
 * Terms of one licence never overlap (the database's exclusion constraint is over the closed range valid from to valid until; no valid-until is open-ended).
 * A term starting the day after another ends does not overlap; one starting on its last day does.
 */
export function termsOverlap(a, b) {
  const aEnd = a.validUntil ?? "9999-12-31";
  const bEnd = b.validUntil ?? "9999-12-31";
  return a.validFrom <= bEnd && b.validFrom <= aEnd;
}
/** null | ENDS_BEFORE_START | NO_EXPIRY_NEEDS_REASON | REASON_WITH_EXPIRY. Dates must already be valid dates. */
export function termProblem({ validFrom, validUntil, noExpiryReason }) {
  if (validUntil !== null && validUntil !== undefined) {
    if (validUntil < validFrom) return "ENDS_BEFORE_START";
    return noExpiryReason ? "REASON_WITH_EXPIRY" : null;
  }
  return noExpiryReason && noExpiryReason.length >= NO_EXPIRY_REASON_MIN ? null : "NO_EXPIRY_NEEDS_REASON";
}
/** The first existing term the new one overlaps, or null (problem term_overlaps). */
export const overlappingTerm = (terms, term) => terms.find((t) => termsOverlap(t, term)) ?? null;

/** The term in force on `today`: started on or before it and not ended before it (a term with no valid-until never ends). null when none. */
export function currentTerm(terms, today) {
  return terms.find((t) => t.validFrom <= today && (t.validUntil === null || t.validUntil >= today)) ?? null;
}
/** A later term exists: one that starts after this term ends (never for a term with no valid-until). */
export const hasLaterTerm = (terms, term) => term.validUntil !== null && terms.some((t) => t.validFrom > term.validUntil);

export const LICENCE_FLAGS = Object.freeze(["EXPIRED", "EXPIRING_7", "EXPIRING_30", "RENEWAL_DUE", "RENEWAL_STARTED", "NO_EXPIRY"]);
export const LICENCE_FLAG_LABELS = Object.freeze({
  EXPIRED: "Expired",
  EXPIRING_7: "Expiring in 7 days",
  EXPIRING_30: "Expiring in 30 days",
  RENEWAL_DUE: "Renewal due",
  RENEWAL_STARTED: "Renewal started",
  NO_EXPIRY: "No expiry",
});
/** Where a licence stands: NO_TERM (none recorded), NOT_STARTED (only future terms), CURRENT, EXPIRED. */
export function licenceStanding(terms, today) {
  if (terms.length === 0) return "NO_TERM";
  if (currentTerm(terms, today) !== null) return "CURRENT";
  return terms.some((t) => t.validUntil !== null && t.validUntil < today) ? "EXPIRED" : "NOT_STARTED";
}
/** The term the flags are about: the one in force; for an expired licence the one that ended last. null otherwise. */
export function flaggedTerm(terms, today) {
  const cur = currentTerm(terms, today);
  if (cur !== null) return cur;
  const ended = terms.filter((t) => t.validUntil !== null && t.validUntil < today).sort((a, b) => (a.validUntil < b.validUntil ? 1 : -1));
  return ended[0] ?? null;
}
/**
 * The flags of a licence on `today` (a SURRENDERED licence has none). licence: { state, leadDays, hasOpenRenewal }, terms: [{ validFrom, validUntil }].
 *   EXPIRED          no term in force and a term has ended before today (stays until a new term is in force);
 *   EXPIRING_7 / 30  the current term ends within 7 / 30 days (ending today counts; 30 days left counts) and no later term follows it;
 *   RENEWAL_DUE      the current term ends within the lead time and no later term follows it;
 *   RENEWAL_STARTED  an open renewal;
 *   NO_EXPIRY        the current term has no valid-until.
 * The list is in the order of LICENCE_FLAGS (most urgent first).
 */
export function licenceFlags(licence, terms, today) {
  if (licence.state === "SURRENDERED") return [];
  const flags = [];
  const standing = licenceStanding(terms, today);
  if (standing === "EXPIRED") flags.push("EXPIRED");
  const cur = currentTerm(terms, today);
  if (cur !== null) {
    if (cur.validUntil === null) flags.push("NO_EXPIRY");
    else if (!hasLaterTerm(terms, cur)) {
      const left = daysBetween(today, cur.validUntil);
      if (left <= 7) flags.push("EXPIRING_7");
      else if (left <= 30) flags.push("EXPIRING_30");
      if (left <= licence.leadDays) flags.push("RENEWAL_DUE");
    }
  }
  if (licence.hasOpenRenewal) flags.push("RENEWAL_STARTED");
  return LICENCE_FLAGS.filter((f) => flags.includes(f));
}
/** Days since the licence expired (1 the day after valid-until), or null when it is not expired. */
export function daysExpired(terms, today) {
  if (licenceStanding(terms, today) !== "EXPIRED") return null;
  return daysBetween(flaggedTerm(terms, today).validUntil, today);
}
/** The date the renewal reminder starts: the term's valid-until minus the lead time. */
export const renewalReminderOn = (validUntil, leadDays) => addDays(validUntil, -leadDays);

// ===================================================================================================================================================
// Statutory duties
// ===================================================================================================================================================

export const DUTY_KINDS = Object.freeze(["INSPECTION", "DRILL", "TEST", "RETURN", "AUDIT", "OTHER"]);
export const DUTY_KIND_LABELS = Object.freeze({ INSPECTION: "Inspection", DRILL: "Drill", TEST: "Test", RETURN: "Return (a report filed)", AUDIT: "Audit", OTHER: "Other" });
export const DUTY_NAME_MIN = 3;
export const DUTY_NAME_MAX = 120;
/** FB15: a duty's lead time. */
export const DUTY_LEAD_MIN = 7;
export const DUTY_LEAD_MAX = 180;
export const DUTY_LEAD_DEFAULT = 30;
export const isDutyLeadDays = (n) => Number.isInteger(n) && n >= DUTY_LEAD_MIN && n <= DUTY_LEAD_MAX;
export const DUTY_FREQUENCY_MIN_MONTHS = 1;
export const DUTY_FREQUENCY_MAX_MONTHS = 60;
export const isDutyFrequency = (n) => n === null || (Number.isInteger(n) && n >= DUTY_FREQUENCY_MIN_MONTHS && n <= DUTY_FREQUENCY_MAX_MONTHS);
/** FB19. */
export const DUTY_MODES = Object.freeze(["FROM_DONE", "FIXED"]);
export const DUTY_MODE_LABELS = Object.freeze({ FROM_DONE: "From the date done", FIXED: "Fixed dates" });
export const DUTY_REFERENCE_MIN = 3;
export const DUTY_REFERENCE_MAX = 120;

/**
 * The next due date after a duty is done on `doneOn`. frequencyMonths null = Once: null (the duty is complete). FROM_DONE: doneOn + frequency (clamped to the
 * month end). FIXED: the first due date plus a whole number of frequencies, the first that falls AFTER doneOn (whenever it was done; the step counts from
 * `anchorOn`, the first due date, so 31 January + 1 month is 28 February but the next is 31 March). anchorOn defaults to `dueOn`.
 */
export function nextDueOn({ mode, frequencyMonths, dueOn, doneOn, anchorOn }) {
  assertDate(dueOn);
  assertDate(doneOn);
  if (frequencyMonths === null || frequencyMonths === undefined) return null;
  if (!isDutyFrequency(frequencyMonths)) throw new RangeError("the frequency is a whole number of months from 1 to 60");
  if (mode === "FROM_DONE") return addMonths(doneOn, frequencyMonths);
  if (mode !== "FIXED") throw new TypeError("mode must be FROM_DONE or FIXED");
  const anchor = anchorOn ?? dueOn;
  assertDate(anchor);
  for (let k = 1; k <= 10_000; k += 1) {
    const next = addMonths(anchor, k * frequencyMonths);
    if (next > doneOn && next > dueOn) return next;
  }
  throw new RangeError("date out of range");
}
/** null | IN_THE_FUTURE | BEFORE_LAST_DONE (not before the previous record; the same day is allowed). */
export function dutyDoneProblem(doneOn, today, lastDoneOn = null) {
  if (doneOn > today) return "IN_THE_FUTURE";
  if (lastDoneOn !== null && lastDoneOn !== undefined && doneOn < lastDoneOn) return "BEFORE_LAST_DONE";
  return null;
}
export const DUTY_DONE_PROBLEMS = Object.freeze(["IN_THE_FUTURE", "BEFORE_LAST_DONE"]);

export const DUTY_FLAGS = Object.freeze(["OVERDUE", "DUE_SOON"]);
export const DUTY_FLAG_LABELS = Object.freeze({ OVERDUE: "Overdue", DUE_SOON: "Due soon" });
/** An inactive duty, or a Once duty that is complete (no next due date), has no flags. Overdue = after the due date; due soon = from today up to the lead time (the lead time itself counts). */
export function dutyFlags({ active, dueOn, leadDays }, today) {
  if (!active || dueOn === null || dueOn === undefined) return [];
  const left = daysBetween(today, dueOn);
  if (left < 0) return ["OVERDUE"];
  return left <= leadDays ? ["DUE_SOON"] : [];
}
/** Days overdue (1 the day after the due date), or null when not overdue. */
export const dutyDaysOverdue = ({ active, dueOn }, today) => (!active || dueOn === null || dueOn === undefined || dueOn >= today ? null : daysBetween(dueOn, today));
/** A duty is complete when it has no next due date (a Once duty that was done). */
export const dutyIsComplete = ({ dueOn }) => dueOn === null || dueOn === undefined;

// ===================================================================================================================================================
// Alerts (FB16, FB21): the rows the job facilities.compliance_alerts writes. Screens only; nothing is sent.
// ===================================================================================================================================================

export const ALERT_SUBJECT_KINDS = Object.freeze(["LICENCE", "DUTY"]);
export const ALERT_THRESHOLDS = Object.freeze(["LEAD", "DAYS_30", "DAYS_7", "EXPIRED", "OVERDUE"]);
export const ALERT_THRESHOLD_LABELS = Object.freeze({
  LEAD: "Renewal due",
  DAYS_30: "Expires in 30 days",
  DAYS_7: "Expires in 7 days",
  EXPIRED: "Expired",
  OVERDUE: "Overdue",
});
/** The duty's own words for its LEAD alert. */
export const DUTY_ALERT_LEAD_LABEL = "Due soon";
export const alertLabel = (subjectKind, threshold) => (subjectKind === "DUTY" && threshold === "LEAD" ? DUTY_ALERT_LEAD_LABEL : ALERT_THRESHOLD_LABELS[threshold] ?? "Unknown");
/** The thresholds a subject can have: a licence term LEAD, DAYS_30, DAYS_7, EXPIRED; a duty LEAD, OVERDUE. */
export const THRESHOLDS_OF = Object.freeze({ LICENCE: Object.freeze(["LEAD", "DAYS_30", "DAYS_7", "EXPIRED"]), DUTY: Object.freeze(["LEAD", "OVERDUE"]) });

/**
 * The thresholds of a subject and the day each is raised. dueOn = a licence term's valid-until, or a duty's due date. Only thresholds within the lead time:
 * DAYS_30 only when the lead time is more than 30 days (at exactly 30 it would fall on the lead-time day), DAYS_7 always (a lead time is at least 15).
 * Returns [{ threshold, on }] in the order raised.
 */
export function alertSchedule(subjectKind, dueOn, leadDays) {
  assertDate(dueOn);
  const out = [{ threshold: "LEAD", on: addDays(dueOn, -leadDays) }];
  if (subjectKind === "LICENCE") {
    if (leadDays > 30) out.push({ threshold: "DAYS_30", on: addDays(dueOn, -30) });
    if (leadDays > 7) out.push({ threshold: "DAYS_7", on: addDays(dueOn, -7) });
    out.push({ threshold: "EXPIRED", on: addDays(dueOn, 1) });
  } else if (subjectKind === "DUTY") {
    out.push({ threshold: "OVERDUE", on: addDays(dueOn, 1) });
  } else throw new TypeError("subject kind must be LICENCE or DUTY");
  return out;
}
/**
 * The alerts the job writes on `today` for one subject: the thresholds whose day has come (on <= today) and are not written yet (`written` = thresholds
 * already in the table for this subject and due date). A threshold that fell before the subject was added (addedOn) is skipped, except EXPIRED and OVERDUE,
 * which are always written. Returns [{ threshold, on }].
 */
export function alertsToWrite({ subjectKind, dueOn, leadDays, addedOn, written = [] }, today) {
  return alertSchedule(subjectKind, dueOn, leadDays).filter(
    (a) => a.on <= today && !written.includes(a.threshold) && (a.threshold === "EXPIRED" || a.threshold === "OVERDUE" || a.on >= addedOn),
  );
}

// ===================================================================================================================================================
// The statutory calendar (E5)
// ===================================================================================================================================================

export const CALENDAR_ITEM_KINDS = Object.freeze(["LICENCE_EXPIRY", "RENEWAL_REMINDER", "DUTY_DUE"]);
export const CALENDAR_ITEM_LABELS = Object.freeze({ LICENCE_EXPIRY: "Licence expires", RENEWAL_REMINDER: "Start renewal", DUTY_DUE: "Duty due" });
export const CALENDAR_MAX_MONTHS = 12;
/** null | BAD_DATE | REVERSED | TOO_LONG. Up to 12 months, both ends inclusive: from 1 January 2027 the last allowed date is 31 December 2027. */
export function calendarRangeProblem(from, to) {
  if (!isDateOnly(from) || !isDateOnly(to)) return "BAD_DATE";
  if (to < from) return "REVERSED";
  return to > addDays(addMonths(from, CALENDAR_MAX_MONTHS), -1) ? "TOO_LONG" : null;
}
/**
 * The calendar's items between `from` and `to` (inclusive), oldest first (then kind order, then name). Active licences give an expiry item per term that has a
 * valid-until and no later term, and a renewal reminder (valid-until minus lead time) for the same terms; active duties with a next due date give a due item.
 * licences: [{ id, name, kind, ownerId, unitId, state, leadDays, terms: [{ validFrom, validUntil }] }]; duties: [{ id, name, kind, ownerId, unitId, active, dueOn }].
 * filter: { ownerId?, unitId?, kind? } where kind is a licence kind or a duty kind ("OTHER" is both, so it matches both).
 * Each item: { kind, on, subjectKind, subjectId, name, subjectType }.
 */
export function calendarItems({ licences = [], duties = [] }, from, to, filter = {}) {
  const items = [];
  const keep = (x) =>
    (filter.ownerId === undefined || x.ownerId === filter.ownerId) &&
    (filter.unitId === undefined || x.unitId === filter.unitId) &&
    (filter.kind === undefined || x.kind === filter.kind);
  const inRange = (d) => d >= from && d <= to;
  for (const l of licences) {
    if (l.state !== "ACTIVE" || !keep(l)) continue;
    for (const t of l.terms) {
      if (t.validUntil === null || hasLaterTerm(l.terms, t)) continue;
      const base = { subjectKind: "LICENCE", subjectId: l.id, name: l.name, subjectType: l.kind };
      if (inRange(t.validUntil)) items.push({ kind: "LICENCE_EXPIRY", on: t.validUntil, ...base });
      const remind = renewalReminderOn(t.validUntil, l.leadDays);
      if (inRange(remind)) items.push({ kind: "RENEWAL_REMINDER", on: remind, ...base });
    }
  }
  for (const d of duties) {
    if (!d.active || d.dueOn === null || d.dueOn === undefined || !keep(d)) continue;
    if (inRange(d.dueOn)) items.push({ kind: "DUTY_DUE", on: d.dueOn, subjectKind: "DUTY", subjectId: d.id, name: d.name, subjectType: d.kind });
  }
  const order = (k) => CALENDAR_ITEM_KINDS.indexOf(k);
  return items.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : order(a.kind) - order(b.kind) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)));
}
/** Groups calendar items by hospital month: [{ month: "YYYY-MM", items }] in month order. */
export function groupByMonth(items) {
  const months = [];
  for (const item of items) {
    const month = item.on.slice(0, 7);
    const last = months[months.length - 1];
    if (last && last.month === month) last.items.push(item);
    else months.push({ month, items: [item] });
  }
  return months;
}
