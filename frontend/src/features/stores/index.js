// The Stores feature (slice 29): indents and issue, receiving transfers, purchase orders and goods receipt against an order, Below reorder level and
// reorder levels, rate contracts, stock counts, adjustments and expired stock, purchase approval limits, non-formulary requests and the formulary review.
// Other features and the app reach it only through this file. It may use the pharmacy feature's keys (stock) and billing's money pieces; the pharmacy
// feature never imports it.
//
// Builders: masters-routes.jsx (reorder levels, rate contracts, approval limits, formulary review, non-formulary), purchase-routes.jsx (purchase orders,
// goods receipt against an order, Below reorder level) and stock-routes.jsx (indents, issue, transfers, counts, adjustments, expired). Each fills its
// own array and its own folder; routes.jsx combines the three.
export { STORES_PERMISSIONS } from "./permissions.js";
export { storesRoutes } from "./routes.jsx";
export { storesKeys } from "./stores.keys.js";
export { RequestNonFormularyButton } from "./non-formulary/RequestNonFormularyButton.jsx";
