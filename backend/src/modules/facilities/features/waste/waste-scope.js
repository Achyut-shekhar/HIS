// Who sees and acts on which unit's biomedical waste (spec E1, E3, E7). The caller is the one internal/facilities-common.js loadCaller makes; a grant is { all, units: Set }.
//   record   facilities.waste.record for the unit (the waste in-charge holds it hospital-wide)
//   see      facilities.waste.read or facilities.waste.record, hospital-wide or for the units of the grant
//   in-charge  facilities.waste.handover held hospital-wide: corrects any entry, keeps the operators, makes handovers
// An entry or unit outside the caller's units is 404 (a guessed id says nothing). The handover log and the handovers themselves are hospital-wide (they list every unit's entries).
import { covers, coveredUnits, holdsAll } from "../../internal/requests-scope.js";

export const WASTE_RECORD = "facilities.waste.record";
export const WASTE_READ = "facilities.waste.read";
export const WASTE_HANDOVER = "facilities.waste.handover";
export const SEE_CODES = Object.freeze([WASTE_READ, WASTE_RECORD]);

export const isIncharge = (caller) => holdsAll(caller, WASTE_HANDOVER);
/** The unit ids the caller sees through any of `codes`: null = every unit, [] = none. The in-charge sees every unit. */
export function visibleUnits(caller, codes = SEE_CODES) {
  if (isIncharge(caller)) return null;
  const ids = new Set();
  for (const code of codes) {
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
export const mayRecordUnit = (caller, unitId) => covers(caller, WASTE_RECORD, unitId);
