// Training and renewals (Phase 2 slice 31, Hospital HR 6 and 7), pure. Nothing here reads the clock: callers pass `today` (a hospital date,
// YYYY-MM-DD) or `now` (an instant, a Date or an ISO string). The database's SQL (valid_until, the due list, the renewal alerts) mirrors these rules
// exactly and a test proves both agree (a validity ending on 29 February, a certificate expiring in exactly 30 days).
import { addDays, addMonths, daysBetween, isDateOnly } from "./dates.js";

const HOUR = 3_600_000;
const instantMs = (v) => (v instanceof Date ? v.getTime() : new Date(v).getTime());

// ---- Courses
export const COURSE_VALIDITY_MIN_MONTHS = 1;
export const COURSE_VALIDITY_MAX_MONTHS = 120;
export const COURSE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,19}$/;

/**
 * The last valid day of a completion: `completedOn` plus `validityMonths` calendar months, minus one day (so a certificate done on 1 March 2023 for 12
 * months is valid until 29 February 2024). A day missing in the target month becomes that month's last day first (done on 29 Feb 2024, 12 months:
 * 28 Feb 2025, minus a day = 27 Feb 2025), exactly as PostgreSQL's `date + interval 'N months'`. null when the course never expires (validityMonths null).
 */
export function validUntilFor(completedOn, validityMonths) {
  if (!isDateOnly(completedOn)) throw new TypeError("completedOn must be YYYY-MM-DD");
  if (validityMonths === null || validityMonths === undefined) return null;
  if (!Number.isInteger(validityMonths) || validityMonths < COURSE_VALIDITY_MIN_MONTHS || validityMonths > COURSE_VALIDITY_MAX_MONTHS) {
    throw new RangeError("validityMonths must be a whole number from 1 to 120, or null");
  }
  return addDays(addMonths(completedOn, validityMonths), -1);
}

// ---- Due status (TE6)
/** TE6: a certificate counts as expiring when its last valid day is within this many days (30 days left counts). */
export const TRAINING_EXPIRING_DAYS = 30;
export const TRAINING_DUE_STATUSES = Object.freeze(["CURRENT", "EXPIRING", "EXPIRED", "DUE"]);
export const TRAINING_DUE_STATUS_LABELS = Object.freeze({ CURRENT: "Current", EXPIRING: "Expiring soon", EXPIRED: "Expired", DUE: "Not done" });
/** The statuses a Training due list shows (CURRENT is not due). */
export const TRAINING_DUE_LIST_STATUSES = Object.freeze(["DUE", "EXPIRING", "EXPIRED"]);

/**
 * Where one mandatory course stands for one person on `today`. `latestValidUntil` is the last valid day of the person's latest (unvoided) completion of the
 * course: undefined or `hasCompletion === false` means never completed (DUE); null with a completion means it never expires (CURRENT).
 * `valid_until` is the LAST valid day: on that day the certificate is still valid; the next day it is EXPIRED.
 */
export function trainingDueStatus({ hasCompletion, latestValidUntil }, today) {
  if (!isDateOnly(today)) throw new TypeError("today must be YYYY-MM-DD");
  if (!hasCompletion) return "DUE";
  if (latestValidUntil === null || latestValidUntil === undefined) return "CURRENT";
  const left = daysBetween(today, latestValidUntil);
  if (left < 0) return "EXPIRED";
  return left <= TRAINING_EXPIRING_DAYS ? "EXPIRING" : "CURRENT";
}

/** Days from today to the last valid day (negative once expired); null when there is no expiry. */
export function daysLeft(validUntil, today) {
  return validUntil === null || validUntil === undefined ? null : daysBetween(today, validUntil);
}

// ---- Sessions
export const SESSION_STATUSES = Object.freeze(["SCHEDULED", "HELD", "CANCELLED"]);
export const SESSION_STATUS_LABELS = Object.freeze({ SCHEDULED: "Scheduled", HELD: "Held", CANCELLED: "Cancelled" });
export const SESSION_CAPACITY_MIN = 1;
export const SESSION_CAPACITY_MAX = 200;
export const SESSION_MAX_HOURS = 12;
/** SCHEDULED becomes HELD when attendance is recorded, or CANCELLED (before it starts, with a reason). HELD and CANCELLED are final. */
export const SESSION_TRANSITIONS = Object.freeze({ SCHEDULED: Object.freeze(["HELD", "CANCELLED"]), HELD: Object.freeze([]), CANCELLED: Object.freeze([]) });
export const sessionTransitionAllowed = (from, to) => (SESSION_TRANSITIONS[from] ?? []).includes(to);

export const ATTENDANCE_STATES = Object.freeze(["NOT_MARKED", "ATTENDED", "ABSENT"]);
export const ATTENDANCE_STATE_LABELS = Object.freeze({ NOT_MARKED: "Not marked", ATTENDED: "Attended", ABSENT: "Absent" });
/** What a person can be marked (NOT_MARKED is the booked state, never sent). */
export const ATTENDANCE_MARKS = Object.freeze(["ATTENDED", "ABSENT"]);
export const TRAINING_RESULTS = Object.freeze(["PASSED", "FAILED"]);
export const TRAINING_RESULT_LABELS = Object.freeze({ PASSED: "Passed", FAILED: "Failed" });

/** The session's length in whole hours is at most 12 and positive (instants, Date or ISO). */
export function sessionLengthOk(startsAt, endsAt) {
  const span = instantMs(endsAt) - instantMs(startsAt);
  return span > 0 && span <= SESSION_MAX_HOURS * HOUR;
}

/** TE4: attendance may be recorded from the start of the session until this many days after its end. */
export const ATTENDANCE_WINDOW_DAYS = 7;
/** The window as ISO instants { opensAt, closesAt } (closing exactly 7 x 24 hours after the end; both ends inclusive). */
export function attendanceWindow(session) {
  return { opensAt: new Date(instantMs(session.startsAt)).toISOString(), closesAt: new Date(instantMs(session.endsAt) + ATTENDANCE_WINDOW_DAYS * 24 * HOUR).toISOString() };
}
/** Whether attendance may be recorded now: the session is SCHEDULED or HELD and `now` is inside the window. */
export function attendanceOpen(session, now) {
  if (session.status !== "SCHEDULED" && session.status !== "HELD") return false;
  const w = attendanceWindow(session);
  const t = instantMs(now);
  return t >= instantMs(w.opensAt) && t <= instantMs(w.closesAt);
}
/** Booking and removing people: only a SCHEDULED session that has not started. */
export const sessionBookable = (session, now) => session.status === "SCHEDULED" && instantMs(now) < instantMs(session.startsAt);
/** Cancelling: only a SCHEDULED session before it starts. */
export const sessionCancellable = sessionBookable;
export const seatsLeft = (capacity, booked) => Math.max(0, capacity - booked);

/** TE3: ATTENDED with PASSED, or with no result (a course with no assessment), makes a completion; FAILED or ABSENT does not. */
export const attendanceMakesCompletion = (attendance, result) => attendance === "ATTENDED" && result !== "FAILED";

/**
 * Whether a person may be booked on a session: ACTIVE or NOTICE, and a last working date (if any) on or after the session's hospital date.
 * Returns null when bookable, else the reason: "NOT_ACTIVE" or "LEAVES_BEFORE_SESSION".
 */
export function bookingProblem(staff, sessionDate) {
  if (staff.status !== "ACTIVE" && staff.status !== "NOTICE") return "NOT_ACTIVE";
  if (staff.lastWorkingDate && staff.lastWorkingDate < sessionDate) return "LEAVES_BEFORE_SESSION";
  return null;
}

// ---- Renewals (TE7)
export const RENEWAL_KINDS = Object.freeze(["REGISTRATION", "CERTIFICATE"]);
export const RENEWAL_KIND_LABELS = Object.freeze({ REGISTRATION: "Professional registration", CERTIFICATE: "Training certificate" });
/** A registration alerts at 60, 30 and 7 days before its last valid day and when expired; a certificate at 30 days and when expired. */
export const RENEWAL_THRESHOLDS = Object.freeze({ REGISTRATION: Object.freeze(["D60", "D30", "D7", "EXPIRED"]), CERTIFICATE: Object.freeze(["D30", "EXPIRED"]) });
export const ALL_RENEWAL_THRESHOLDS = Object.freeze(["D60", "D30", "D7", "EXPIRED"]);
export const RENEWAL_THRESHOLD_DAYS = Object.freeze({ D60: 60, D30: 30, D7: 7 });
export const RENEWAL_THRESHOLD_LABELS = Object.freeze({ D60: "60 days left", D30: "30 days left", D7: "7 days left", EXPIRED: "Expired" });
/** The Renewals list shows what expires within this many days, or has expired and is not renewed. */
export const RENEWAL_LIST_DAYS = 90;

/** The date a threshold is crossed: `valid_until` minus N days (D60, D30, D7), or the day after `valid_until` (EXPIRED). */
export function thresholdCrossingDate(threshold, validUntil) {
  if (threshold === "EXPIRED") return addDays(validUntil, 1);
  const n = RENEWAL_THRESHOLD_DAYS[threshold];
  if (n === undefined) throw new TypeError("unknown threshold");
  return addDays(validUntil, -n);
}

/** Every threshold of the kind that `today` has reached, least severe first (a registration 6 days from its end has crossed D60, D30 and D7). */
export function thresholdsCrossed(kind, validUntil, today) {
  const list = RENEWAL_THRESHOLDS[kind];
  if (!list) throw new TypeError("unknown kind");
  return list.filter((t) => thresholdCrossingDate(t, validUntil) <= today);
}
/** The most severe threshold reached, or null while no threshold is reached (a registration with 61 or more days left). */
export function currentThreshold(kind, validUntil, today) {
  const crossed = thresholdsCrossed(kind, validUntil, today);
  return crossed.length ? crossed[crossed.length - 1] : null;
}

/**
 * The thresholds the daily job raises on `today`: those crossed and not yet in `alreadyRaised`. With `previousRunDate` (the hospital date of the last
 * run that covered the subject, or null) only thresholds crossed AFTER that date count, so two thresholds crossed since the last run (a missed night)
 * are both raised; with null (the subject was never seen) only the CURRENT threshold is raised and the ones it passed before this slice existed
 * are not back-filled.
 */
export function thresholdsToRaise(kind, validUntil, today, alreadyRaised = [], previousRunDate = null) {
  const crossed = thresholdsCrossed(kind, validUntil, today);
  const fresh = previousRunDate === null ? crossed.slice(-1) : crossed.filter((t) => thresholdCrossingDate(t, validUntil) > previousRunDate);
  return fresh.filter((t) => !alreadyRaised.includes(t));
}

/** An EXPIRED registration alert is a report to the medical superintendent; it waits for an acknowledgement. */
export const alertNeedsAcknowledgement = (kind, threshold) => kind === "REGISTRATION" && threshold === "EXPIRED";
export const ACK_NOTE_MIN = 10;
export const ACK_NOTE_MAX = 300;

/** Plain label of the days left: "Expires in 25 days", "Expires today", "Expired 3 days ago". */
export function daysLeftLabel(days) {
  if (days === null || days === undefined) return "Does not expire";
  if (days === 0) return "Expires today";
  if (days === 1) return "Expires in 1 day";
  if (days > 1) return `Expires in ${days} days`;
  return days === -1 ? "Expired 1 day ago" : `Expired ${-days} days ago`;
}
