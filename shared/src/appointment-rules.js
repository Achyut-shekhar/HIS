// Pure rules of the appointments slice (Front office step 1), shared by the API
// and the screens. Times are hospital-local "HH:MM" strings; dates are
// "YYYY-MM-DD" strings; an instant is a Date. Nothing here reads the clock:
// callers pass `now` or `today` (hospitalDate(now)).
import { addDays, daysBetween, hospitalDate, isDateOnly, startOfHospitalDay } from "./dates.js";

export const APPOINTMENT_HORIZON_DAYS = 30;
export const MIN_SLOT_MINUTES = 5;
export const MAX_SLOT_MINUTES = 60;
export const MIN_PER_SLOT = 1;
export const MAX_PER_SLOT = 10;
export const MINE_MAX_DAYS = 31;
export const SEARCH_BACK_DAYS = 30;

export const APPOINTMENT_SOURCES = Object.freeze(["PHONE", "COUNTER", "FOLLOW_UP", "REFERRAL"]);
export const APPOINTMENT_STATUSES = Object.freeze(["BOOKED", "CHECKED_IN", "CANCELLED"]);
export const CANCEL_REASON_KINDS = Object.freeze(["PATIENT_ASKED", "DOCTOR_UNAVAILABLE", "BOOKED_IN_ERROR", "RESCHEDULED"]);
export const REMINDER_OUTCOMES = Object.freeze(["REACHED", "NO_ANSWER", "WRONG_NUMBER", "WILL_NOT_COME"]);
export const APPOINTMENT_DAY_STATES = Object.freeze(["UPCOMING", "TODAY", "DID_NOT_COME"]);

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** True for "HH:MM" on a 24-hour clock ("24:00" is not a time). */
export function isTime(value) {
  return typeof value === "string" && TIME.test(value);
}

/** Minutes since midnight for "HH:MM", or null when it is not a time. */
export function parseTime(value) {
  const m = typeof value === "string" ? value.match(TIME) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** "HH:MM" for minutes since midnight (0..1439). */
export function formatTime(minutes) {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1439) throw new RangeError("minutes out of the day");
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** -1, 0 or 1 comparing two "HH:MM" times (both must be valid). */
export function compareTimes(a, b) {
  const x = parseTime(a);
  const y = parseTime(b);
  if (x === null || y === null) throw new TypeError("expected HH:MM times");
  return Math.sign(x - y);
}

/** ISO weekday of a YYYY-MM-DD date: 1 = Monday .. 7 = Sunday (never 0). */
export function isoWeekday(dateOnly) {
  if (!isDateOnly(dateOnly)) throw new TypeError("expected a real YYYY-MM-DD date");
  const [y, m, d] = dateOnly.split("-").map(Number);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return js === 0 ? 7 : js;
}

/**
 * Why a session's shape is wrong, or null: { start, end, slotMinutes, perSlot }.
 * start < end on one day, length 5..60 minutes dividing (end - start), 1..10 per slot.
 */
export function sessionShapeProblem({ start, end, slotMinutes, perSlot }) {
  const s = parseTime(start);
  const e = parseTime(end);
  if (s === null || e === null) return "TIME";
  if (e <= s) return "END_BEFORE_START";
  if (!Number.isInteger(slotMinutes) || slotMinutes < MIN_SLOT_MINUTES || slotMinutes > MAX_SLOT_MINUTES) return "SLOT_LENGTH";
  if ((e - s) % slotMinutes !== 0) return "SLOT_NOT_DIVIDING";
  if (!Number.isInteger(perSlot) || perSlot < MIN_PER_SLOT || perSlot > MAX_PER_SLOT) return "PER_SLOT";
  return null;
}

/** A session { weekday, validFrom, validTo|null } applies on a date. */
export function sessionValidOn(session, date) {
  return (
    isoWeekday(date) === session.weekday &&
    session.validFrom <= date &&
    (session.validTo === null || session.validTo === undefined || date <= session.validTo)
  );
}

function ranges(u) {
  return [u.from === null || u.from === undefined ? 0 : parseTime(u.from), u.to === null || u.to === undefined ? 1440 : parseTime(u.to)];
}

/** Unavailability { date, from|null, to|null, withdrawnAt? } in force on a date covers [startMin, endMin). */
export function unavailableCovers(unavailable, date, startMin, endMin) {
  return unavailable.some((u) => {
    if (u.date !== date || u.withdrawnAt) return false;
    const [from, to] = ranges(u);
    return startMin < to && from < endMin; // overlap of half-open ranges
  });
}

/**
 * The slots one doctor offers on a date. `sessions`: [{ id, weekday, start, end, slotMinutes,
 * perSlot, validFrom, validTo|null }] of that doctor; `unavailable`: [{ date, from, to, withdrawnAt? }].
 * A slot overlapping an unavailability in force is left out. Sorted by start.
 * Returns [{ sessionId, start, end, slotMinutes, capacity }].
 */
export function slotsForDay({ sessions, unavailable = [], date }) {
  const out = [];
  for (const s of sessions) {
    if (!sessionValidOn(s, date)) continue;
    const from = parseTime(s.start);
    const to = parseTime(s.end);
    for (let t = from; t + s.slotMinutes <= to; t += s.slotMinutes) {
      if (unavailableCovers(unavailable, date, t, t + s.slotMinutes)) continue;
      out.push({ sessionId: s.id, start: formatTime(t), end: formatTime(t + s.slotMinutes), slotMinutes: s.slotMinutes, capacity: s.perSlot });
    }
  }
  return out.sort((a, b) => compareTimes(a.start, b.start));
}

/** The instant a slot ends: its date at `end` ("HH:MM") hospital time. */
export function slotEndInstant(date, end) {
  const m = parseTime(end);
  if (m === null) throw new TypeError("expected an HH:MM time");
  return new Date(startOfHospitalDay(date).getTime() + m * 60_000);
}

/** A slot can be booked until its end: at exactly its end instant it can no longer. */
export function slotBookableAt(date, end, now) {
  return now.getTime() < slotEndInstant(date, end).getTime();
}

/** The last bookable date: today + APPOINTMENT_HORIZON_DAYS. */
export function horizonEnd(today) {
  return addDays(today, APPOINTMENT_HORIZON_DAYS);
}

/** True when the date is from today to today + 30 days. */
export function withinHorizon(date, today) {
  return isDateOnly(date) && date >= today && date <= horizonEnd(today);
}

/** UPCOMING (after today), TODAY, or DID_NOT_COME (before today). Computed, never stored; meaningful for BOOKED. */
export function appointmentDayState(date, today) {
  if (date > today) return "UPCOMING";
  return date === today ? "TODAY" : "DID_NOT_COME";
}

/**
 * A BOOKED appointment { status, date, slotStart } of today or later is "to rebook"
 * when no slot starting at its time is offered any more on its date (its session
 * ended before the date, or an unavailability in force covers it). Rows of other
 * statuses and past dates are never to rebook.
 */
export function appointmentToRebook(appt, { sessions, unavailable = [] }, today) {
  if (appt.status !== "BOOKED" || appt.date < today) return false;
  return !slotsForDay({ sessions, unavailable, date: appt.date }).some((s) => s.start === appt.slotStart);
}

/** The visit type a check-in preselects: Follow-up for a follow-up booking, else New. */
export function defaultVisitType(source) {
  return source === "FOLLOW_UP" ? "FOLLOW_UP" : "NEW";
}

/** The hospital date of an instant, re-exported for callers of these rules. */
export const todayAt = (now) => hospitalDate(now);

/** Whole days from today to a date (negative when past). */
export const daysFromToday = (date, today) => daysBetween(today, date);
