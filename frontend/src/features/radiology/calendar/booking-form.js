// The booking form's rules. Pure.
//
// - A booking is a hospital date and a time of day (HH:MM, hospital time). The
//   request carries the instant (UTC, with its zone), never a typed string.
// - The slot length comes from the study; the server checks the hours (08:00 to
//   20:00 for the start), the 30-day window and double booking. The same rules
//   (shared/radiology-rules.js) give words before sending.
// - A study can go only on a machine of its modality.
import { addDays, hospitalDate, isDateOnly, startOfHospitalDay } from "@his/shared/dates";
import { BOOKING_DAYS_AHEAD, checkBookingTime } from "@his/shared/contracts/radiology";
import { formatInstant } from "../../../shared/when.js";

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The instant (ISO, UTC) of `time` ("HH:MM", hospital time) on `date` (YYYY-MM-DD); null when either is not valid. */
export function startsAtFrom(date, time) {
  const m = typeof time === "string" ? time.match(HHMM) : null;
  if (!isDateOnly(date) || !m) return null;
  return new Date(startOfHospitalDay(date).getTime() + (Number(m[1]) * 60 + Number(m[2])) * 60_000).toISOString();
}

/** "10:20" (hospital time) of an instant, for a time box. */
export function timeOf(instant) {
  const t = formatInstant(instant);
  return t ? t.slice(-5) : "";
}

const REASON_WORDS = Object.freeze({
  bad_time: "Enter a valid time",
  in_the_past: "That day has already passed",
  too_far: `Bookings are open for the next ${BOOKING_DAYS_AHEAD} days only`,
  outside_hours: "Studies start between 08:00 and 20:00",
  crosses_midnight: "A study cannot run past midnight",
});

/** What is wrong with a booking form, as { field: words }; {} when it can be sent. `now` is a Date. */
export function bookingProblems({ orderItemId, machineId, date, time, slotMinutes }, now = new Date()) {
  const out = {};
  if (!orderItemId) out.orderItemId = "Choose the study";
  if (!machineId) out.machineId = "Choose the machine";
  if (!isDateOnly(date)) out.date = "Choose the date";
  const startsAt = startsAtFrom(date, time);
  if (!startsAt) out.time = "Enter the time as HH:MM";
  else if (isDateOnly(date) && Number.isInteger(slotMinutes)) {
    const check = checkBookingTime(new Date(startsAt), slotMinutes, now);
    if (!check.ok) out[check.reason === "in_the_past" || check.reason === "too_far" ? "date" : "time"] = REASON_WORDS[check.reason] ?? REASON_WORDS.bad_time;
  }
  return out;
}

/** The request body of a booking (no price, no accession number: the server decides). */
export const bookBody = ({ orderItemId, machineId, date, time }) => ({ orderItemId, machineId, startsAt: startsAtFrom(date, time) });
export const rescheduleBody = ({ version, machineId, date, time }) => ({ version, machineId, startsAt: startsAtFrom(date, time) });

/** The machines a study can go on: active ones of its modality, by name. */
export const machinesFor = (machines, modality) => (machines ?? []).filter((m) => m.active && !m.outOfServiceSince && m.modality === modality).sort((a, b) => a.name.localeCompare(b.name));

/** The calendar days a booking can be made on: today up to the window's last day. */
export function bookingWindow(now = new Date()) {
  const today = hospitalDate(now);
  return { min: today, max: addDays(today, BOOKING_DAYS_AHEAD) };
}

/** The first free interval of `free` ([{ startsAt, endsAt }] ISO) that holds `minutes`, as its start; null when none. */
export function firstFit(free, minutes) {
  const hit = (free ?? []).find((f) => Date.parse(f.endsAt) - Date.parse(f.startsAt) >= minutes * 60_000);
  return hit ? hit.startsAt : null;
}

/** The cancel / downtime reason: tidied, with the same length the API takes (min..200). */
export function reasonProblem(reason, min = 5) {
  const r = String(reason ?? "").trim().replace(/\s+/g, " ");
  if (r.length < min) return `Write the reason (at least ${min} characters)`;
  if (r.length > 200) return "Use at most 200 characters";
  return null;
}
export const tidyReason = (reason) => String(reason ?? "").trim().replace(/\s+/g, " ");
