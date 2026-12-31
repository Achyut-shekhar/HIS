// Nursing shifts (slice 20 decision MD3, shared with slice 21 handover), pure. MORNING 08:00-14:00, EVENING 14:00-20:00,
// NIGHT 20:00-08:00 hospital time; a night shift belongs to the date it starts. Nothing here reads the clock: callers pass
// `now`. Instants are Date objects or ISO strings (UTC); every function that returns an instant returns an ISO string.
// A shift key is { date: "YYYY-MM-DD" (the hospital date the shift STARTS on), shift: "MORNING" | "EVENING" | "NIGHT" };
// shift bounds are { date, shift, start, end } (ISO; start inclusive, end exclusive). medication-rules.js re-exports the
// slice 20 names unchanged.
import { addDays, hospitalDate, isDateOnly, startOfHospitalDay } from "./dates.js";

const MIN = 60_000;

export const SHIFTS = Object.freeze(["MORNING", "EVENING", "NIGHT"]);
export const SHIFT_LABELS = Object.freeze({ MORNING: "Morning (08:00 to 14:00)", EVENING: "Afternoon and evening (14:00 to 20:00)", NIGHT: "Night (20:00 to 08:00)" });
/** MD3: shift starts, hospital time, in minutes after midnight. */
export const SHIFT_STARTS_MINUTES = Object.freeze({ MORNING: 8 * 60, EVENING: 14 * 60, NIGHT: 20 * 60 });

function ms(value, what = "instant") {
  const t = value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(t)) throw new TypeError(`${what} must be a valid instant`);
  return t;
}
const iso = (t) => new Date(t).toISOString();

/**
 * The shift an instant falls in: { shift, start, end } (ISO; start inclusive, end exclusive). A night shift started before
 * midnight belongs to its start day.
 */
export function shiftOf(instant) {
  const t = ms(instant);
  const date = hospitalDate(new Date(t));
  const sod = startOfHospitalDay(date).getTime();
  const sodAt = (d, minutes) => startOfHospitalDay(d).getTime() + minutes * MIN;
  const rel = (t - sod) / MIN;
  const { MORNING, EVENING, NIGHT } = SHIFT_STARTS_MINUTES;
  if (rel < MORNING) return { shift: "NIGHT", start: iso(sodAt(addDays(date, -1), NIGHT)), end: iso(sod + MORNING * MIN) };
  if (rel < EVENING) return { shift: "MORNING", start: iso(sod + MORNING * MIN), end: iso(sod + EVENING * MIN) };
  if (rel < NIGHT) return { shift: "EVENING", start: iso(sod + EVENING * MIN), end: iso(sod + NIGHT * MIN) };
  return { shift: "NIGHT", start: iso(sod + NIGHT * MIN), end: iso(sodAt(addDays(date, 1), MORNING)) };
}

/** The key { date, shift } of the shift an instant falls in (date = the hospital date the shift starts on). */
export function shiftKeyOf(instant) {
  const { shift, start } = shiftOf(instant);
  return { date: hospitalDate(new Date(start)), shift };
}

/** The bounds { date, shift, start, end } of a shift key. TypeError for a malformed key. */
export function shiftBounds(key) {
  if (!key || !isDateOnly(key.date) || !SHIFTS.includes(key.shift)) throw new TypeError("expected a shift key { date, shift }");
  const start = startOfHospitalDay(key.date).getTime() + SHIFT_STARTS_MINUTES[key.shift] * MIN;
  // The shift containing the start instant has the same bounds (a shift never straddles a different key).
  const { end } = shiftOf(iso(start));
  return { date: key.date, shift: key.shift, start: iso(start), end };
}

/** The shift just before a shift key, with its bounds. */
export function previousShift(key) {
  const { start } = shiftBounds(key);
  return boundsOfInstant(Date.parse(start) - 1);
}
/** The shift just after a shift key, with its bounds. */
export function nextShift(key) {
  const { end } = shiftBounds(key);
  return boundsOfInstant(Date.parse(end));
}
function boundsOfInstant(t) {
  const k = shiftKeyOf(iso(t));
  return shiftBounds(k);
}

/** Two shift keys are the same shift. */
export const sameShift = (a, b) => !!a && !!b && a.date === b.date && a.shift === b.shift;

/** The shifts whose END falls in (from, to] (from exclusive, to inclusive), oldest first, each with its bounds. */
export function shiftsEndedIn(from, to) {
  const lo = ms(from, "from");
  const hi = ms(to, "to");
  const out = [];
  if (hi <= lo) return out;
  // The shift ending at or just after lo+1ms, then walk forward.
  let b = boundsOfInstant(lo);
  if (Date.parse(b.end) <= lo) b = nextShift(b);
  while (Date.parse(b.end) <= hi) {
    out.push(b);
    b = nextShift(b);
    if (out.length > 10_000) throw new RangeError("window too long");
  }
  return out;
}
