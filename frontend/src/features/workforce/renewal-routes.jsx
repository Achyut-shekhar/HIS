// Workforce routes for renewals (slice 31, Hospital HR 6 to 8). Each is a route object with a lazy page behind a guard; URLs carry only fixed words.
// - /workforce/renewals: Renewals (hr.renewal.read).
// - /workforce/expired-registrations: Expired registrations, with Acknowledge where the server's youCan says so (hr.renewal.read).
import { RequirePermission } from "../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS } from "./permissions.js";

export const workforceRenewalRoutes = [
  {
    element: <RequirePermission code={WORKFORCE_PERMISSIONS.renewalRead} hospitalWide />,
    children: [
      { path: "/workforce/renewals", lazy: async () => ({ Component: (await import("./renewals/RenewalsPage.jsx")).RenewalsPage }) },
      { path: "/workforce/expired-registrations", lazy: async () => ({ Component: (await import("./renewals/ExpiredRegistrationsPage.jsx")).ExpiredRegistrationsPage }) },
    ],
  },
];
