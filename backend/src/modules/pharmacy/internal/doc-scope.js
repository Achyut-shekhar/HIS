// Small helpers of the stores documents (slice 29, part 3): the number of a document, and what a caller's grant covers. A grant for a unit covers that unit's own indents, stores and
// issues; a hospital-wide grant covers every unit (shared contracts/stores.js header).
import { financialYearLabel } from "@his/shared/dates";
import { nextInSeries } from "#platform/numbering/series.js";

/** IND/2026-27/000001 from a prefix, a hospital date and the counter's value. */
export function docNumber(prefix, date, value) {
  const label = financialYearLabel(date); // "2627"
  return `${prefix}/20${label.slice(0, 2)}-${label.slice(2)}/${String(value).padStart(6, "0")}`;
}

/** The next number of a series (the financial year restarts it). Take it LAST among the locks of a transaction: the counter row is locked to the commit. */
export async function nextDocNumber(tx, { series, prefix, today }) {
  return docNumber(prefix, today, await nextInSeries(tx, { series, period: financialYearLabel(today) }));
}

/** The caller's grant of a permission: { all, units: Set } or null. */
export const grantOf = (caller, code) => caller?.permissions?.get(code) ?? null;
/** Whether the caller's grant of `code` covers `unitId`. */
export function covers(caller, code, unitId) {
  const g = grantOf(caller, code);
  return Boolean(g && (g.all === true || (unitId && g.units.has(unitId))));
}
/** Whether the caller holds `code` hospital-wide. */
export const holdsAll = (caller, code) => grantOf(caller, code)?.all === true;
/** The unit ids a grant of `code` covers: null = every unit, [] = none. */
export function coveredUnits(caller, code) {
  const g = grantOf(caller, code);
  if (!g) return [];
  return g.all ? null : [...g.units];
}
/** Union of the covered units of several permissions: null when any covers every unit. */
export function coveredUnitsAny(caller, codes) {
  const all = new Set();
  for (const code of codes) {
    const u = coveredUnits(caller, code);
    if (u === null) return null;
    for (const x of u) all.add(x);
  }
  return [...all];
}
