// Public API of the platform admin API (staff logins, their sessions and role
// grants; spec section 4, Admin): everything else imports from here.
//
// It is a platform feature mounted like a module, at /admin: createModules()
// (src/modules/index.js) lists it with the hospital modules, as it does
// /approvals. Platform never imports a module, so the hr module reaches the
// access rules below (the last IT administrator, D3, and the NOTIFY that
// makes access changes apply at once, D5) through this file.
import { adminRoutes } from "./admin.routes.js";
import { privilegedAccessKind } from "./privileged-access.kind.js";

/** The /admin module for createApp, registering platform.privileged_access on `approvals`. */
export function createAdminModule({ approvals } = {}) {
  if (!approvals || typeof approvals.registerKind !== "function" || typeof approvals.requestApproval !== "function") {
    throw new TypeError("createAdminModule needs the app's approvals engine: createAdminModule({ approvals })");
  }
  approvals.registerKind(privilegedAccessKind);
  return { path: "/admin", router: (deps) => adminRoutes({ ...deps, approvals }) };
}

export { ADMIN_ROLE, ADMINS_LOCK, adminCounts, assertNotLastAdmin, endAllSessionsOf, lastAdmin, lockAdmins, notifyUserAccess } from "./access.js";
export { ADMIN_EVENT } from "./logins.service.js";
