// Small pure helpers of the roster screens (slice 30): the grid's day headings, shift codes and the text of a shift. Dates are YYYY-MM-DD hospital dates.
import { shiftWords } from "../words.js";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const SHIFT_CODES = Object.freeze({ MORNING: "M", EVENING: "E", NIGHT: "N", GENERAL: "G" });

/** "Mon 22" for the grid heading of day number `index` (0 = Monday) of a week starting on `date`. */
export const dayHeading = (date, index) => `${DAYS[index]} ${Number(date.slice(8))}`;
/** "Mon 22 Dec" for a date inside the week starting `weekStart` (the date's position is found by counting from the Monday). */
export function dayName(weekStart, date) {
  const index = Math.round((Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8)) - Date.UTC(+weekStart.slice(0, 4), +weekStart.slice(5, 7) - 1, +weekStart.slice(8))) / 86_400_000);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${DAYS[((index % 7) + 7) % 7]} ${Number(date.slice(8))} ${months[Number(date.slice(5, 7)) - 1]}`;
}
/** "Morning" from "Morning (08:00 to 14:00)": the shift's plain name without its hours. */
export const shiftName = (shift) => shiftWords(shift).replace(/\s*\(.*\)$/, "");
