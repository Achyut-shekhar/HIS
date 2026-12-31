// The Retention screen, lazy-loaded. It needs a grant of records.retention.read (the server checks the same on every request).
// URLs carry only fixed words: /records/retention.
import { RequirePermission } from "../../platform/auth/index.js";
import { RETENTION_PERMISSIONS } from "./permissions.js";

export const retentionRoutes = [
  {
    element: <RequirePermission code={RETENTION_PERMISSIONS.read} />,
    children: [{ path: "/records/retention", lazy: async () => ({ Component: (await import("./RetentionPage.jsx")).RetentionPage }) }],
  },
];
