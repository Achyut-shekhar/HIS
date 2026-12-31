// The workforce routes: the three builders' arrays combined (slice 30). Mounted by app/routes.jsx beside the stores routes. URLs carry only ids (random
// UUIDs), dates and fixed words: never a name, a reason or anything typed.
import { workforceAttendanceRoutes } from "./attendance-routes.jsx";
import { workforceLeaveRoutes } from "./leave-routes.jsx";
import { workforceExitRoutes } from "./exit-routes.jsx";
import { workforceRenewalRoutes } from "./renewal-routes.jsx";
import { workforceTrainingRoutes } from "./training-routes.jsx";
import { workforceRosterRoutes } from "./roster-routes.jsx";
import { WORKFORCE_PERMISSIONS, mayReadNorms } from "./permissions.js";

export { WORKFORCE_PERMISSIONS, mayReadNorms };

export const workforceRoutes = [...workforceRosterRoutes, ...workforceAttendanceRoutes, ...workforceLeaveRoutes, ...workforceTrainingRoutes, ...workforceRenewalRoutes, ...workforceExitRoutes];
