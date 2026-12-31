// Rules of the masters screens (Phase 1 slice 13, docs/decisions/0017-masters.md)
// that the API (which decides) and the web app (which shows the same errors and the
// same merged result) both need, written once. Pure: no clock, no I/O.
//
// Every checker returns a list of { path, code } (empty when valid). `path` names the
// field the way the form does ("ranges[2].low", "rules[0].maxSingle"); `code` is one of
// RANGE_ERROR_CODES / DOSE_ERROR_CODES. The API answers a failure as 422 `rule_violated`
// with { errors: [{ path, code, message }] }; the message words are in ERROR_TEXT.
import { isDecimalString, toScaled, DELTA_KINDS, RANGE_SEXES } from "./lab-rules.js";
import { fromMilli, toMilli } from "./prescription-rules.js";

// ---- Patterns (the database CHECKs use the same shapes)
/** Indian GST number: 2 state digits, 5 letters, 4 digits, a letter, entity digit/letter (1-9, A-Z), Z, check character. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** Drug item code (drug_item_code_shape): 2 to 20 upper-case letters, digits or hyphens, not starting with a hyphen. */
export const DRUG_ITEM_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{1,19}$/;
/** The kinds of stock item a formulary change may add besides a drug (slice 22, O2), and their unit word (drug_item_unit_word_shape). */
export const STOCK_ITEM_KINDS = Object.freeze(["CONSUMABLE", "IMPLANT"]);
export const STOCK_UNIT_WORD_PATTERN = /^[A-Za-z][A-Za-z ]{0,18}[A-Za-z]$/;
/** Lab parameter code (lab_parameter_code_shape). */
export const LAB_PARAMETER_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,29}$/;

// ---- Enums and limits
export const MASTER_STATUSES = Object.freeze(["PROVISIONAL", "APPROVED"]);
/** A test's or study's state in the setup lists. WAITING: a definition create is pending. PROVISIONAL/APPROVED: the status of its current set. */
export const SETUP_STATES = Object.freeze(["NOT_SET_UP", "WAITING", "PROVISIONAL", "APPROVED"]);
export const SETUP_STATE_TEXT = Object.freeze({
  NOT_SET_UP: "Not set up",
  WAITING: "Waiting for approval",
  PROVISIONAL: "Provisional",
  APPROVED: "Approved",
});
export const FORMULARY_OPS = Object.freeze(["GENERIC_CREATE", "GENERIC_UPDATE", "ITEM_CREATE", "ITEM_UPDATE", "STOCK_ITEM_CREATE", "STOCK_ITEM_UPDATE", "DOSE_RULES", "VENDOR_CREATE", "VENDOR_UPDATE"]);
export const LAB_SETUP_OPS = Object.freeze(["DEFINITION_CREATE", "DEFINITION_UPDATE", "RANGE_SET"]);
export const RADIOLOGY_SETUP_OPS = Object.freeze(["DEFINITION_CREATE", "VERSION"]);
/** A DOSE_RULES change either sets (adds or replaces) the rule of a generic, route and dose unit, or removes it. */
export const DOSE_CHANGE_OPS = Object.freeze(["SET", "REMOVE"]);
/** The orderables list's reason a Laboratory or Radiology service cannot be ordered yet. */
export const NOT_SET_UP_TEXT = Object.freeze({
  LAB: "Not set up in the laboratory yet",
  RADIOLOGY: "Not set up in radiology yet",
});

export const MAX_ALLERGY_TERMS = 20;
export const MIN_ALLERGY_TERM_LETTERS = 4; // below this the allergy check ignores a term (prescription-rules MIN_MATCH_LETTERS)
export const MAX_ALLERGY_TERM_LENGTH = 60;
export const MAX_LAB_PARAMETERS = 40;
export const MAX_LAB_RANGES = 200;
export const MAX_AGE_DAYS = 54750; // 150 years: a typo guard
export const MAX_DELTA_WINDOW_DAYS = 365;
export const MAX_DOSE_RULES = 2000; // rules in one set
export const MAX_DOSE_CHANGES = 100; // changes in one request

export const RANGE_ERROR_CODES = Object.freeze([
  "unknown_parameter",
  "duplicate_parameter",
  "text_parameter_has_limits",
  "not_a_decimal",
  "age_invalid",
  "limits_missing",
  "low_above_high",
  "bands_overlap",
  "critical_low_above_low",
  "critical_high_below_high",
  "critical_low_above_high",
  "delta_incomplete",
  "delta_invalid",
  "duplicate_rule",
]);
export const DOSE_ERROR_CODES = Object.freeze(["not_a_dose", "not_positive", "min_above_max", "max_above_daily", "duplicate_key", "not_in_set", "unknown_generic"]);
export const ERROR_TEXT = Object.freeze({
  unknown_parameter: "This parameter is not on the test",
  duplicate_parameter: "A parameter code is used twice",
  text_parameter_has_limits: "A text parameter has no ranges or limits",
  not_a_decimal: "Enter a number with at most 4 decimal places",
  age_invalid: "The age band must start at 0 or more days and end after it starts",
  limits_missing: "A range needs a low, a high or both",
  low_above_high: "The low is above the high",
  bands_overlap: "Two age bands of this parameter and sex overlap",
  critical_low_above_low: "The critical low must be at or below the low",
  critical_high_below_high: "The critical high must be at or above the high",
  critical_low_above_high: "The critical low must be below the critical high",
  delta_incomplete: "Give the delta kind, threshold and window together, or none of them",
  delta_invalid: "The delta threshold must be above 0 and the window 1 to 365 days",
  duplicate_rule: "A parameter has two sets of limits",
  not_a_dose: "Enter a dose with at most 3 decimal places",
  not_positive: "A dose must be above 0",
  min_above_max: "The smallest single dose is above the largest",
  max_above_daily: "The largest single dose is above the daily maximum",
  duplicate_key: "This generic, route and dose unit has two rules",
  not_in_set: "There is no such rule to remove",
  unknown_generic: "This generic is not in the formulary",
});

const err = (path, code) => ({ path, code });
const isNull = (v) => v === null || v === undefined;

// ---- Lab ranges
/**
 * Validates a lab range set. `set` is { ranges, rules } with
 *   ranges: [{ parameterCode, sex: RANGE_SEXES, ageMinDays, ageMaxDays|null (exclusive), low|null, high|null }]
 *   rules:  [{ parameterCode, criticalLow|null, criticalHigh|null, deltaKind|null, deltaThreshold|null, deltaWindowDays|null }]
 * with limits as decimal strings. `parameters` is the test's [{ code, kind }] (the server passes the
 * real ones); null checks the shape only. Rules checked:
 *  - every limit is a decimal string; a range needs a low or a high; low <= high;
 *  - age: ageMinDays >= 0 and ageMaxDays > ageMinDays when set;
 *  - bands of one parameter AND one sex do not overlap (an ANY band may sit under a MALE one: the own-sex band wins);
 *  - critical low <= every band's low, critical high >= every band's high (where both are set), critical low < critical high;
 *  - delta: kind, threshold (> 0) and window (1..365 days) all or none;
 *  - a TEXT parameter has no ranges and no rules; one rules row per parameter.
 * A numeric parameter with no range is allowed (its values flag NO_RANGE, never normal).
 */
export function validateRangeSet(parameters, set) {
  const errors = [];
  const kinds = parameters ? new Map(parameters.map((p) => [p.code, p.kind])) : null;
  const known = (code, path) => {
    if (kinds && !kinds.has(code)) {
      errors.push(err(path, "unknown_parameter"));
      return false;
    }
    if (kinds && kinds.get(code) === "TEXT") {
      errors.push(err(path, "text_parameter_has_limits"));
      return false;
    }
    return true;
  };
  const dec = (v, path) => {
    if (isNull(v)) return null;
    const n = isDecimalString(v) ? toScaled(v) : null;
    if (n === null) errors.push(err(path, "not_a_decimal"));
    return n;
  };

  const bands = new Map(); // `${param}|${sex}` -> [{ min, max, path }]
  const lows = new Map(); // param -> scaled lows; highs likewise
  const highs = new Map();
  (set.ranges ?? []).forEach((r, i) => {
    const at = `ranges[${i}]`;
    if (!known(r.parameterCode, `${at}.parameterCode`)) return;
    const lo = dec(r.low, `${at}.low`);
    const hi = dec(r.high, `${at}.high`);
    if (isNull(r.low) && isNull(r.high)) errors.push(err(`${at}.low`, "limits_missing"));
    if (lo !== null && hi !== null && lo > hi) errors.push(err(`${at}.high`, "low_above_high"));
    if (lo !== null) (lows.get(r.parameterCode) ?? lows.set(r.parameterCode, []).get(r.parameterCode)).push(lo);
    if (hi !== null) (highs.get(r.parameterCode) ?? highs.set(r.parameterCode, []).get(r.parameterCode)).push(hi);
    const min = r.ageMinDays;
    const max = isNull(r.ageMaxDays) ? Infinity : r.ageMaxDays;
    const ok =
      Number.isInteger(min) && min >= 0 && min <= MAX_AGE_DAYS && (max === Infinity || (Number.isInteger(max) && max > min && max <= MAX_AGE_DAYS));
    if (!ok) {
      errors.push(err(`${at}.ageMinDays`, "age_invalid"));
      return;
    }
    if (!RANGE_SEXES.includes(r.sex)) return;
    const key = `${r.parameterCode}|${r.sex}`;
    const list = bands.get(key) ?? bands.set(key, []).get(key);
    if (list.some((b) => min < b.max && b.min < max)) errors.push(err(`${at}.ageMinDays`, "bands_overlap"));
    list.push({ min, max });
  });

  const seen = new Set();
  (set.rules ?? []).forEach((r, i) => {
    const at = `rules[${i}]`;
    if (!known(r.parameterCode, `${at}.parameterCode`)) return;
    if (seen.has(r.parameterCode)) errors.push(err(`${at}.parameterCode`, "duplicate_rule"));
    seen.add(r.parameterCode);
    const cl = dec(r.criticalLow, `${at}.criticalLow`);
    const ch = dec(r.criticalHigh, `${at}.criticalHigh`);
    if (cl !== null && ch !== null && cl >= ch) errors.push(err(`${at}.criticalLow`, "critical_low_above_high"));
    if (cl !== null && (lows.get(r.parameterCode) ?? []).some((l) => cl > l)) errors.push(err(`${at}.criticalLow`, "critical_low_above_low"));
    if (ch !== null && (highs.get(r.parameterCode) ?? []).some((h) => ch < h)) errors.push(err(`${at}.criticalHigh`, "critical_high_below_high"));
    const parts = [r.deltaKind, r.deltaThreshold, r.deltaWindowDays].map((v) => !isNull(v));
    if (parts.some(Boolean) && !parts.every(Boolean)) errors.push(err(`${at}.deltaKind`, "delta_incomplete"));
    else if (parts.every(Boolean)) {
      const t = dec(r.deltaThreshold, `${at}.deltaThreshold`);
      const w = r.deltaWindowDays;
      if (!DELTA_KINDS.includes(r.deltaKind) || (t !== null && t <= 0) || !Number.isInteger(w) || w < 1 || w > MAX_DELTA_WINDOW_DAYS) {
        errors.push(err(`${at}.deltaThreshold`, "delta_invalid"));
      }
    }
  });
  return errors;
}

// ---- Dose rules
/** A canonical dose string from thousandths: "500", "0.5", "2.25" (no trailing zeros). */
export function formatMilli(milli) {
  return fromMilli(milli).toFixed(3).replace(/\.?0+$/, "");
}
/** The key a dose rule is unique on. */
export const doseRuleKey = (r) => `${r.genericId}|${r.route}|${r.doseUnit}`;

/**
 * Validates dose rules ({ genericId, route, doseUnit, minSingle, maxSingle, maxDaily }, doses as decimal
 * strings of at most 3 places): all above 0 and minSingle <= maxSingle <= maxDaily; one rule per
 * generic, route and dose unit. `knownGenericIds` (optional Set) also refuses a rule of an unknown generic.
 */
export function validateDoseRules(rules, { knownGenericIds = null, pathPrefix = "rules" } = {}) {
  const errors = [];
  const keys = new Set();
  rules.forEach((r, i) => {
    const at = `${pathPrefix}[${i}]`;
    if (knownGenericIds && !knownGenericIds.has(r.genericId)) errors.push(err(`${at}.genericId`, "unknown_generic"));
    const key = doseRuleKey(r);
    if (keys.has(key)) errors.push(err(`${at}.genericId`, "duplicate_key"));
    keys.add(key);
    const v = {};
    for (const f of ["minSingle", "maxSingle", "maxDaily"]) {
      v[f] = toMilli(r[f]);
      if (typeof r[f] !== "string" || v[f] === null) errors.push(err(`${at}.${f}`, "not_a_dose"));
      else if (v[f] <= 0) errors.push(err(`${at}.${f}`, "not_positive"));
      else if (v[f] > 9_999_999_999) errors.push(err(`${at}.${f}`, "not_a_dose")); // numeric(10,3) holds at most 9,999,999.999
    }
    if (v.minSingle !== null && v.maxSingle !== null && v.minSingle > v.maxSingle) errors.push(err(`${at}.minSingle`, "min_above_max"));
    if (v.maxSingle !== null && v.maxDaily !== null && v.maxSingle > v.maxDaily) errors.push(err(`${at}.maxSingle`, "max_above_daily"));
  });
  return errors;
}

/**
 * The dose-rule change merge, used by the Review screen (old against new) and by the approval's apply,
 * so both compute the same set. `base` is the base version's rules, `changes` the request's:
 *   { op: "SET", genericId, route, doseUnit, minSingle, maxSingle, maxDaily }  adds or replaces that key
 *   { op: "REMOVE", genericId, route, doseUnit }                              removes it
 * Returns { rules, errors }: `rules` sorted by genericId, route, doseUnit, doses in canonical form; `errors`
 * holds REMOVE of an absent key ("changes[i]", not_in_set) and the rule violations of the merged set
 * (paths "rules[i].field" index the merged list). A change list that changes nothing gives the base rules back.
 */
export function mergeDoseRules(base, changes) {
  const map = new Map();
  const canon = (r) => ({
    genericId: r.genericId,
    route: r.route,
    doseUnit: r.doseUnit,
    minSingle: toMilli(String(r.minSingle)) === null ? String(r.minSingle) : formatMilli(toMilli(String(r.minSingle))),
    maxSingle: toMilli(String(r.maxSingle)) === null ? String(r.maxSingle) : formatMilli(toMilli(String(r.maxSingle))),
    maxDaily: toMilli(String(r.maxDaily)) === null ? String(r.maxDaily) : formatMilli(toMilli(String(r.maxDaily))),
  });
  for (const r of base) map.set(doseRuleKey(r), canon(r));
  const errors = [];
  changes.forEach((c, i) => {
    const key = doseRuleKey(c);
    if (c.op === "REMOVE") {
      if (!map.delete(key)) errors.push(err(`changes[${i}]`, "not_in_set"));
    } else map.set(key, canon(c));
  });
  const rules = [...map.values()].sort((a, b) => (doseRuleKey(a) < doseRuleKey(b) ? -1 : doseRuleKey(a) > doseRuleKey(b) ? 1 : 0));
  errors.push(...validateDoseRules(rules));
  return { rules, errors };
}
