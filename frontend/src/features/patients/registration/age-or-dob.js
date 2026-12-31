// The one "age or date of birth" field. Front-office staff type what the
// patient says: an age ("34", "34y", "8m", "15d", "1y6m") or a date of birth,
// day first ("12/05/1990", "12-05-1990", "12.05.1990", "12051990").
// parseAgeOrDob turns it into the contract's `birth` input (AGE or DATE) and a
// reading to show under the field, or a message. Pure: `today` is the
// hospital date (YYYY-MM-DD).
//
// Refused: two-digit years (19 or 20?), dates that do not exist (31/02/1990),
// future dates, dates before 1900, ages over 120, and month or day counts the
// contract does not take (write 1y6m, not 18m).
import { ageOn, birthDateFromAge, isDateOnly } from "@his/shared/dates";
import { MAX_AGE_YEARS } from "@his/shared/patient-rules";
import { formatDate, formatMonthYear, SEPARATOR } from "../format.js";

export const EARLIEST_BIRTH_DATE = "1900-01-01";
export const AGE_OR_DOB_EXAMPLES = "34, 8m, 15d, 1y6m or 12/05/1990";

const fail = (message) => Object.freeze({ ok: false, message });

const DATE_SEPARATED = /^(\d{1,2})([/.-])(\d{1,2})\2(\d+)$/;
const DATE_COMPACT = /^(\d{2})(\d{2})(\d{4})$/;
const YEARS_ONLY = /^\d{1,3}$/;
const AGE_PARTS = /^(?:(\d{1,3})y)?(?:(\d{1,3})m)?(?:(\d{1,3})d)?$/;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "34 years", "1 year 6 months", "8 months", "15 days". */
export function ageWords({ years = 0, months = 0, days = 0 }) {
  const parts = [];
  if (years) parts.push(plural(years, "year"));
  if (months) parts.push(plural(months, "month"));
  if (days) parts.push(plural(days, "day"));
  return parts.join(" ") || "0 days";
}

function fromAge(years, months, days, today) {
  if (years > MAX_AGE_YEARS) return fail(`Years must be from 0 to ${MAX_AGE_YEARS}`);
  if (months > 11) return fail("Months must be from 0 to 11: write 1y6m for a year and a half");
  if (days > 30) return fail("Days must be from 0 to 30: write 1m10d for 40 days");
  if (years + months + days === 0) return fail("For a newborn, enter the date of birth");
  const born = birthDateFromAge(today, { years, months, days });
  const about = years === 0 && months === 0 ? formatDate(born) : formatMonthYear(born);
  return Object.freeze({
    ok: true,
    birth: Object.freeze({ kind: "AGE", years, months, days }),
    birthDate: born,
    estimated: true,
    reading: `${ageWords({ years, months, days })}${SEPARATOR}born about ${about} (estimated)`,
  });
}

function fromDate(day, month, year, today) {
  if (year.length !== 4) return fail("Write the year with 4 digits, for example 12/05/1990");
  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (!isDateOnly(date)) return fail("This date does not exist: check the day and the month");
  if (date > today) return fail("Date of birth cannot be in the future");
  if (date < EARLIEST_BIRTH_DATE) return fail("Check the year: the date of birth is before 1900");
  const age = ageOn(date, today);
  if (age.years > MAX_AGE_YEARS) return fail(`Check the date of birth: the age would be over ${MAX_AGE_YEARS} years`);
  return Object.freeze({
    ok: true,
    birth: Object.freeze({ kind: "DATE", date }),
    birthDate: date,
    estimated: false,
    reading: `${formatDate(date)}${SEPARATOR}${ageWords(age.years > 0 ? { years: age.years } : age)}`,
  });
}

/**
 * Reads the field: { ok: true, birth, birthDate, estimated, reading } or
 * { ok: false, message } (with empty: true when nothing was typed).
 */
export function parseAgeOrDob(text, today) {
  if (!isDateOnly(today)) throw new TypeError("parseAgeOrDob needs today as YYYY-MM-DD");
  const compact = String(text ?? "").toLowerCase().replace(/\s+/g, "");
  if (compact === "") return Object.freeze({ ok: false, empty: true, message: "Enter the age or the date of birth" });

  let m = compact.match(DATE_SEPARATED);
  if (m) return fromDate(m[1], m[3], m[4], today);
  m = compact.match(DATE_COMPACT);
  if (m) return fromDate(m[1], m[2], m[3], today);
  if (YEARS_ONLY.test(compact)) return fromAge(Number(compact), 0, 0, today);
  m = compact.match(AGE_PARTS);
  if (m && (m[1] || m[2] || m[3])) return fromAge(Number(m[1] ?? 0), Number(m[2] ?? 0), Number(m[3] ?? 0), today);
  if (/^\d{4,}$/.test(compact)) return fail("Write a date of birth as DD/MM/YYYY, for example 12/05/1990");
  return fail(`Enter an age or a date of birth, such as ${AGE_OR_DOB_EXAMPLES}`);
}

