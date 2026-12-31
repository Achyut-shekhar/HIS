// The doctor's prescription draft and the words for a prescription line. Pure.
//
// - A draft line is a formulary item with the doctor's dose, unit, route,
//   frequency, days and instructions, plus the two override reasons. Changing
//   anything but a reason makes the last Check stale (the server decides the
//   checks; the screen only shows them).
// - What is sent carries no price: { itemId, dose, doseUnit, route, frequency,
//   durationDays, instructions? } for Check; Sign and send adds the reasons the
//   line needs.
// - Lists of forms, units, routes and frequencies are the screen's own wording;
//   a value without words is shown in lower case, never hidden.

import {
  DOSE_UNITS,
  FREQUENCIES,
  INSTRUCTIONS_MAX,
  MAX_DOSE,
  MAX_DURATION_DAYS,
  MAX_PRESCRIPTION_LINES,
  MIN_DURATION_DAYS,
  ROUTES,
  toMilli,
} from "@his/shared/prescription-rules";

// The lists and limits are the API's own (shared/src/prescription-rules.js);
// only the words are written here.
export { DOSE_UNITS, FREQUENCIES, INSTRUCTIONS_MAX, ROUTES };
export const MAX_LINES = MAX_PRESCRIPTION_LINES;
export const DAYS_MIN = MIN_DURATION_DAYS;
export const DAYS_MAX = MAX_DURATION_DAYS;
export const REASON_MIN = 3;
export const REASON_MAX = 200;

export const FREQUENCY_LABELS = Object.freeze({
  OD: "OD (once a day)",
  BD: "BD (twice a day)",
  TDS: "TDS (three times a day)",
  QID: "QID (four times a day)",
  HS: "HS (at bedtime)",
  SOS: "SOS (when needed)",
  STAT: "STAT (once, now)",
});
const FREQUENCY_SENTENCE = Object.freeze({
  OD: "once a day",
  BD: "twice a day",
  TDS: "three times a day",
  QID: "four times a day",
  HS: "at bedtime",
  SOS: "when needed",
  STAT: "once, immediately",
});

const UNIT_SHORT = Object.freeze({ MG: "mg", MCG: "mcg", G: "g", ML: "ml" });
const UNIT_COUNTED = Object.freeze({ TABLET: "tablet", CAPSULE: "capsule", PUFF: "puff", DROP: "drop", APPLICATION: "application", UNIT: "unit" });
export const DOSE_UNIT_LABELS = Object.freeze({
  MG: "mg",
  MCG: "mcg",
  G: "g",
  ML: "ml",
  TABLET: "tablet",
  CAPSULE: "capsule",
  PUFF: "puff",
  DROP: "drop",
  APPLICATION: "application",
  UNIT: "unit",
});

export const ROUTE_LABELS = Object.freeze({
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
const ROUTE_SENTENCE = Object.freeze({
  ORAL: "by mouth",
  SUBLINGUAL: "under the tongue",
  IV: "into a vein",
  IM: "into a muscle",
  SC: "under the skin",
  TOPICAL: "on the skin",
  INHALED: "inhaled",
  EYE: "in the eye",
  EAR: "in the ear",
  NASAL: "in the nose",
  RECTAL: "by rectum",
});

const FORM_WORDS = Object.freeze({
  TABLET: "tablet",
  CAPSULE: "capsule",
  SYRUP: "syrup",
  SUSPENSION: "suspension",
  INJECTION: "injection",
  CREAM: "cream",
  OINTMENT: "ointment",
  DROPS: "drops",
  INHALER: "inhaler",
  OTHER: "",
});

const lower = (code) => String(code ?? "").toLowerCase().replace(/_/g, " ");
export const frequencyLabel = (f) => FREQUENCY_LABELS[f] ?? lower(f);
export const routeLabel = (r) => ROUTE_LABELS[r] ?? lower(r);
export const unitLabel = (u) => DOSE_UNIT_LABELS[u] ?? lower(u);

/** A number as the doctor reads it: 1, 0.5, 500 (no trailing zeros). */
export function numberWords(figure) {
  const milli = toMilli(figure);
  return milli === null ? String(figure ?? "") : String(milli / 1000);
}

/** "1 tablet", "2 tablets", "500 mg". */
export function doseWords(dose, unit) {
  const n = Number(dose);
  const short = UNIT_SHORT[unit];
  if (short) return `${numberWords(dose)} ${short}`;
  const counted = UNIT_COUNTED[unit];
  if (counted) return `${numberWords(dose)} ${counted}${n === 1 ? "" : "s"}`;
  return `${numberWords(dose)} ${lower(unit)}`.trim();
}

/** "Paracetamol 500 mg tablet": the item's name with its strength and form added when the name does not say them. */
export function drugTitle(item) {
  if (!item) return "";
  const name = String(item.name ?? item.genericName ?? "").trim();
  const have = name.toLowerCase();
  const strength = item.strength && !have.includes(String(item.strength).toLowerCase()) ? item.strength : "";
  const formWord = FORM_WORDS[item.form];
  const form = formWord && !have.includes(formWord) ? formWord : "";
  return [name, strength, form].filter(Boolean).join(" ");
}

/** The line in plain words: "Paracetamol 500 mg tablet: 1 tablet by mouth three times a day for 3 days". */
export function lineSentence(line) {
  const route = ROUTE_SENTENCE[line.route] ?? (line.route ? lower(line.route) : "");
  const how = [doseWords(line.dose, line.doseUnit), route, FREQUENCY_SENTENCE[line.frequency] ?? lower(line.frequency)].filter(Boolean).join(" ");
  const days = Number(line.durationDays);
  const length = line.frequency === "STAT" ? "" : ` for ${days} ${days === 1 ? "day" : "days"}`;
  return `${drugTitle(line.item)}: ${how}${length}`;
}

let nextKey = 1;
/** A new draft line for a formulary item: dose 1 (a tablet or capsule) or empty, the item's own unit and route. */
export function newLine(item) {
  const countable = item.doseUnit === "TABLET" || item.doseUnit === "CAPSULE";
  return {
    key: `l${nextKey++}`,
    item,
    dose: countable ? "1" : "",
    doseUnit: item.doseUnit ?? "MG",
    route: item.defaultRoute ?? "ORAL",
    frequency: "OD",
    durationDays: "",
    instructions: "",
    allergyReason: "",
    doseReason: "",
  };
}

export const addLine = (lines, item) => (lines.length >= MAX_LINES ? lines : [...lines, newLine(item)]);
export const removeLine = (lines, key) => lines.filter((l) => l.key !== key);
export const patchLine = (lines, key, patch) => lines.map((l) => (l.key === key ? { ...l, ...patch } : l));
export const hasItem = (lines, itemId) => lines.some((l) => l.item.id === itemId);

const tidy = (s) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");

/** What is wrong with a line before it is sent: { dose?, durationDays?, instructions? } in words (empty: fine). */
export function lineErrors(line) {
  const errors = {};
  const milli = toMilli(String(line.dose).trim());
  if (milli === null || milli <= 0) errors.dose = "Enter a dose above 0 (up to 3 decimal places)";
  else if (milli > MAX_DOSE * 1000) errors.dose = "Check the dose: it is too large";
  const days = Number(line.durationDays);
  if (String(line.durationDays).trim() === "" || !Number.isInteger(days) || days < DAYS_MIN || days > DAYS_MAX) {
    errors.durationDays = `Enter ${DAYS_MIN} to ${DAYS_MAX} days`;
  }
  if (tidy(line.instructions).length > INSTRUCTIONS_MAX) errors.instructions = `At most ${INSTRUCTIONS_MAX} characters`;
  return errors;
}
export const draftErrors = (lines) => lines.map(lineErrors);
export const draftIsValid = (lines) => lines.length > 0 && draftErrors(lines).every((e) => Object.keys(e).length === 0);

/** The line as Check takes it (no reasons). */
export function checkLine(line) {
  const body = {
    itemId: line.item.id,
    dose: Number(line.dose),
    doseUnit: line.doseUnit,
    route: line.route,
    frequency: line.frequency,
    durationDays: Number(line.durationDays),
  };
  const instructions = tidy(line.instructions);
  return instructions ? { ...body, instructions } : body;
}
export const checkBody = (lines) => ({ lines: lines.map(checkLine) });

/** Whether a reason is long enough to send. */
export const reasonOk = (text) => tidy(text).length >= REASON_MIN && tidy(text).length <= REASON_MAX;

/** What the line's check says needs a reason, by the server's answer for it. */
export const needsAllergyReason = (check) => check?.allergy?.match === true;
export const needsDoseReason = (check) => check?.dose?.result === "OUT_OF_RANGE";
export const isDuplicate = (check) => Boolean(check?.duplicate);

/** Sign and send's body: each line with the reasons its check needs (and only those). */
export function signBody(lines, checks) {
  return {
    lines: lines.map((l, i) => {
      const body = checkLine(l);
      if (needsAllergyReason(checks[i])) body.allergyOverrideReason = tidy(l.allergyReason);
      if (needsDoseReason(checks[i])) body.doseOverrideReason = tidy(l.doseReason);
      return body;
    }),
  };
}

/**
 * What still stops Sign and send, in words (empty: it may be sent), apart from
 * the allergy review, which the panel says on its own. `checks`:
 * the server's per-line answers for the lines as they are now, or null before
 * Check was run (or after a line changed).
 */
export function signingNeeds(lines, checks) {
  const needs = [];
  if (lines.length === 0) return needs;
  if (!draftIsValid(lines)) needs.push("Fill in the dose and the days on every line.");
  else if (!checks) needs.push("Select Check to run the allergy, duplicate and dose checks.");
  else {
    if (checks.some(isDuplicate)) needs.push("Remove the duplicate line: the same drug cannot be prescribed twice.");
    lines.forEach((l, i) => {
      const name = drugTitle(l.item);
      if (needsAllergyReason(checks[i]) && !reasonOk(l.allergyReason)) needs.push(`Give the reason for prescribing ${name} despite the allergy.`);
      if (needsDoseReason(checks[i]) && !reasonOk(l.doseReason)) needs.push(`Give the reason for the dose of ${name} outside the range.`);
    });
  }
  return needs;
}

/** One line's dose-range result in words, from the server's answer and the dose the doctor typed. */
export function doseCheckWords(check, line) {
  const dose = check?.dose;
  if (!dose) return "";
  if (dose.result === "IN_RANGE") return "Dose: in range";
  if (dose.result === "NO_RULE") return "No dose rule";
  const rule = dose.rule;
  if (!rule) return "Dose: outside the range";
  const unit = unitLabel(rule.unit);
  const single = Number(line.dose);
  if (Number.isFinite(single) && single > Number(rule.maxSingle)) return `Dose above the range (max ${numberWords(rule.maxSingle)} ${unit})`;
  if (Number.isFinite(single) && single < Number(rule.minSingle)) return `Dose below the range (min ${numberWords(rule.minSingle)} ${unit})`;
  if (Number(dose.dailyDose) > Number(rule.maxDaily)) return `Daily dose above the range (max ${numberWords(rule.maxDaily)} ${unit} a day)`;
  return "Dose: outside the range";
}

export function allergyCheckWords(check) {
  if (!check?.allergy) return "";
  return check.allergy.match ? `Allergy: matches ${(check.allergy.substances ?? []).join(", ") || "a recorded allergy"}` : "Allergy: no match";
}

export function duplicateWords(check) {
  if (!check?.duplicate) return "";
  const where = check.duplicate.where === "EARLIER_PRESCRIPTION" ? "in an earlier prescription of this visit" : "twice in this prescription";
  return `Already prescribed: ${check.duplicate.generic ?? "this drug"} (${where})`;
}

/** A signed prescription's own line checks in words, for the list (only what matters: overrides). */
export function savedCheckNotes(line) {
  const notes = [];
  if (line.allergyCheck === "MATCH") notes.push(`Allergy match overridden: ${line.allergyOverrideReason ?? ""}`.trim());
  if (line.doseCheck === "OUT_OF_RANGE") notes.push(`Dose outside the range, overridden: ${line.doseOverrideReason ?? ""}`.trim());
  if (line.doseCheck === "NO_RULE") notes.push("No dose rule");
  return notes;
}

/** A prescription that is signed and not cancelled. */
export const isSigned = (p) => p.status === "SIGNED";
