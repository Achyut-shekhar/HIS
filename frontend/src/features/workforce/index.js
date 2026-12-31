// The workforce feature (slice 30, Hospital HR 3 to 5): rosters and staffing norms, attendance and the punch import, leave, shift swaps and My shifts and
// leave. Other features and the app reach it only through this file.
//
// Builders: roster-routes.jsx (rosters, staffing norms), attendance-routes.jsx (attendance, import; the Staff this shift card) and leave-routes.jsx (leave,
// swaps, My shifts and leave; the two approval Reviews). Each fills its own array and its own folder; routes.jsx combines the three. Shared pieces:
// permissions.js, workforce.keys.js and words.js are fixed; add a helper in your own folder.
export { WORKFORCE_PERMISSIONS, mayReadNorms, workforceRoutes } from "./routes.jsx";
export { useExpiredCount } from "./renewals/renewals.queries.js";
export { workforceKeys } from "./workforce.keys.js";
export { StaffThisShiftCard } from "./shift-card/StaffThisShiftCard.jsx";
