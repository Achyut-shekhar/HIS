// The e-prescription lists and the three checks, shared by the API (which runs
// them on every Check and Sign and send, and decides) and the web app (which
// shows the same words while the doctor types), so a rule is written once
// (Phase 1 slice 6, docs/decisions/0009-e-prescription.md, P2 and P4-P6).
// Pure: no clock, no I/O.
//
// Doses are decimals with at most three places. Every comparison is made on
// whole thousandths ("milli" units), never on floats, so 0.1 + 0.2 never
// decides a range.
//
// A missing dose rule is "NO_RULE", never "in range": a generic, route or unit
// with no rule, and every patient under 18 (rules are for adults only), get it.

/** Database enums pharmacy_drug_form, pharmacy_dose_unit, pharmacy_route, pharmacy_schedule. */
export const DRUG_FORMS = Object.freeze(["TABLET", "CAPSULE", "SYRUP", "SUSPENSION", "INJECTION", "CREAM", "OINTMENT", "DROPS", "INHALER", "OTHER"]);
export const DOSE_UNITS = Object.freeze(["MG", "MCG", "G", "ML", "TABLET", "CAPSULE", "PUFF", "DROP", "APPLICATION", "UNIT"]);
export const ROUTES = Object.freeze(["ORAL", "IV", "IM", "SC", "TOPICAL", "INHALED", "EYE", "EAR", "NASAL", "RECTAL", "SUBLINGUAL"]);
export const DRUG_SCHEDULES = Object.freeze(["NONE", "H", "H1", "X", "NDPS"]);
/** Database enum opd_frequency. */
export const FREQUENCIES = Object.freeze(["OD", "BD", "TDS", "QID", "HS", "SOS", "STAT"]);
/** Doses a day of each frequency; SOS (when needed) has no daily count, STAT is one dose. */
export const DOSES_A_DAY = Object.freeze({ OD: 1, BD: 2, TDS: 3, QID: 4, HS: 1, SOS: null, STAT: 1 });
/** Database enums opd_allergy_check, opd_dose_check, opd_prescription_status. */
export const ALLERGY_CHECKS = Object.freeze(["NONE", "MATCH"]);
export const DOSE_CHECKS = Object.freeze(["IN_RANGE", "OUT_OF_RANGE", "NO_RULE"]);
export const PRESCRIPTION_STATUSES = Object.freeze(["SIGNED", "CANCELLED"]);
export const DUPLICATE_PLACES = Object.freeze(["THIS_PRESCRIPTION", "EARLIER_PRESCRIPTION"]);
export const DOSE_RULE_SET_STATUSES = Object.freeze(["PROVISIONAL", "APPROVED"]);

/** Lines in one prescription, the longest course, an instruction, a reason. */
export const MAX_PRESCRIPTION_LINES = 20;
export const MIN_DURATION_DAYS = 1;
export const MAX_DURATION_DAYS = 90;
export const INSTRUCTIONS_MAX = 200;
export const MAX_FORMULARY_ITEMS = 20;
/** The largest single dose accepted (a typo guard, not a clinical limit). */
export const MAX_DOSE = 100000;
/** Shortest text of an allergy or dose a term is matched on. */
export const MIN_MATCH_LETTERS = 4;

/** Whole thousandths of a dose given as a number or a decimal string; null when it is not a decimal of at most three places. */
export function toMilli(value) {
  if (typeof value === "string") {
    const m = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(value.trim());
    return m ? Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0")) : null;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const milli = Math.round(value * 1000);
  return Math.abs(value * 1000 - milli) < 1e-6 && Number.isSafeInteger(milli) ? milli : null;
}

/** A dose from whole thousandths, as a number ("1.5" -> 1.5). */
export const fromMilli = (milli) => milli / 1000;

const normal = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The allergy substances ([string]) that match a generic: case-insensitive, a
 * term of the generic (its name or allergy terms) inside the substance, or the
 * substance inside a term, the contained text at least 4 letters (P4). Only
 * ACTIVE allergies are passed in; an empty list matches nothing.
 */
export function allergyMatches(generic, allergies) {
  const terms = [generic.name, ...(generic.allergyTerms ?? [])].map(normal).filter((t) => t.length >= MIN_MATCH_LETTERS);
  const out = [];
  for (const a of allergies) {
    const substance = normal(a.substance);
    if (substance.length < MIN_MATCH_LETTERS) continue;
    const hit = terms.some((t) => substance.includes(t) || t.includes(substance));
    if (hit && !out.includes(a.substance)) out.push(a.substance);
  }
  return out;
}

/** The daily dose in thousandths: dose x doses a day; STAT is one dose; null for SOS. */
export function dailyDoseMilli(doseMilli, frequency) {
  const perDay = DOSES_A_DAY[frequency];
  return perDay === null || perDay === undefined ? null : doseMilli * perDay;
}

/**
 * The dose check (P5). `rule` is { minSingle, maxSingle, maxDaily } (numbers or
 * decimal strings) for the generic, route and unit, or null; `adult` is whether
 * the patient is 18 or over. Returns { result, dailyDose } with result
 * IN_RANGE, OUT_OF_RANGE or NO_RULE (no rule, or a child). The single dose is
 * checked against both bounds; the daily dose (scheduled frequencies and STAT)
 * against the maximum; SOS only the single dose. Both edges are in range.
 */
export function checkDose({ dose, frequency, rule, adult }) {
  const doseMilli = toMilli(dose);
  if (doseMilli === null) throw new TypeError("checkDose: dose must be a decimal of at most three places");
  const daily = dailyDoseMilli(doseMilli, frequency);
  const dailyDose = daily === null ? null : fromMilli(daily);
  if (!rule || !adult) return { result: "NO_RULE", dailyDose };
  const min = toMilli(rule.minSingle);
  const max = toMilli(rule.maxSingle);
  const maxDay = toMilli(rule.maxDaily);
  if (min === null || max === null || maxDay === null) throw new TypeError("checkDose: a rule's limits must be decimals");
  const out = doseMilli < min || doseMilli > max || (daily !== null && daily > maxDay);
  return { result: out ? "OUT_OF_RANGE" : "IN_RANGE", dailyDose };
}

/**
 * Whether the checks leave a line unsignable as it stands: a duplicate always
 * stops it; an allergy match needs allergyOverrideReason and an OUT_OF_RANGE
 * dose needs doseOverrideReason. Returns the problems as [{ field, code }].
 */
export function lineProblems(check, line) {
  const out = [];
  if (check.duplicate) out.push({ field: "itemId", code: "duplicate" });
  if (check.allergy.match && !line.allergyOverrideReason) out.push({ field: "allergyOverrideReason", code: "allergy_reason_required" });
  if (check.dose.result === "OUT_OF_RANGE" && !line.doseOverrideReason) out.push({ field: "doseOverrideReason", code: "dose_reason_required" });
  return out;
}
