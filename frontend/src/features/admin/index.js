// The administration feature: staff records and professional registrations
// (HR) and staff logins, roles and sessions (IT). Other features and the app
// reach it only through this file.
export { ADMIN_PERMISSIONS, adminRoutes } from "./routes.jsx";
export { adminKeys } from "./admin.keys.js";
export { useLockedLogins } from "./admin.queries.js";
export { PRIVILEGED_OUTCOME_WORDS, REGISTRATION_OUTCOME_WORDS } from "./words.js";
