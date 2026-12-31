// Who sees and acts on which unit's cleaning (spec E1, E7). The caller is the one internal/facilities-common.js loadCaller makes; a grant is { all, units: Set }.
//   see      any of facilities.cleaning.read, .work, .request (hospital-wide or the units of the grant) or .manage (hospital-wide only: the supervisor sees every unit)
//   work     facilities.cleaning.work for the round's unit
//   request  facilities.cleaning.request for the unit, or facilities.cleaning.manage
//   manage   facilities.cleaning.manage held hospital-wide (a unit-only grant of it gives nothing)
// A round or area outside the caller's units is 404 (a guessed id says nothing); one the caller sees but may not act on is 403.
import { covers, coveredUnits, holdsAll } from "../../internal/requests-scope.js";

export const CLEAN_READ = "facilities.cleaning.read";
export const CLEAN_MANAGE = "facilities.cleaning.manage";
export const CLEAN_WORK = "facilities.cleaning.work";
export const CLEAN_REQUEST = "facilities.cleaning.request";
export const SEE_CODES = Object.freeze([CLEAN_READ, CLEAN_WORK, CLEAN_REQUEST, CLEAN_MANAGE]);
export const READ_CODES = Object.freeze([CLEAN_READ, CLEAN_MANAGE]);

export const mayManage = (caller) => holdsAll(caller, CLEAN_MANAGE);
/** The unit ids the caller sees through any of `codes`: null = every unit, [] = none. */
export function visibleUnits(caller, codes = SEE_CODES) {
  const ids = new Set();
  for (const code of codes) {
    if (code === CLEAN_MANAGE) {
      if (mayManage(caller)) return null;
      continue;
    }
    const units = coveredUnits(caller, code);
    if (units === null) return null;
    for (const u of units) ids.add(u);
  }
  return [...ids];
}
export const canSeeUnit = (caller, unitId, codes = SEE_CODES) => {
  const v = visibleUnits(caller, codes);
  return v === null || v.includes(unitId);
};
export const mayWorkUnit = (caller, unitId) => covers(caller, CLEAN_WORK, unitId);
export const mayRequestUnit = (caller, unitId) => covers(caller, CLEAN_REQUEST, unitId) || mayManage(caller);
