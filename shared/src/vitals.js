// Vitals arithmetic shared by the API (which stores and flags every set) and
// the web app (which shows BMI and the flags as the nurse types), so a rule is
// written once (Phase 1 slice 4, docs/decisions/0007-vitals-allergies-and-consultation.md,
// C2 and C3). Pure: no clock, no I/O.
//
// Units. The API and the screens use natural units (cm, kg, mmHg, /min, degC,
// %), with at most one decimal for height, temperature and BMI and three for
// weight. The database stores whole numbers: height in mm, weight in g, BMI
// and temperature in tenths. Every conversion goes through this file, and
// every comparison is made on those whole numbers, so a value such as 36.6
// (not exact in binary) never flags differently from 366 tenths.
//
// Flags. A value is LOW below its range, HIGH above it, NORMAL inside it
// (both edges included), and NO_RANGE when the range set in force has no
// range for the measure at the patient's age (never a false "normal"). Height
// and weight are never flagged: BMI carries what they say.

/** The measures a range set may hold a range for (database enum opd_vital_measure), in screen order. */
export const VITAL_MEASURES = Object.freeze(["BMI", "SYSTOLIC", "DIASTOLIC", "PULSE", "TEMPERATURE", "SPO2"]);
export const VITAL_FLAGS = Object.freeze(["LOW", "NORMAL", "HIGH", "NO_RANGE"]);
/** A range set is PROVISIONAL until the hospital's clinicians approve a version (the screens show a badge). */
export const RANGE_SET_STATUSES = Object.freeze(["PROVISIONAL", "APPROVED"]);
export const TEMPERATURE_UNITS = Object.freeze(["C", "F"]);

/** The reading's field (API, natural units) of each measure. */
export const FIELD_OF_MEASURE = Object.freeze({
  BMI: "bmi",
  SYSTOLIC: "systolic",
  DIASTOLIC: "diastolic",
  PULSE: "pulse",
  TEMPERATURE: "temperatureC",
  SPO2: "spo2",
});

/** Stored units per natural unit of each measure (BMI and temperature in tenths). */
export const MEASURE_SCALE = Object.freeze({ BMI: 10, SYSTOLIC: 1, DIASTOLIC: 1, PULSE: 1, TEMPERATURE: 10, SPO2: 1 });

/**
 * Typo guards (not clinical ranges): a value outside these is refused as
 * mistyped, by the shared contract and by a CHECK in the database. In stored
 * units; natural-unit bounds below for messages.
 */
export const VITAL_LIMITS = Object.freeze({
  heightMm: Object.freeze({ min: 200, max: 2500 }), // 20.0 to 250.0 cm
  weightG: Object.freeze({ min: 200, max: 500_000 }), // 0.2 to 500 kg
  systolic: Object.freeze({ min: 40, max: 300 }), // mmHg
  diastolic: Object.freeze({ min: 20, max: 200 }), // mmHg, and below the systolic
  pulse: Object.freeze({ min: 20, max: 300 }), // per minute
  temperatureCTenths: Object.freeze({ min: 250, max: 450 }), // 25.0 to 45.0 degC (77.0 to 113.0 degF)
  spo2: Object.freeze({ min: 40, max: 100 }), // %
});

/** Whether `value` is a finite number with at most `decimals` decimal places (72.5, 72.50 and 72 for 1). */
export function hasAtMostDecimals(value, decimals) {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  const scaled = value * 10 ** decimals;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/** A natural-unit value as a whole number of 1/scale units (36.6 -> 366 for 10); null stays null. */
export function toScaled(value, scale) {
  if (value === null || value === undefined) return null;
  return Math.round(value * scale);
}

/** A whole number of 1/scale units back to natural units (366 -> 36.6 for 10); null stays null. */
export function fromScaled(scaled, scale) {
  if (scaled === null || scaled === undefined) return null;
  return scale === 1 ? scaled : Math.round(scaled) / scale;
}

/**
 * A temperature in tenths of a degree Fahrenheit as tenths of a degree
 * Celsius, rounded half away from zero: 986 (98.6 degF) -> 370, 1004 -> 380.
 * Whole-number arithmetic, so the result never depends on binary fractions.
 */
export function fahrenheitTenthsToCelsiusTenths(fTenths) {
  if (!Number.isInteger(fTenths)) throw new TypeError("a temperature in tenths is a whole number");
  const numerator = (fTenths - 320) * 5; // tenths of degC times 9
  const sign = numerator < 0 ? -1 : 1;
  return sign * Math.floor((Math.abs(numerator) * 2 + 9) / 18);
}

/** A temperature as typed ({ value, unit: "C" | "F" }, one decimal) in tenths of degC. */
export function temperatureCTenthsOf({ value, unit }) {
  const tenths = toScaled(value, 10);
  if (unit === "C") return tenths;
  if (unit === "F") return fahrenheitTenthsToCelsiusTenths(tenths);
  throw new TypeError('the unit is "C" or "F"');
}

/**
 * BMI in tenths from weight in grams and height in millimetres, rounded half
 * up: kg / m^2 = g * 1000 / mm^2, so tenths = g * 10000 / mm^2. null unless
 * both are given. Whole-number arithmetic (the database's CHECK
 * vitals_bmi_computed computes the same).
 */
export function bmiTenths(weightG, heightMm) {
  if (weightG === null || weightG === undefined || heightMm === null || heightMm === undefined) return null;
  if (!Number.isInteger(weightG) || !Number.isInteger(heightMm) || weightG <= 0 || heightMm <= 0) {
    throw new TypeError("weight (g) and height (mm) are positive whole numbers");
  }
  const square = heightMm * heightMm;
  return Math.floor((2 * weightG * 10_000 + square) / (2 * square));
}

/** BMI (one decimal) from a weight in kg and a height in cm, as the form shows it while typing; null unless both are numbers. */
export function bmiOf(weightKg, heightCm) {
  if (typeof weightKg !== "number" || typeof heightCm !== "number" || !(weightKg > 0) || !(heightCm > 0)) return null;
  return fromScaled(bmiTenths(toScaled(weightKg, 1000), toScaled(heightCm, 10)), 10);
}

/**
 * One value's flag against its range ({ low, high } in natural units, or
 * null): LOW, NORMAL, HIGH or NO_RANGE. Compared in stored units.
 */
export function flagOf(measure, value, range) {
  const scale = MEASURE_SCALE[measure];
  if (scale === undefined) throw new TypeError("not a vital measure");
  if (!range) return "NO_RANGE";
  const v = toScaled(value, scale);
  if (v < toScaled(range.low, scale)) return "LOW";
  if (v > toScaled(range.high, scale)) return "HIGH";
  return "NORMAL";
}

/**
 * The range of each measure for a patient of `ageYears` in a range set's
 * ranges ([{ measure, ageMinYears, ageMaxYears (null: no upper bound), low,
 * high }], natural units): { MEASURE: { low, high } } for the measures that
 * have one. A patient whose age is not known (null) gets none.
 */
export function rangesForAge(ranges, ageYears) {
  const out = {};
  if (!Number.isInteger(ageYears)) return out;
  for (const r of ranges ?? []) {
    if (ageYears >= r.ageMinYears && (r.ageMaxYears === null || ageYears <= r.ageMaxYears)) out[r.measure] = { low: r.low, high: r.high };
  }
  return out;
}

/**
 * The flags of a reading ({ bmi, systolic, diastolic, pulse, temperatureC,
 * spo2 } in natural units, null when not taken) against `byMeasure`
 * (rangesForAge's answer): { MEASURE: flag } for each value taken, and
 * nothing for a value not taken.
 */
export function vitalFlags(reading, byMeasure) {
  const flags = {};
  for (const measure of VITAL_MEASURES) {
    const value = reading[FIELD_OF_MEASURE[measure]];
    if (value === null || value === undefined) continue;
    flags[measure] = flagOf(measure, value, byMeasure?.[measure] ?? null);
  }
  return flags;
}

/** Whether any flag is LOW or HIGH (the doctor's queue marks the patient). */
export const isOutOfRange = (flags) => Object.values(flags ?? {}).some((f) => f === "LOW" || f === "HIGH");
