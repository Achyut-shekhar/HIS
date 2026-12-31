// Dates and times as the billing and approvals screens show them. Hospital
// dates (YYYY-MM-DD) are shown as "14 Dec 2026"; instants (ISO strings from
// the API) in hospital time, "14 Dec 2026, 10:05". Pure.
import { HOSPITAL_TIME_ZONE, isDateOnly } from "@his/shared/dates";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "14 Dec 2026" for a YYYY-MM-DD date; "" for anything else. */
export function formatDay(dateOnly) {
  if (!isDateOnly(dateOnly)) return "";
  const [y, m, d] = dateOnly.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

const TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: HOSPITAL_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "14 Dec 2026, 10:05" (hospital time) for an ISO instant; "" when it is not one. */
export function formatInstant(iso) {
  const t = typeof iso === "string" ? new Date(iso) : null;
  if (!t || Number.isNaN(t.getTime())) return "";
  const parts = Object.fromEntries(TIME.formatToParts(t).map((p) => [p.type, p.value]));
  return `${formatDay(`${parts.year}-${parts.month}-${parts.day}`)}, ${parts.hour}:${parts.minute}`;
}

/** "10:05" (hospital time, 24-hour) for an ISO instant; "" when it is not one. For lists of today. */
export function formatTime(iso) {
  const t = typeof iso === "string" ? new Date(iso) : null;
  if (!t || Number.isNaN(t.getTime())) return "";
  const parts = Object.fromEntries(TIME.formatToParts(t).map((p) => [p.type, p.value]));
  return `${parts.hour}:${parts.minute}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** How long ago `iso` was at `now`: "just now", "5 minutes", "3 hours", "2 days". */
export function ageText(iso, now = new Date()) {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const ms = Math.max(0, now.getTime() - t);
  if (ms < MINUTE) return "just now";
  if (ms < HOUR) return plural(Math.floor(ms / MINUTE), "minute");
  if (ms < DAY) return plural(Math.floor(ms / HOUR), "hour");
  return plural(Math.floor(ms / DAY), "day");
}
