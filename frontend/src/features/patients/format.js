// How patient details are written on screen. Pure: "today" is passed in as the
// hospital date (YYYY-MM-DD).
import { ageOn, isDateOnly } from "@his/shared/dates";

const MIDDOT = "\u00b7";
const BULLET = "\u2022";

// UNKNOWN is the sex of an unknown emergency patient only (slice 14); registration and search never offer it.
export const SEX_SHORT = Object.freeze({ FEMALE: "F", MALE: "M", OTHER: "O", UNKNOWN: "U" });
export const SEX_LABEL = Object.freeze({ FEMALE: "Female", MALE: "Male", OTHER: "Other", UNKNOWN: "Unknown" });
export const RELATION_LABEL = Object.freeze({ FATHER: "Father", MOTHER: "Mother", HUSBAND: "Husband", WIFE: "Wife", GUARDIAN: "Guardian" });

const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);

/** Below this many years an age shows months too ("1 y 4 m"). */
export const SHOW_MONTHS_BELOW_YEARS = 5;

/**
 * A short age for banners and lists: "34 y", "1 y 4 m", "8 m", "12 d", with
 * "~" in front when the birth date was estimated from an age. "" when the
 * date is missing, malformed or after today (never throws on a screen).
 */
export function formatAge(birthDate, today, { estimated = false } = {}) {
  if (!isDateOnly(birthDate) || !isDateOnly(today) || birthDate > today) return "";
  const { years, months, days } = ageOn(birthDate, today);
  let text;
  if (years >= SHOW_MONTHS_BELOW_YEARS) text = `${years} y`;
  else if (years >= 1) text = months > 0 ? `${years} y ${months} m` : `${years} y`;
  else if (months >= 1) text = `${months} m`;
  else text = `${days} d`;
  return estimated ? `~${text}` : text;
}

/** "~34 y \u00b7 F" for a PatientSummary or PatientDetail. */
export function formatAgeSex(patient, today) {
  const age = formatAge(patient?.birthDate, today, { estimated: patient?.birthDateEstimated === true });
  const sex = SEX_SHORT[patient?.sex] ?? "";
  return [age, sex].filter(Boolean).join(` ${MIDDOT} `);
}

/**
 * The prefix of a relation line, from the patient's sex and who the relative
 * is to them: S/o or D/o (father or mother of a son or daughter), W/o (a wife,
 * whose husband is named), H/o (a husband, whose wife is named), C/o (care of:
 * a guardian, or any case where a gendered word could be wrong, such as sex
 * OTHER or not chosen yet). "" for an unknown relation.
 */
export function relationLabel(sex, relation) {
  switch (relation) {
    case "FATHER":
    case "MOTHER":
      return sex === "MALE" ? "S/o" : sex === "FEMALE" ? "D/o" : "C/o";
    case "HUSBAND":
      return sex === "FEMALE" ? "W/o" : "C/o";
    case "WIFE":
      return sex === "MALE" ? "H/o" : "C/o";
    case "GUARDIAN":
      return "C/o";
    default:
      return "";
  }
}

/** "W/o Ramesh Kumar", or "" without a relative. */
export function relationLine(sex, relative) {
  if (!relative?.name) return "";
  const label = relationLabel(sex, relative.relation);
  return label ? `${label} ${relative.name}` : relative.name;
}

/**
 * A mobile number with only its last 4 digits shown: "\u2022\u2022\u2022\u2022\u2022\u20223210". Takes a
 * full number or the last 4 digits (PatientSummary.mobileLast4); "" without one.
 */
export function maskMobile(value) {
  const digits = typeof value === "string" ? value.replace(/\D/g, "") : "";
  if (digits.length < 4) return "";
  return BULLET.repeat(6) + digits.slice(-4);
}

/** "98765 43210" for a full 10-digit mobile; anything else as given. */
export function formatMobile(value) {
  return typeof value === "string" && /^\d{10}$/.test(value) ? `${value.slice(0, 5)} ${value.slice(5)}` : (value ?? "");
}

/** "12 May 1990" for a YYYY-MM-DD date; "" otherwise. */
export function formatDate(dateOnly) {
  if (!isDateOnly(dateOnly)) return "";
  const [y, m, d] = dateOnly.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "Dec 1992" for a YYYY-MM-DD date; "" otherwise. */
export function formatMonthYear(dateOnly) {
  if (!isDateOnly(dateOnly)) return "";
  const [y, m] = dateOnly.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** "12/05/1990" (day first, as typed at the counter) for a YYYY-MM-DD date; "" otherwise. */
export function toDayMonthYear(dateOnly) {
  if (!isDateOnly(dateOnly)) return "";
  const [y, m, d] = dateOnly.split("-");
  return `${d}/${m}/${y}`;
}

export const SEPARATOR = ` ${MIDDOT} `;
