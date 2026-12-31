// The route guard for "any of these hospital-wide permissions" (an unknown code throws when the router is built).
import { requirePermission } from "#platform/authz/permissions.js";
import { problems } from "#platform/http/problem.js";

export const anyHospitalWide = (...codes) => {
  for (const code of codes) requirePermission(code, { hospitalWide: true });
  return (req, res, next) => {
    if (!codes.some((code) => req.auth?.permissions?.get(code)?.all === true)) throw problems.forbidden();
    next();
  };
};
