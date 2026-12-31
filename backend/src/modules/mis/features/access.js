// Route guard for a route open to the holders of any of several permissions (slice 37: the monthly pack and the scorecards have more than one reader). Each one must be hospital-wide: a pack has no unit.
import { isPermission } from "@his/shared/permissions";
import { problems } from "#platform/http/problem.js";

export function requireAnyOf(codes) {
  for (const code of codes) if (!isPermission(code)) throw new Error(`Unknown permission code: ${code}. Add it to shared/src/permissions.js.`);
  return (req, res, next) => {
    if (!codes.some((code) => req.auth?.permissions?.get(code)?.all === true)) throw problems.forbidden();
    next();
  };
}
