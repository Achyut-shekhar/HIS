// A lab test's ranges and limits as words, one block per parameter, shared by the definition view and the
// approval's old-against-new table. Pure.
import { ageBandWords, DELTA_WORDS, sexWords } from "./setup-form.js";

const num = (v, none) => (v === null || v === undefined || v === "" ? none : String(v));

/** "Male, 0 to under 365 days: 1.0 to 5.0" */
export function bandText(r) {
  const low = r.low === null || r.low === undefined || r.low === "";
  const high = r.high === null || r.high === undefined || r.high === "";
  const span = low && high ? "no limits" : low ? `up to ${r.high}` : high ? `${r.low} and above` : `${r.low} to ${r.high}`;
  return `${sexWords(r.sex)}, ${ageBandWords(r)}: ${span}`;
}

/** "Critical low 2.0; critical high 20.0; delta check: 20 (Per cent change) within 7 days", or "" when there are none. */
export function limitsText(rule) {
  if (!rule) return "";
  const parts = [];
  if (rule.criticalLow !== null && rule.criticalLow !== undefined && rule.criticalLow !== "") parts.push(`Critical low ${rule.criticalLow}`);
  if (rule.criticalHigh !== null && rule.criticalHigh !== undefined && rule.criticalHigh !== "") parts.push(`critical high ${rule.criticalHigh}`);
  if (rule.deltaKind) parts.push(`delta check: ${num(rule.deltaThreshold, "?")} (${DELTA_WORDS[rule.deltaKind] ?? rule.deltaKind}) within ${num(rule.deltaWindowDays, "?")} days`);
  const text = parts.join("; ");
  return text === "" ? "" : text.charAt(0).toUpperCase() + text.slice(1);
}

/** [{ code, name, unit, kind, bands: [text], limits: text }] in the parameters' order. */
export function perParameter(parameters, ranges, rules) {
  return parameters.map((p) => ({
    code: p.code,
    name: p.name,
    unit: p.unit ?? null,
    kind: p.kind,
    bands: (ranges ?? []).filter((r) => r.parameterCode === p.code).map(bandText),
    limits: limitsText((rules ?? []).find((r) => r.parameterCode === p.code)),
  }));
}
