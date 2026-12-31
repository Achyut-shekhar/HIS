// The Stores routes: the three builders' arrays combined (slice 29). Mounted by app/routes.jsx beside the pharmacy routes. URLs carry only ids (random
// UUIDs) and fixed words: never a name, a UHID or anything typed.
import { STORES_PERMISSIONS } from "./permissions.js";
import { storesMastersRoutes } from "./masters-routes.jsx";
import { storesPurchaseRoutes } from "./purchase-routes.jsx";
import { storesStockRoutes } from "./stock-routes.jsx";

export { STORES_PERMISSIONS };

export const storesRoutes = [...storesMastersRoutes, ...storesPurchaseRoutes, ...storesStockRoutes];
