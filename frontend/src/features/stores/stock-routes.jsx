// Stores routes for indents, issue, receiving transfers, stock counts, adjustments (slice 29, stock builder). Each is a route object with a lazy page
// and a guard; URLs carry only ids (random UUIDs) and fixed words, never patient data. Indent, count, acknowledge and receive are granted per unit, so
// their guards let through a grant for any unit (RequireAny); the server scopes every list and answers 404 outside a person's units.
import { RequireAny } from "./stock/RequireAny.jsx";
import { STORES_PERMISSIONS as P } from "./permissions.js";

const page = (load, name) => ({ lazy: async () => ({ Component: (await load())[name] }) });

export const storesStockRoutes = [
  {
    element: <RequireAny codes={[P.indentRead, P.indentCreate, P.issue]} />,
    children: [
      { path: "/stores/indents", ...page(() => import("./indents/IndentsPage.jsx"), "IndentsPage") },
      { path: "/stores/indents/:indentId", ...page(() => import("./indents/IndentViewPage.jsx"), "IndentViewPage") },
      { path: "/stores/issues/:issueId", ...page(() => import("./issue/IssueViewPage.jsx"), "IssueViewPage") },
    ],
  },
  {
    element: <RequireAny codes={[P.indentCreate]} />,
    children: [{ path: "/stores/indents/new", ...page(() => import("./indents/IndentNewPage.jsx"), "IndentNewPage") }],
  },
  {
    // The list of waiting indents and issues made opens for a reader of indents too (the materials manager sees shortfalls); only the store keeper issues.
    element: <RequireAny codes={[P.issue, P.indentRead]} />,
    children: [{ path: "/stores/issue", ...page(() => import("./issue/IssueWaitingPage.jsx"), "IssueWaitingPage") }],
  },
  {
    element: <RequireAny codes={[P.issue]} />,
    children: [
      { path: "/stores/issue/:indentId", ...page(() => import("./issue/IssuePage.jsx"), "IssuePage") },
    ],
  },
  {
    element: <RequireAny codes={[P.countDo]} />,
    children: [
      { path: "/stores/transfers", ...page(() => import("./transfers/ReceiveTransfersPage.jsx"), "ReceiveTransfersPage") },
      { path: "/stores/transfers/:transferId", ...page(() => import("./transfers/TransferPage.jsx"), "TransferPage") },
    ],
  },
  {
    element: <RequireAny codes={[P.countDo, P.adjustmentApprove]} />,
    children: [
      { path: "/stores/counts", ...page(() => import("./counts/CountsPage.jsx"), "CountsPage") },
      { path: "/stores/counts/:countId", ...page(() => import("./counts/CountPage.jsx"), "CountPage") },
      { path: "/stores/adjustments", ...page(() => import("./adjustments/AdjustmentsPage.jsx"), "AdjustmentsPage") },
      { path: "/stores/adjustments/:adjustmentId", ...page(() => import("./adjustments/AdjustmentPage.jsx"), "AdjustmentPage") },
    ],
  },
];
