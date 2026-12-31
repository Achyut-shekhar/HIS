// The result entry form of one test: the typed value of each parameter. Pure.
//
// - Values are strings, as typed ("13.5"); nothing is turned into a float. The
//   server checks them against the definition and computes the flag, range and
//   delta; this only catches an obvious slip early (a letter in a number).
// - Only parameters with a typed value are sent, as { parameter, value }; the
//   server refuses a verify while a parameter has none (result_incomplete).
import { MAX_RESULT_DECIMALS, MAX_TEXT_RESULT_LENGTH, isDecimalString } from "@his/shared/lab-rules";

/** The form's starting values, by parameter code: what the test already holds, else "". */
export function initialValues(parameters) {
  return Object.fromEntries(parameters.map((p) => [p.code, p.value ?? ""]));
}

const collapse = (s) => String(s ?? "").trim().replace(/\s+/g, " ");

/** The request values: [{ parameter, value }] for each parameter with something typed, in display order. */
export function resultValues(parameters, form) {
  return parameters
    .map((p) => ({ parameter: p.code, value: collapse(form[p.code]) }))
    .filter((v) => v.value.length > 0);
}

/** What is wrong with one typed value of `parameter`, in words; null when it is fine or empty. */
export function valueProblem(parameter, typed) {
  const value = collapse(typed);
  if (value === "") return null;
  if (parameter.kind === "NUMERIC") {
    if (!isDecimalString(value)) return `Enter a number, like 13.5 (up to ${MAX_RESULT_DECIMALS} decimal places)`;
    const allowed = Number.isInteger(parameter.decimals) ? Math.min(parameter.decimals, MAX_RESULT_DECIMALS) : MAX_RESULT_DECIMALS;
    const places = (value.split(".")[1] ?? "").length;
    return places > allowed ? `Use at most ${allowed} decimal place${allowed === 1 ? "" : "s"} for this parameter` : null;
  }
  return value.length > MAX_TEXT_RESULT_LENGTH ? `Use at most ${MAX_TEXT_RESULT_LENGTH} characters` : null;
}

/** Problems of every typed value, as { code: words }. */
export function formProblems(parameters, form) {
  const out = {};
  for (const p of parameters) {
    const problem = valueProblem(p, form[p.code]);
    if (problem) out[p.code] = problem;
  }
  return out;
}

/** Whether the typed values differ from what the test holds (so Save has something to save). */
export function isDirty(parameters, form) {
  return parameters.some((p) => collapse(form[p.code]) !== collapse(p.value));
}

/** The codes with no typed value. */
export const emptyCodes = (parameters, form) => parameters.filter((p) => collapse(form[p.code]) === "").map((p) => p.code);
