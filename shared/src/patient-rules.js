// Registration rules that need "today" or more than one field, so they cannot
// live in the zod contract. The web app runs them on blur and on submit; the
// API runs them again before saving (registration and demographic edits).
// Pure: "today" is always passed in as the hospital date (YYYY-MM-DD).
import { ageOn, birthDateFromAge, isDateOnly } from "./dates.js";

export const MAX_AGE_YEARS = 120;
export const ADULT_AGE_YEARS = 18;
/** Below this many years an age shows months too ("1 y 4 m"). */
export const SHOW_MONTHS_BELOW_YEARS = 5;
/** Relations that can stand for a child at the counter. */
export const GUARDIAN_RELATIONS = Object.freeze(["FATHER", "MOTHER", "GUARDIAN"]);

/**
 * The birth date to store for a parsed `birth` input: a typed date as given,
 * or the date implied by an age (marked estimated).
 */
export function resolveBirth(birth, today) {
  if (!isDateOnly(today)) throw new TypeError("today must be a YYYY-MM-DD date");
  if (birth?.kind === "DATE") {
    if (!isDateOnly(birth.date)) throw new TypeError("birth.date must be a YYYY-MM-DD date");
    return { birthDate: birth.date, estimated: false };
  }
  if (birth?.kind === "AGE") return { birthDate: birthDateFromAge(today, birth), estimated: true };
  throw new TypeError("birth must be a parsed DATE or AGE input");
}

/**
 * Rule errors for a parsed patient (patientFields, or a stored patient with
 * edits applied): [{ field, message }], empty when it may be saved. Fields are
 * relative to the patient object; the API prefixes them (e.g. "patient.").
 */
export function registrationRuleErrors(p, today) {
  const { birthDate } = resolveBirth(p.birth, today);
  const birthField = p.birth.kind === "DATE" ? "birth.date" : "birth";
  if (birthDate > today) return [{ field: birthField, message: "Date of birth cannot be in the future" }];

  const errors = [];
  const { years } = ageOn(birthDate, today);
  if (years > MAX_AGE_YEARS) {
    errors.push({ field: birthField, message: `Check the date of birth: the age would be over ${MAX_AGE_YEARS} years` });
  }
  if (years < ADULT_AGE_YEARS && !GUARDIAN_RELATIONS.includes(p.relative?.relation)) {
    errors.push({ field: "relative", message: "A child needs a parent or guardian" });
  }
  return errors;
}

/**
 * A short age for banners, lists and print slips: "34 y", "1 y 4 m", "8 m",
 * "12 d", with "~" in front when the birth date was estimated from an age.
 * "" when a date is missing, malformed or the birth is after today (never
 * throws: a screen or a queue must still show). The API sends it as ageText.
 */
export function ageText(birthDate, today, { estimated = false } = {}) {
  if (!isDateOnly(birthDate) || !isDateOnly(today) || birthDate > today) return "";
  const { years, months, days } = ageOn(birthDate, today);
  let text;
  if (years >= SHOW_MONTHS_BELOW_YEARS) text = `${years} y`;
  else if (years >= 1) text = months > 0 ? `${years} y ${months} m` : `${years} y`;
  else if (months >= 1) text = `${months} m`;
  else text = `${days} d`;
  return estimated ? `~${text}` : text;
}
