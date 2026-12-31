// The times typed on the insurance forms. The hospital works in Asia/Kolkata (UTC+5:30, no daylight saving): a time typed in a datetime-local box is a
// hospital time, sent as an instant with that offset. A step time may be up to 7 days back, never ahead (the server checks again). Pure.
import { HOSPITAL_TIME_ZONE } from "@his/shared/dates";

const PARTS = new Intl.DateTimeFormat("en-GB", { timeZone: HOSPITAL_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const OFFSET = "+05:30";
const TEXT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** "2026-12-17T10:30" (hospital time) for an instant: what a datetime-local box starts with. */
export function hospitalTimeText(instant = new Date()) {
  const p = Object.fromEntries(PARTS.formatToParts(instant).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
/** "2026-12-17" (the hospital's date) for an instant. */
export const hospitalDateText = (instant = new Date()) => hospitalTimeText(instant).slice(0, 10);

/** The instant (ISO string with the hospital offset) for a datetime-local text, or null when it is not a real time. */
export function instantFromText(text) {
  if (typeof text !== "string" || !TEXT.test(text)) return null;
  const iso = `${text}:00${OFFSET}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/** The hospital date (YYYY-MM-DD) of an ISO instant string. */
export const hospitalDateOf = (iso) => hospitalDateText(new Date(iso));
