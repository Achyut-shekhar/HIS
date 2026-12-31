// What the Medicines tab says, in plain words (slice 20): order status, slot state, frequency, route, dose and checks.
// Pure; the codes and limits are the shared rules'. No price is ever said here.
import {
  INTERACTION_SEVERITIES,
  MED_ORDER_STATUS_LABELS,
  PROVISIONAL_INTERACTIONS_TEXT,
  frequencyLabelText,
} from "@his/shared/contracts/medication";
import { toMilli } from "@his/shared/prescription-rules";

export { PROVISIONAL_INTERACTIONS_TEXT };
export const ORDER_NEEDS_ALLERGY_FIRST_WORDS = "Review the allergy list before ordering";

export const orderStatusWords = (status) => MED_ORDER_STATUS_LABELS[status] ?? "Unknown";

export const SLOT_STATE_WORDS = Object.freeze({
  NOT_DUE: "Not due",
  DUE: "Due",
  OVERDUE: "Overdue",
  MISSED: "Missed",
  GIVEN: "Given",
  HELD: "Held",
  REFUSED: "Refused",
  MISSED_CLOSED: "Missed, closed",
});
export const slotStateWords = (state) => SLOT_STATE_WORDS[state] ?? "Unknown";

export const SEVERITY_WORDS = Object.freeze({ MAJOR: "Major", MODERATE: "Moderate" });
export const severityWords = (s) => (INTERACTION_SEVERITIES.includes(s) ? SEVERITY_WORDS[s] : "Unknown");

export const MED_FREQUENCY_LABELS = Object.freeze({
  OD: "OD (once a day)",
  BD: "BD (twice a day)",
  TDS: "TDS (three times a day)",
  QID: "QID (four times a day)",
  HS: "HS (at bedtime)",
  SOS: "SOS (when needed)",
  STAT: "STAT (once, now)",
});
export const medFrequencyLabel = (f) => MED_FREQUENCY_LABELS[f] ?? "Unknown";

export const MED_ROUTE_LABELS = Object.freeze({
  ORAL: "By mouth (oral)",
  SUBLINGUAL: "Under the tongue",
  IV: "Into a vein (IV)",
  IM: "Into a muscle (IM)",
  SC: "Under the skin (SC)",
  TOPICAL: "On the skin (topical)",
  INHALED: "Inhaled",
  EYE: "In the eye",
  EAR: "In the ear",
  NASAL: "In the nose",
  RECTAL: "By rectum",
});
export const medRouteLabel = (r) => MED_ROUTE_LABELS[r] ?? "Unknown";
const ROUTE_SHORT = Object.freeze({ ORAL: "oral", SUBLINGUAL: "sublingual", IV: "IV", IM: "IM", SC: "SC", TOPICAL: "topical", INHALED: "inhaled", EYE: "eye", EAR: "ear", NASAL: "nasal", RECTAL: "rectal" });

const UNIT_SHORT = Object.freeze({ MG: "mg", MCG: "mcg", G: "g", ML: "mL", TABLET: "tablet", CAPSULE: "capsule", PUFF: "puff", DROP: "drop", APPLICATION: "application", UNIT: "unit" });
const COUNTED = new Set(["TABLET", "CAPSULE", "PUFF", "DROP", "APPLICATION", "UNIT"]);
export const medUnitLabel = (u) => UNIT_SHORT[u] ?? "";

/** A number as the doctor reads it: 1, 0.5, 500 (no trailing zeros). */
export function numberWords(figure) {
  const milli = toMilli(Number(figure));
  return milli === null ? String(figure ?? "") : String(milli / 1000);
}

/** "500 mg", "1 tablet", "2 tablets". */
export function medDoseWords(dose, unit) {
  const n = Number(dose);
  const word = UNIT_SHORT[unit] ?? "";
  return COUNTED.has(unit) ? `${numberWords(dose)} ${word}${n === 1 ? "" : "s"}` : `${numberWords(dose)} ${word}`.trim();
}

/** "500 mg, oral, BD" or "500 mg, oral, when needed: Fever, at least 6 h apart". */
export function medOrderSentence(o) {
  const how = frequencyLabelText({ frequency: o.frequency, indication: o.indication, minIntervalHours: o.minIntervalHours });
  return [medDoseWords(o.dose, o.doseUnit), ROUTE_SHORT[o.route] ?? "", how].filter(Boolean).join(", ");
}

/** The result of the allergy check in words. */
export function allergyWords(allergy) {
  if (!allergy) return "";
  return allergy.result === "MATCH" ? `Allergy: matches ${(allergy.substances ?? []).join(", ") || "a recorded allergy"}` : "Allergy: no match";
}

/** The result of the dose check in words ("No dose rule" is never read as safe). */
export function doseWords(dose, unit) {
  if (!dose) return "";
  if (dose.result === "IN_RANGE") return "Dose: in range";
  if (dose.result === "NO_RULE") return "No dose rule";
  const rule = dose.rule;
  const u = medUnitLabel(rule?.unit ?? unit);
  if (!rule) return "Dose outside the range";
  return `Dose outside the range (single ${numberWords(rule.minSingle)} to ${numberWords(rule.maxSingle)} ${u}, up to ${numberWords(rule.maxDaily)} ${u} a day)`;
}
