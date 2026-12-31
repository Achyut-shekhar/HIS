// The lab test setup form's state and what it sends. Pure. The form holds typed text; the request carries
// whole numbers for ages and the window, and limits as decimal strings or null (an empty box is null).
// The server checks everything again against the test's real parameters and names the field at fault.
import { CONTAINER_LABELS, DELTA_KINDS, PARAMETER_KINDS, RANGE_SEXES, SAMPLE_CONTAINERS } from "@his/shared/lab-rules";

export { DELTA_KINDS, PARAMETER_KINDS, RANGE_SEXES, SAMPLE_CONTAINERS };
export const CONTAINER_OPTIONS = SAMPLE_CONTAINERS.map((v) => ({ value: v, label: CONTAINER_LABELS[v] ?? v }));
export const containerWords = (v) => CONTAINER_LABELS[v] ?? "Unknown";
export const SEX_WORDS = Object.freeze({ ANY: "Any", MALE: "Male", FEMALE: "Female" });
export const sexWords = (v) => SEX_WORDS[v] ?? "Unknown";
export const KIND_WORDS = Object.freeze({ NUMERIC: "Number", TEXT: "Text" });
export const DELTA_WORDS = Object.freeze({ ABSOLUTE: "Absolute change", PERCENT: "Per cent change" });

const text = (v) => (v === null || v === undefined ? "" : String(v));
const limit = (v) => {
  const t = String(v ?? "").trim();
  return t === "" ? null : t;
};
const whole = (v) => {
  const t = String(v ?? "").trim();
  // Anything that is not whole digits is sent as typed (a string), so the server refuses it and names the field; never as null (which means "no end").
  return /^\d+$/.test(t) ? Number(t) : t === "" ? null : t;
};

let n = 0;
export const rowId = () => `r${++n}`;

export const blankParameter = () => ({ id: rowId(), code: "", name: "", unit: "", kind: "NUMERIC", decimals: "1" });
export const blankRange = (parameterCode = "") => ({ id: rowId(), parameterCode, sex: "ANY", ageMinDays: "0", ageMaxDays: "", low: "", high: "" });
export const blankRule = (parameterCode = "") => ({ id: rowId(), parameterCode, criticalLow: "", criticalHigh: "", deltaKind: "", deltaThreshold: "", deltaWindowDays: "" });

/** Form rows from a definition's current set. */
export const rangeRows = (ranges) =>
  ranges.map((r) => ({ id: rowId(), parameterCode: r.parameterCode, sex: r.sex, ageMinDays: text(r.ageMinDays), ageMaxDays: text(r.ageMaxDays), low: text(r.low), high: text(r.high) }));
export const ruleRows = (rules) =>
  rules.map((r) => ({
    id: rowId(),
    parameterCode: r.parameterCode,
    criticalLow: text(r.criticalLow),
    criticalHigh: text(r.criticalHigh),
    deltaKind: text(r.deltaKind),
    deltaThreshold: text(r.deltaThreshold),
    deltaWindowDays: text(r.deltaWindowDays),
  }));

export const rangeBody = (r) => ({ parameterCode: r.parameterCode.trim(), sex: r.sex, ageMinDays: whole(r.ageMinDays), ageMaxDays: whole(r.ageMaxDays), low: limit(r.low), high: limit(r.high) });
export const ruleBody = (r) => ({
  parameterCode: r.parameterCode.trim(),
  criticalLow: limit(r.criticalLow),
  criticalHigh: limit(r.criticalHigh),
  deltaKind: r.deltaKind === "" ? null : r.deltaKind,
  deltaThreshold: limit(r.deltaThreshold),
  deltaWindowDays: whole(r.deltaWindowDays),
});
/** A rules row with nothing in it is not sent. */
export const isEmptyRule = (r) => r.criticalLow.trim() === "" && r.criticalHigh.trim() === "" && r.deltaKind === "" && r.deltaThreshold.trim() === "" && r.deltaWindowDays.trim() === "";
const keep = (rules) => rules.filter((r) => !isEmptyRule(r)).map(ruleBody);

export const parameterBody = (p) => ({ code: p.code.trim(), name: p.name.trim(), unit: limit(p.unit), kind: p.kind, decimals: p.kind === "TEXT" ? 0 : whole(p.decimals) });

/** DEFINITION_CREATE for the service. */
export function definitionCreate(serviceId, f) {
  const textCodes = new Set(f.parameters.filter((p) => p.kind === "TEXT").map((p) => p.code.trim().toUpperCase()));
  return {
    op: "DEFINITION_CREATE",
    serviceId,
    container: f.container,
    needsPathologist: f.needsPathologist,
    parameters: f.parameters.map(parameterBody),
    // A text parameter has no ranges or limits: those rows are left out.
    ranges: f.ranges.filter((r) => !textCodes.has(r.parameterCode.trim().toUpperCase())).map(rangeBody),
    rules: keep(f.rules.filter((r) => !textCodes.has(r.parameterCode.trim().toUpperCase()))),
  };
}
export const rangeSet = (definition, baseVersion, f) => ({ op: "RANGE_SET", definitionId: definition.id, baseVersion, ranges: f.ranges.map(rangeBody), rules: keep(f.rules) });
export const definitionUpdate = (definition, needsPathologist) => ({ op: "DEFINITION_UPDATE", definitionId: definition.id, needsPathologist });

/** "0 to under 365 days", "from 18250 days" for an age band. */
export function ageBandWords(r) {
  const from = Number(r.ageMinDays);
  if (r.ageMaxDays === null || r.ageMaxDays === undefined || r.ageMaxDays === "") return from === 0 ? "All ages" : `From ${from} days`;
  return `${from} to under ${r.ageMaxDays} days`;
}
