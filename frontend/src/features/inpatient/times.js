// Hospital time for the one form field that asks for a time (the consent's "signed at"). The hospital is on
// Asia/Kolkata all year (+05:30, no daylight saving), so a typed local time becomes an instant with that offset.
const IST_MS = 5.5 * 60 * 60 * 1000;

/** "2026-12-18T10:05": the hospital's local time now, for a datetime-local field. */
export const hospitalLocalNow = (now = new Date()) => new Date(now.getTime() + IST_MS).toISOString().slice(0, 16);

/** A datetime-local value in hospital time as an ISO instant with its offset; "" for anything else. */
export const localToInstant = (value) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00+05:30` : "");
