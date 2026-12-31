// Nursing handover rules (Phase 2 slice 21, workflows Inpatient care 6), pure and shared. The server decides with them; the
// screens preview with them. Nothing here reads the clock: callers pass `now` (Date or ISO string, UTC). Functions that
// return an instant return an ISO string. Shift keys are { date: "YYYY-MM-DD" (hospital date the shift starts on), shift }
// (shifts.js). DT2 windows and DT4 note fields are data below.
import { addDays, hospitalDate, isDateOnly } from "./dates.js";
import { previousShift, sameShift, shiftBounds, shiftKeyOf, shiftsEndedIn } from "./shifts.js";

const MIN = 60_000;
const HOUR = 3_600_000;

export const HANDOVER_STATUSES = Object.freeze(["DRAFT", "SUBMITTED", "ACCEPTED", "CLOSED"]);
/** The unit's state in words (My ward, the Handover page); `null` status means no handover row yet. */
export const HANDOVER_STATUS_LABELS = Object.freeze({
  DRAFT: "Draft",
  SUBMITTED: "Handed over, waiting for acceptance",
  ACCEPTED: "Accepted",
  CLOSED: "Closed",
});
export const HANDOVER_NOT_STARTED_TEXT = "Not started";
/** H3.6: the only moves (a missing row also moves to CLOSED). */
export const HANDOVER_TRANSITIONS = Object.freeze({ DRAFT: ["SUBMITTED", "CLOSED"], SUBMITTED: ["ACCEPTED", "CLOSED"], ACCEPTED: [], CLOSED: [] });

/** DT2: submit from this long before the shift ends; accept from this long before it ends; addenda until this long after. */
export const SUBMIT_OPENS_MINUTES_BEFORE_END = 60;
export const ACCEPT_OPENS_MINUTES_BEFORE_END = 30;
export const ADDENDUM_WINDOW_HOURS = 48;
/** H4: a handover is flagged this long after its shift ended; flags look back this many days. */
export const FLAG_GRACE_MINUTES = 30;
export const FLAG_LOOKBACK_DAYS = 3;
export const HANDOVER_FLAGS = Object.freeze(["NOT_ACCEPTED", "NOT_HANDED_OVER"]);
export const HANDOVER_FLAG_LABELS = Object.freeze({
  NOT_ACCEPTED: "Handover not accepted by the next shift",
  NOT_HANDED_OVER: "Handover not done",
});

/** DT4: SBAR, only Situation required. */
export const SBAR_FIELDS = Object.freeze(["situation", "background", "assessment", "recommendation"]);
export const SBAR_LABELS = Object.freeze({ situation: "Situation", background: "Background", assessment: "Assessment", recommendation: "Recommendation" });
export const SITUATION_MAX = 500;
export const SBAR_OPTIONAL_MAX = 500;
export const ADDENDUM_MAX = 500;
export const ACCEPT_COMMENT_MAX = 300;
export const CLOSE_REASON_MAX = 300;
export const SAME_NURSE_TEXT = "You wrote this handover. A nurse of the next shift accepts it.";

function ms(value, what = "instant") {
  const t = value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(t)) throw new TypeError(`${what} must be a valid instant`);
  return t;
}
const iso = (t) => new Date(t).toISOString();

// ---- Windows
/** From when the shift's handover may be submitted. */
export const submitOpensAt = (key) => iso(Date.parse(shiftBounds(key).end) - SUBMIT_OPENS_MINUTES_BEFORE_END * MIN);
/** From when a submitted handover may be accepted. */
export const acceptOpensAt = (key) => iso(Date.parse(shiftBounds(key).end) - ACCEPT_OPENS_MINUTES_BEFORE_END * MIN);
/** Until when (inclusive) an addendum may be added. */
export const addendumClosesAt = (key) => iso(Date.parse(shiftBounds(key).end) + ADDENDUM_WINDOW_HOURS * HOUR);
/** When a handover not yet accepted (or not done) starts to be flagged. */
export const flagFromAt = (key) => iso(Date.parse(shiftBounds(key).end) + FLAG_GRACE_MINUTES * MIN);

/** The shifts a nurse may write a handover for at `now`: the shift in progress first, then the previous one (late writing, only while DRAFT or missing). */
export function writableShifts(now) {
  const current = shiftBounds(shiftKeyOf(now));
  return [current, previousShift(current)];
}
export const canWriteShift = (key, now) => writableShifts(now).some((b) => sameShift(b, key));
export const canSubmitAt = (key, now) => ms(now, "now") >= Date.parse(submitOpensAt(key));
export const canAcceptAt = (key, now) => ms(now, "now") >= Date.parse(acceptOpensAt(key));
export const canAddendumAt = (key, now) => ms(now, "now") <= Date.parse(addendumClosesAt(key));

/** Whether the shift has started at `now` (nothing is written or handed over for a shift in the future). */
export const shiftStarted = (key, now) => ms(now, "now") >= Date.parse(shiftBounds(key).start);

// ---- Separation of duties (HIS29 in the database)
/** Why this person may not accept: "SUBMITTER" (they handed it over), "NOTE_AUTHOR" (they wrote a note of it), or null. Ids are staff ids. */
export function acceptRefusal({ staffId, submittedBy, noteAuthorIds }) {
  if (staffId && staffId === submittedBy) return "SUBMITTER";
  if (staffId && (noteAuthorIds ?? []).includes(staffId)) return "NOTE_AUTHOR";
  return null;
}

/** Admission ids with no note yet, in the order given: the beds a submit refuses with handover_incomplete. */
export function missingNotes(admissionIdsInBeds, notedAdmissionIds) {
  const noted = new Set(notedAdmissionIds);
  return admissionIdsInBeds.filter((id) => !noted.has(id));
}

// ---- Flags (H4), computed on read
/**
 * The flag of one unit's shift, or null. `status` is the handover's status or null when there is no row; `hadPatients` is true
 * when the unit had at least one patient in a bed during the shift. `handoverFirstDate` is the setting (YYYY-MM-DD) or null (off).
 *   NOT_ACCEPTED     status SUBMITTED, from 30 minutes after the shift's end (always on);
 *   NOT_HANDED_OVER  hadPatients, status null or DRAFT, from 30 minutes after the end, only for shifts starting on or after
 *                    handoverFirstDate. A shift of a unit with no patients is never flagged.
 * ACCEPTED and CLOSED are never flagged. The flag is on from the +30 minute instant itself.
 */
export function handoverFlag({ key, status, hadPatients, now, handoverFirstDate = null }) {
  if (ms(now, "now") < Date.parse(flagFromAt(key))) return null;
  if (status === "SUBMITTED") return "NOT_ACCEPTED";
  if (status === "ACCEPTED" || status === "CLOSED") return null;
  if (!hadPatients) return null;
  if (!handoverFirstDate || !isDateOnly(handoverFirstDate) || key.date < handoverFirstDate) return null;
  return "NOT_HANDED_OVER";
}

/**
 * The shifts the flags look at, oldest first, each with its bounds: those that ended in the last FLAG_LOOKBACK_DAYS days, up to now.
 * Whether the +30 minute instant has passed is decided per shift by handoverFlag.
 */
export function flagShifts(now) {
  const t = ms(now, "now");
  return shiftsEndedIn(iso(t - FLAG_LOOKBACK_DAYS * 24 * HOUR), iso(t));
}

/** The oldest hospital date a chart's handover section and the oversight list read: today minus 3 days. */
export const lookbackFromDate = (now) => addDays(hospitalDate(new Date(ms(now, "now"))), -FLAG_LOOKBACK_DAYS);

// ---- People
/** Initials of a full name (letters of each word, upper case, at most 5 words); "?" when there is none. Never the name. */
export function initialsOf(fullName) {
  if (typeof fullName !== "string") return "?";
  const out = [];
  for (const word of fullName.trim().split(/\s+/)) {
    const first = Array.from(word).find((c) => /\p{L}/u.test(c));
    if (first) out.push(first.toLocaleUpperCase("en"));
    if (out.length === 5) break;
  }
  return out.length ? out.join("") : "?";
}
