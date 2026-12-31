// Authorization lives here, not in each route. Permissions come from role
// grants, each either hospital-wide or for one unit, and are loaded on the
// server for every request (cached with the session), never read from a token.
import { PROBLEM } from "@his/shared/problems";
import { isPermission, unitKindAllows } from "@his/shared/permissions";
import { problems } from "../http/problem.js";

/**
 * Map of permission code -> { all: boolean, units: Set<unitId> }.
 * A per-unit grant of a kind-restricted permission (shared UNIT_KIND_RESTRICTED_PERMISSIONS) counts only when
 * grant.unit.kind is an allowed kind; a grant without unit kind information does not count (the safe default).
 */
export function buildPermissions(grants) {
  const map = new Map();
  for (const grant of grants) {
    for (const { permission } of grant.role.permissions) {
      if (!isPermission(permission)) continue; // a code removed from the registry grants nothing
      if (grant.unitId !== null && !unitKindAllows(permission, grant.unit?.kind)) continue;
      let scope = map.get(permission);
      if (!scope) map.set(permission, (scope = { all: false, units: new Set() }));
      if (grant.unitId === null) scope.all = true;
      else scope.units.add(grant.unitId);
    }
  }
  return map;
}

export function permissionsForClient(map) {
  return [...map].map(([code, s]) => ({ code, units: s.all ? "all" : [...s.units] })).sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Route guard: requirePermission('hr.staff.manage'). The matched scope is left in
 * res.locals.scope for list filters and get-by-id checks (see inScope).
 *
 * { hospitalWide: true } refuses a grant held only for some units. Use it where
 * the records have no unit to check against (patients belong to the hospital,
 * not to a ward), so a unit-scoped grant must not quietly reach all of them.
 * An unknown option or a non-boolean throws when the router is built: a typo
 * such as { hospitalwide: true } must not silently fall back to unit scope.
 */
export function requirePermission(code, options = {}) {
  if (!isPermission(code)) throw new Error(`Unknown permission code: ${code}. Add it to shared/src/permissions.js.`);
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError(`requirePermission(${code}): options must be an object`);
  }
  const { hospitalWide = false, ...unknown } = options;
  if (typeof hospitalWide !== "boolean" || Object.keys(unknown).length > 0) {
    throw new TypeError(`requirePermission(${code}): the only option is { hospitalWide: true | false }`);
  }
  return (req, res, next) => {
    const scope = req.auth?.permissions?.get(code);
    if (!scope) throw problems.forbidden();
    if (hospitalWide && scope.all !== true) {
      throw problems.forbidden(PROBLEM.FORBIDDEN, "You hold this permission only for some units; this needs it hospital-wide");
    }
    res.locals.scope = scope;
    next();
  };
}

/** Whether a record in `unitId` is inside the caller's scope for a permission. */
export function inScope(scope, unitId) {
  return Boolean(scope && (scope.all || (unitId && scope.units.has(unitId))));
}
