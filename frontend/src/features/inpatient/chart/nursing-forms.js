// The typed text of the nursing forms as requests, and the live score preview (pure). Numbers are typed as text; an
// empty box is "not taken". The temperature is typed in degrees and sent in tenths (36.1 is 361).
import { OBSERVATION_RANGES, scoreObservation } from "@his/shared/contracts/ward-care";

const WHOLE = /^\d{1,4}$/;
const DEGREES = /^\d{1,2}([.,]\d)?$/;

/** A whole number from typed text, null when empty, NaN when it is not a whole number (the schema then refuses it). */
export function wholeOrNull(text) {
  const t = String(text ?? "").trim();
  if (t === "") return null;
  return WHOLE.test(t) ? Number(t) : Number.NaN;
}

/** Tenths of a degree from "36.5" (null when empty, NaN when it is not degrees with at most one decimal). */
export function tenthsOrNull(text) {
  const t = String(text ?? "").trim();
  if (t === "") return null;
  return DEGREES.test(t) ? Math.round(Number(t.replace(",", ".")) * 10) : Number.NaN;
}

export const OXYGEN_VALUES = Object.freeze({ "": null, AIR: false, OXYGEN: true });

export const EMPTY_OBSERVATION = Object.freeze({
  observedAtText: "",
  respiratoryRate: "",
  spo2: "",
  oxygen: "",
  systolicBp: "",
  diastolicBp: "",
  pulse: "",
  temperature: "",
  consciousness: "",
  painScore: "",
  note: "",
});

/** The measures of the form as the request fields (instant excluded). NaN marks a box that is not a valid number. */
export function observationMeasures(f) {
  return {
    respiratoryRate: wholeOrNull(f.respiratoryRate),
    spo2: wholeOrNull(f.spo2),
    onOxygen: OXYGEN_VALUES[f.oxygen] ?? null,
    systolicBp: wholeOrNull(f.systolicBp),
    diastolicBp: wholeOrNull(f.diastolicBp),
    pulse: wholeOrNull(f.pulse),
    temperatureTenths: tenthsOrNull(f.temperature),
    consciousness: f.consciousness || null,
    painScore: wholeOrNull(f.painScore),
  };
}

/** The request body (the schema fills in what is missing as null); `observedAt` is the instant already built. */
export function observationBody(f, observedAt) {
  const body = { observedAt, ...observationMeasures(f) };
  if (f.note.trim()) body.note = f.note.trim();
  return body;
}

const inRange = (v, r) => Number.isInteger(v) && v >= r.min && v <= r.max;

/**
 * The score as it will be stored, from what is typed so far: the shared rules on the measures that are valid and in
 * range (a box with something wrong counts as not taken). Always an answer of scoreObservation's shape.
 */
export function previewScore(f) {
  const m = observationMeasures(f);
  const ok = {
    respiratoryRate: inRange(m.respiratoryRate, OBSERVATION_RANGES.respiratoryRate) ? m.respiratoryRate : null,
    spo2: inRange(m.spo2, OBSERVATION_RANGES.spo2) ? m.spo2 : null,
    onOxygen: m.onOxygen,
    systolicBp: inRange(m.systolicBp, OBSERVATION_RANGES.systolicBp) ? m.systolicBp : null,
    pulse: inRange(m.pulse, OBSERVATION_RANGES.pulse) ? m.pulse : null,
    temperatureTenths: inRange(m.temperatureTenths, OBSERVATION_RANGES.temperatureTenths) ? m.temperatureTenths : null,
    consciousness: m.consciousness,
  };
  return scoreObservation(ok);
}

/** Issues of a schema failure as { field: first message }. */
export function issuesByField(error) {
  const out = {};
  for (const issue of error.issues) out[String(issue.path[0] ?? "form")] ??= issue.message;
  return out;
}
