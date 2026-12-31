// The facilities feature (slice 32, Facilities 1 and 2): maintenance requests, the asset register, preventive maintenance and calibration, service contracts and
// breakdowns with downtime. Other features and the app reach it only through this file.
//
// Builders: requests-routes.jsx (requests, My work, Sign off, Critical maintenance, Priority limits, My maintenance requests), asset-routes.jsx (the register and
// the asset page) and upkeep-routes.jsx (PM and calibration due, Contracts ending, Breakdowns, the downtime report; the body of assets/AssetUpkeepCards.jsx).
// Each fills its own array and its own folder; routes.jsx combines the three. Shared pieces: permissions.js, facilities.keys.js and words.js are fixed; add
// a helper in your own folder.
export { FACILITIES_PERMISSIONS, facilitiesRoutes } from "./routes.jsx";
export { facilitiesKeys } from "./facilities.keys.js";
export { AssetUpkeepCards } from "./assets/AssetUpkeepCards.jsx";
export { useFacilitiesMenuCounts } from "./menu-counts.js";
