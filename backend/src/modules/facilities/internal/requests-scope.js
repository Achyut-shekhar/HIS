// Who may see and act on a maintenance request (spec E1, E2). The caller is the one internal/facilities-common.js loadCaller makes. A grant is { all, units: Set }.
//   read    the raiser, the assignee, a holder of facilities.request.read (any scope: the units of a unit-only grant), or a holder of facilities.request.sign_off for the request's unit
//   manage  facilities.request.manage AND the live role for the request's kind: the facilities manager for every category but BIOMEDICAL, the biomedical engineer for BIOMEDICAL only
//   sign-off  facilities.request.sign_off covering the request's unit (a hospital-wide grant covers every unit: a hospital decision, FA5)
export const REQUEST_READ = "facilities.request.read";
export const REQUEST_MANAGE = "facilities.request.manage";
export const REQUEST_WORK = "facilities.request.work";
export const REQUEST_SIGN_OFF = "facilities.request.sign_off";
export const MAINTENANCE_RECORD = "facilities.maintenance.record";

const grantOf = (caller, code) => caller.perms.get(code) ?? null;
/** Whether the caller's grant of `code` covers `unitId`. */
export function covers(caller, code, unitId) {
  const g = grantOf(caller, code);
  return Boolean(g && (g.all === true || (unitId && g.units.has(unitId))));
}
/** The unit ids a grant covers: null = every unit, [] = none. */
export function coveredUnits(caller, code) {
  const g = grantOf(caller, code);
  if (!g) return [];
  return g.all ? null : [...g.units];
}
export const holdsAll = (caller, code) => grantOf(caller, code)?.all === true;

/** header: { raisedById, assigneeId, unitId }. */
export function mayReadRequest(caller, header) {
  if (caller.staffId && (header.raisedById === caller.staffId || header.assigneeId === caller.staffId)) return true;
  return covers(caller, REQUEST_READ, header.unitId) || covers(caller, REQUEST_SIGN_OFF, header.unitId);
}
/** Whether the caller manages requests of this category (the permission plus the live role for the kind of work). */
export function mayManageCategory(caller, category) {
  if (!caller.perms.has(REQUEST_MANAGE)) return false;
  return category === "BIOMEDICAL" ? caller.kinds.has("BIOMEDICAL") : caller.kinds.has("FACILITY");
}
export const maySignOffUnit = (caller, unitId) => covers(caller, REQUEST_SIGN_OFF, unitId);
