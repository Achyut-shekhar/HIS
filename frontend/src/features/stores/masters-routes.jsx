// Stores routes for rate contracts, purchase approval limits and the formulary review (slice 29, masters builder). Each is a route object with a lazy
// page behind a RequirePermission guard (a hospital-wide grant: these are hospital-wide records); URLs carry only fixed words, never patient data.
// - /stores/rate-contracts (pharmacy.rate_contract.read), /stores/purchase-limits (pharmacy.approval_limit.read),
//   /stores/formulary-review (pharmacy.formulary_review.read).
import { RequirePermission } from "../platform/auth/index.js";
import { STORES_PERMISSIONS } from "./permissions.js";

export const storesMastersRoutes = [
  {
    element: <RequirePermission code={STORES_PERMISSIONS.rateContractRead} hospitalWide />,
    children: [{ path: "/stores/rate-contracts", lazy: async () => ({ Component: (await import("./rate-contracts/RateContractsPage.jsx")).RateContractsPage }) }],
  },
  {
    element: <RequirePermission code={STORES_PERMISSIONS.approvalLimitRead} hospitalWide />,
    children: [{ path: "/stores/purchase-limits", lazy: async () => ({ Component: (await import("./limits/PurchaseLimitsPage.jsx")).PurchaseLimitsPage }) }],
  },
  {
    element: <RequirePermission code={STORES_PERMISSIONS.formularyReviewRead} hospitalWide />,
    children: [{ path: "/stores/formulary-review", lazy: async () => ({ Component: (await import("./formulary-review/FormularyReviewPage.jsx")).FormularyReviewPage }) }],
  },
];
