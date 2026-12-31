// The facilities routes: the three builders' arrays combined (slice 32). Mounted by app/routes.jsx beside the workforce routes. URLs carry only ids (random
// UUIDs), months and fixed words: never a description, a place, a name or anything typed.
import { facilitiesAssetRoutes } from "./asset-routes.jsx";
import { facilitiesCleaningRoutes } from "./cleaning-routes.jsx";
import { facilitiesComplianceRoutes } from "./compliance-routes.jsx";
import { facilitiesRequestRoutes } from "./requests-routes.jsx";
import { facilitiesUpkeepRoutes } from "./upkeep-routes.jsx";
import { facilitiesWasteRoutes } from "./waste-routes.jsx";
import { FACILITIES_PERMISSIONS } from "./permissions.js";

export { FACILITIES_PERMISSIONS };

// Slice 33 (Facilities 3 to 5): cleaning, waste and compliance (licences, duties, calendar, alerts) arrays, one builder each.
export const facilitiesRoutes = [...facilitiesRequestRoutes, ...facilitiesAssetRoutes, ...facilitiesUpkeepRoutes, ...facilitiesCleaningRoutes, ...facilitiesWasteRoutes, ...facilitiesComplianceRoutes];
