// Radiology rules shared by the API (which decides) and the web app (which shows
// the same words), written once (Phase 1 slice 12,
// docs/decisions/0016-radiology.md, R2-R8). Pure: no clock (callers pass
// `now`), no I/O. Booking hours are hospital time (Asia/Kolkata); instants are
// Date or ISO strings with a zone. Creatinine values are decimal STRINGS.
import { addDays, daysBetween, hospitalDate, isDateOnly, startOfHospitalDay } from "./dates.js";
import { CRITICAL_ESCALATION_MINUTES, isCriticalOverdue, minutesOpen, toScaled } from "./lab-rules.js";

export { CRITICAL_ESCALATION_MINUTES, isCriticalOverdue, minutesOpen };

export const MODALITIES = Object.freeze(["XRAY", "ULTRASOUND", "CT", "MRI"]);
export const MODALITY_LABELS = Object.freeze({ XRAY: "X-ray", ULTRASOUND: "Ultrasound", CT: "CT", MRI: "MRI" });
/** A booking and its study are one row: BOOKED -> CHECKED_IN -> STARTED -> FINISHED; CANCELLED only before start; NO_SHOW after the end time. */
export const BOOKING_STATUSES = Object.freeze(["BOOKED", "CHECKED_IN", "STARTED", "FINISHED", "CANCELLED", "NO_SHOW"]);
export const STUDY_STATUSES = BOOKING_STATUSES;
/** Allowed status moves (the database guards the same graph). */
export const BOOKING_TRANSITIONS = Object.freeze({
  BOOKED: Object.freeze(["CHECKED_IN", "CANCELLED", "NO_SHOW"]),
  CHECKED_IN: Object.freeze(["STARTED", "CANCELLED", "NO_SHOW"]),
  STARTED: Object.freeze(["FINISHED"]),
  FINISHED: Object.freeze([]),
  CANCELLED: Object.freeze([]),
  NO_SHOW: Object.freeze([]),
});
/** The "to book" list's item state; CONTRAST_CHECK is shown only (bookable, but Start will need creatinine and consent). */
export const TO_BOOK_STATES = Object.freeze(["READY", "WAITING_FOR_PAYMENT", "CONTRAST_CHECK"]);
export const REPORTING_TABS = Object.freeze(["to_report", "drafts", "released"]);
/** Contrast kidney check outcomes (R3). */
export const CONTRAST_CHECK_STATUSES = Object.freeze(["OK", "NO_CREATININE", "CREATININE_HIGH"]);
/** The doctor's words for each ordered imaging study (R8). BOOKED text is built with bookedText(). */
export const IMAGING_STATUS_WORDS = Object.freeze([
  "WAITING_FOR_PAYMENT",
  "TO_BE_BOOKED",
  "BOOKED",
  "CHECKED_IN",
  "IN_PROGRESS",
  "DONE_REPORT_PENDING",
  "REPORT_READY",
  "AMENDED",
  "CANCELLED",
]);
export const IMAGING_STATUS_TEXT = Object.freeze({
  WAITING_FOR_PAYMENT: "Waiting for payment",
  TO_BE_BOOKED: "To be booked",
  BOOKED: "Booked",
  CHECKED_IN: "Checked in",
  IN_PROGRESS: "In progress",
  DONE_REPORT_PENDING: "Done, report pending",
  REPORT_READY: "Report ready",
  AMENDED: "Amended",
  CANCELLED: "Cancelled",
});
export const CONTRAST_STATUS_TEXT = Object.freeze({
  OK: "Kidney function checked",
  NO_CREATININE: "No creatinine in the last 30 days: order kidney function tests first",
  CREATININE_HIGH: "Creatinine above the limit: contrast cannot be given",
});
/** Report section headings, in print order after the impression. */
export const REPORT_SECTIONS = Object.freeze(["impression", "findings", "technique"]);

// Provisional constants (spec open items 2 and 4).
export const BOOKING_OPEN_HOUR = 8;
export const BOOKING_CLOSE_HOUR = 20;
export const BOOKING_DAYS_AHEAD = 30;
export const CONTRAST_CREATININE_DAYS = 30;
export const CONTRAST_CREATININE_MAX = "1.5"; // mg/dL, inclusive
export const DEFAULT_SLOT_MINUTES = Object.freeze({ XRAY: 10, ULTRASOUND: 20, CT: 20, MRI: 40 });
export const MIN_SLOT_MINUTES = 5;
export const MAX_SLOT_MINUTES = 240;
export const MIN_CLINICAL_QUESTION = 5;
export const MAX_CLINICAL_QUESTION = 500;
export const MAX_CALENDAR_MACHINES = 20;
export const MAX_DOWNTIME_DAYS = 30;
export const MAX_REPORT_TECHNIQUE = 1000;
export const MAX_REPORT_FINDINGS = 8000;
export const MAX_REPORT_IMPRESSION = 2000;
export const ACCESSION_PATTERN = /^RD-\d{4}-\d{6}$/;
export const MACHINE_CODE_PATTERN = /^[A-Z][A-Z0-9-]{1,11}$/;
export const PACS_PLACEHOLDER = "{accession}";

const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;
const ms = (instant) => new Date(instant).getTime();

/** The instant `minutes` after `startsAt`. */
export function slotEnd(startsAt, minutes) {
  return new Date(ms(startsAt) + minutes * MIN_MS);
}

/**
 * A booking's time against the rules: start inside 08:00 (inclusive) to 20:00 (exclusive) hospital time, its day
 * from today to today + 30 days, and the slot ending on the same hospital day (a booking never crosses midnight; with slots of at most 240 minutes and starts before 20:00 this is a backstop).
 * The slot may end after 20:00 when it starts before it. Returns { ok: true, endsAt } or { ok: false, reason }
 * with reason "bad_time" | "in_the_past" | "too_far" | "outside_hours" | "crosses_midnight".
 * "in_the_past" means an earlier day than today; a start earlier today is allowed (walk-ins, desk catch-up).
 */
export function checkBookingTime(startsAt, slotMinutes, now) {
  const start = ms(startsAt);
  if (Number.isNaN(start) || !Number.isInteger(slotMinutes) || slotMinutes < MIN_SLOT_MINUTES || slotMinutes > MAX_SLOT_MINUTES) return { ok: false, reason: "bad_time" };
  const day = hospitalDate(new Date(start));
  const today = hospitalDate(new Date(now));
  if (day < today) return { ok: false, reason: "in_the_past" };
  if (day > addDays(today, BOOKING_DAYS_AHEAD)) return { ok: false, reason: "too_far" };
  const dayStart = startOfHospitalDay(day).getTime();
  const into = start - dayStart;
  if (into < BOOKING_OPEN_HOUR * HOUR_MS || into >= BOOKING_CLOSE_HOUR * HOUR_MS) return { ok: false, reason: "outside_hours" };
  const endsAt = slotEnd(start, slotMinutes);
  if (hospitalDate(new Date(endsAt.getTime() - 1)) !== day) return { ok: false, reason: "crosses_midnight" };
  return { ok: true, endsAt };
}

/** The booking hours of a hospital date as instants: { opensAt, closesAt }. */
export function bookingHours(dateOnly) {
  const s = startOfHospitalDay(dateOnly).getTime();
  return { opensAt: new Date(s + BOOKING_OPEN_HOUR * HOUR_MS), closesAt: new Date(s + BOOKING_CLOSE_HOUR * HOUR_MS) };
}

/**
 * Free time of one machine on a hospital date, inside booking hours: `busy` is [{ startsAt, endsAt }]
 * (bookings and downtime, any order, may overlap). Returns [{ startsAt, endsAt }] as Dates, longest gaps kept whole.
 */
export function freeIntervals(dateOnly, busy) {
  const { opensAt, closesAt } = bookingHours(dateOnly);
  const spans = busy
    .map((b) => [ms(b.startsAt), ms(b.endsAt)])
    .filter(([a, b]) => b > opensAt.getTime() && a < closesAt.getTime())
    .sort((x, y) => x[0] - y[0]);
  const free = [];
  let cursor = opensAt.getTime();
  for (const [a, b] of spans) {
    if (a > cursor) free.push({ startsAt: new Date(cursor), endsAt: new Date(a) });
    cursor = Math.max(cursor, b);
  }
  if (cursor < closesAt.getTime()) free.push({ startsAt: new Date(cursor), endsAt: closesAt });
  return free;
}

/** True when [aStart, aEnd) and [bStart, bEnd) share time (the database's exclusion rule, half-open). */
export const rangesOverlap = (aStart, aEnd, bStart, bEnd) => ms(aStart) < ms(bEnd) && ms(bStart) < ms(aEnd);

/**
 * The contrast kidney rule (R3): the latest released serum creatinine, { value: "1.2", at: instant of its
 * release or collection } or null, must be within 30 hospital days of `now` and at most 1.5 mg/dL.
 * Returns { status: CONTRAST_CHECK_STATUSES, ok, daysAgo }. A creatinine dated in the future, or a value that
 * is not a decimal, counts as none.
 */
export function contrastKidneyCheck(creatinine, now) {
  const value = creatinine ? toScaled(creatinine.value) : null;
  if (value === null || !creatinine.at) return { status: "NO_CREATININE", ok: false, daysAgo: null };
  const daysAgo = daysBetween(hospitalDate(new Date(creatinine.at)), hospitalDate(new Date(now)));
  if (daysAgo < 0 || daysAgo > CONTRAST_CREATININE_DAYS) return { status: "NO_CREATININE", ok: false, daysAgo: null };
  if (value > toScaled(CONTRAST_CREATININE_MAX)) return { status: "CREATININE_HIGH", ok: false, daysAgo };
  return { status: "OK", ok: true, daysAgo };
}

/** "Booked for 18 Dec, 10:20 (CT scanner)" from the booking's start (hospital time) and the machine's name. */
export function bookedText(startsAt, machineName) {
  const d = new Date(ms(startsAt) + 330 * MIN_MS); // Asia/Kolkata has no daylight saving: a fixed +05:30
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `Booked for ${d.getUTCDate()} ${months[d.getUTCMonth()]}, ${hh}:${mm} (${machineName})`;
}

/** True when a status move is allowed. */
export const canMoveBooking = (from, to) => (BOOKING_TRANSITIONS[from] ?? []).includes(to);

/** Whole days between two hospital dates, re-exported for the windows the screens show. */
export { isDateOnly };

// ---- PACS viewer link (R8). The template comes from PACS_VIEWER_URL_TEMPLATE, checked at start-up.
/** True for an https URL (no embedded credentials) that contains {accession}. */
export function isPacsTemplate(template) {
  if (typeof template !== "string" || !template.includes(PACS_PLACEHOLDER) || template.length > 500) return false;
  try {
    const u = new URL(template.split(PACS_PLACEHOLDER).join("RD-2627-000001"));
    // The placeholder belongs in the path or query, never in the host (it would let the accession pick the server).
    return u.protocol === "https:" && u.username === "" && u.password === "" && u.hostname !== "" && !u.hostname.includes("rd-2627");
  } catch {
    return false;
  }
}

/** The viewer link for an accession number (URL-encoded); null when the template is not valid or the accession is malformed. */
export function pacsViewerUrl(template, accession) {
  if (!isPacsTemplate(template) || typeof accession !== "string" || !ACCESSION_PATTERN.test(accession)) return null;
  return template.split(PACS_PLACEHOLDER).join(encodeURIComponent(accession));
}
