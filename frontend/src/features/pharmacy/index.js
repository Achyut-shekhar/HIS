// The pharmacy feature: goods receipt, stock, near expiry, dispensing from an
// e-prescription, hand-over, bounces and the H1 and narcotic registers (slice 8).
// Other features and the app reach it only through this file. It uses OPD (the
// drug words); OPD never imports it (it links to the Dispense form by address),
// and billing uses its keys.
export { PHARMACY_PERMISSIONS, pharmacyRoutes } from "./routes.jsx";
export { pharmacyKeys } from "./pharmacy.keys.js";
