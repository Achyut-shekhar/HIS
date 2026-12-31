// The Record vitals form, and how a set of vitals is written on screen. Pure.
//
// - Every value is optional; at least one is needed. Natural units: height (cm,
//   at most 1 decimal), weight (kg, up to 3 decimals), BP in whole mmHg (both
//   or neither, diastolic below systolic), pulse (/min), SpO2 (%), temperature
//   in °C or °F (1 decimal, sent as { value, unit }, stored in °C).
// - Clinical ranges and flags are shared through @his/shared/vitals; BMI is
//   computed as you type via bmiOf() and recomputed on the server.
import { recordVitalsRequest } from "@his/shared/contracts/clinical";
import {
  bmiOf,
  FIELD_OF_MEASURE,
  flagOf,
  fromScaled,
  hasAtMostDecimals,
  isOutOfRange,
  MEASURE_SCALE,
  temperatureCTenthsOf,
  VITAL_LIMITS,
  VITAL_MEASURES,
} from "@his/shared/vitals";

/** The measures, in the order the screens show them. `field` is the API's (natural units). */
export const MEASURES = Object.freeze([
  Object.freeze({ measure: "HEIGHT", field: "heightCm", label: "Height", unit: "cm", decimals: 1 }),
  Object.freeze({ measure: "WEIGHT", field: "weightKg", label: "Weight", unit: "kg", decimals: 3 }),
  Object.freeze({ measure: "BMI", field: "bmi", label: "BMI", unit: "", decimals: 1 }),
  Object.freeze({ measure: "SYSTOLIC", field: "systolic", label: "Systolic BP", unit: "mmHg", decimals: 0 }),
  Object.freeze({ measure: "DIASTOLIC", field: "diastolic", label: "Diastolic BP", unit: "mmHg", decimals: 0 }),
  Object.freeze({ measure: "PULSE", field: "pulse", label: "Pulse", unit: "/min", decimals: 0 }),
  Object.freeze({ measure: "TEMPERATURE", field: "temperatureC", label: "Temperature", unit: "°C", decimals: 1 }),
  Object.freeze({ measure: "SPO2", field: "spo2", label: "SpO2", unit: "%", decimals: 0 }),
]);

/** Measures the clinical ranges apply to (height and weight alone are never flagged). */
export const FLAGGED_MEASURES = VITAL_MEASURES;
const FIXED_DECIMALS = Object.freeze({ HEIGHT: 1, WEIGHT: 1, BMI: 1, TEMPERATURE: 1 });

export const EMPTY_VITALS = Object.freeze({ heightCm: "", weightKg: "", systolic: "", diastolic: "", pulse: "", temperature: "", spo2: "", unit: "C" });

const LIMITS = Object.freeze({
  heightCm: { min: VITAL_LIMITS.heightMm.min / 10, max: VITAL_LIMITS.heightMm.max / 10, decimals: 1 },
  weightKg: { min: VITAL_LIMITS.weightG.min / 1000, max: VITAL_LIMITS.weightG.max / 1000, decimals: 3 },
  systolic: { min: VITAL_LIMITS.systolic.min, max: VITAL_LIMITS.systolic.max, decimals: 0 },
  diastolic: { min: VITAL_LIMITS.diastolic.min, max: VITAL_LIMITS.diastolic.max, decimals: 0 },
  pulse: { min: VITAL_LIMITS.pulse.min, max: VITAL_LIMITS.pulse.max, decimals: 0 },
  temperatureC: { min: VITAL_LIMITS.temperatureCTenths.min / 10, max: VITAL_LIMITS.temperatureCTenths.max / 10, decimals: 1 },
  temperatureF: { min: 77, max: 113, decimals: 1 },
  spo2: { min: VITAL_LIMITS.spo2.min, max: VITAL_LIMITS.spo2.max, decimals: 0 },
});

const NUMBER_RE = /^\d+(?:\.\d+)?$/;

/** °F (one decimal) for °C (e.g. 37.0 -> 98.6). */
export const celsiusToFahrenheit = (c) =>
  Number(new Intl.NumberFormat("en-US", { useGrouping: false, maximumFractionDigits: 1 }).format((c * 9) / 5 + 32));

function readNumber(text, { decimals, min, max }) {
  const t = typeof text === "string" ? text.trim() : "";
  if (t === "") return { value: null };
  if (!NUMBER_RE.test(t)) return { error: "Enter a number" };
  const value = Number(t);
  if (!Number.isFinite(value)) return { error: "Enter a number" };
  if (!hasAtMostDecimals(value, decimals)) {
    return { error: decimals === 0 ? "Enter a whole number" : `Use at most ${decimals} decimal${decimals > 1 ? "s" : ""}` };
  }
  if (value < min || value > max) return { error: `Enter a value from ${min} to ${max}` };
  return { value };
}

/**
 * The values the form has now, in natural units, as far as they can be read
 * (a value with a mistake is null), with the BMI and temperature in °C.
 */
export function readVitals(values) {
  const { reading } = checkVitals(values, { partial: true });
  return reading;
}

/**
 * { body } to send to POST /opd/visits/:id/vitals (or { errors: { field: words } }).
 * With partial, also returns `reading` in natural units for live flags & BMI.
 */
export function checkVitals(values, { partial = false } = {}) {
  const errors = {};
  const read = (field, opts) => {
    const r = readNumber(values[field], opts);
    if (r.error) errors[field] = r.error;
    return r.value ?? null;
  };
  const heightCm = read("heightCm", LIMITS.heightCm);
  const weightKg = read("weightKg", LIMITS.weightKg);
  const systolic = read("systolic", LIMITS.systolic);
  const diastolic = read("diastolic", LIMITS.diastolic);
  const pulse = read("pulse", LIMITS.pulse);
  const unit = values.unit === "F" ? "F" : "C";
  const tempValue = read("temperature", unit === "F" ? LIMITS.temperatureF : LIMITS.temperatureC);
  const spo2 = read("spo2", LIMITS.spo2);

  if (systolic !== null && diastolic !== null && diastolic >= systolic) errors.diastolic = "The diastolic pressure must be below the systolic";
  if (!errors.systolic && !errors.diastolic) {
    if (systolic !== null && diastolic === null) errors.diastolic = "Enter both the systolic and the diastolic pressure";
    if (diastolic !== null && systolic === null) errors.systolic = "Enter both the systolic and the diastolic pressure";
  }

  let temperatureC = null;
  if (tempValue !== null) {
    const cTenths = temperatureCTenthsOf({ value: tempValue, unit });
    if (cTenths < VITAL_LIMITS.temperatureCTenths.min || cTenths > VITAL_LIMITS.temperatureCTenths.max) {
      errors.temperature = unit === "F" ? "Enter a temperature from 77.0 to 113.0 °F" : "Enter a temperature from 25.0 to 45.0 °C";
    } else {
      temperatureC = fromScaled(cTenths, MEASURE_SCALE.TEMPERATURE);
    }
  }

  const bmi = bmiOf(weightKg, heightCm);
  const reading = { heightCm, weightKg, bmi, systolic, diastolic, pulse, temperatureC, spo2 };

  const body = {
    heightCm,
    weightKg,
    systolic,
    diastolic,
    pulse,
    temperature: tempValue === null ? null : { value: tempValue, unit },
    spo2,
  };
  if (partial) return { reading, body, errors };
  if (Object.keys(errors).length > 0) return { errors };
  const parsed = recordVitalsRequest.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { errors: first?.path?.length ? { [first.path[0] === "temperature" ? "temperature" : first.path[0]]: first.message } : { form: first?.message ?? "Enter at least one value" } };
  }
  return { body: parsed.data, reading };
}

/** LOW, HIGH or NORMAL for a natural-unit value against { low, high }; NO_RANGE without one; null without a value. */
export function flagAgainst(measure, value, range) {
  if (value === null || value === undefined || !FLAGGED_MEASURES.includes(measure)) return null;
  return flagOf(measure, value, range ?? null);
}

function formatDecimals(value, decimals) {
  return new Intl.NumberFormat("en-US", {
    useGrouping: false,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

/** A natural-unit value as text without its unit ("70.5", "24.2", "38.4", "120"); "" without one. */
export function valueText(measure, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  if (measure === "WEIGHT") {
    const rounded = new Intl.NumberFormat("en-US", { useGrouping: false, maximumFractionDigits: 3 }).format(value);
    const num = Number(rounded);
    return Number.isInteger(num * 10) ? formatDecimals(num, 1) : String(num);
  }
  const fixed = FIXED_DECIMALS[measure];
  return fixed ? formatDecimals(value, fixed) : String(value);
}

/** "36.1–37.2 °C", "90–139 mmHg": a range in natural units. */
export function rangeText(measure, range) {
  const m = MEASURES.find((x) => x.measure === measure);
  const text = `${valueText(measure, range.low)}–${valueText(measure, range.high)}`;
  return m?.unit ? `${text} ${m.unit}` : text;
}

export const FLAG_WORDS = Object.freeze({ LOW: "LOW", HIGH: "HIGH", NORMAL: "In range", NO_RANGE: "No range for this age" });

/** Whether any of a set's flags is LOW or HIGH. */
export const isFlagged = isOutOfRange;
export { FIELD_OF_MEASURE };
