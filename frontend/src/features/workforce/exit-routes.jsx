// Workforce routes for exit (slice 31, Hospital HR 6 to 8; the exits builder). Each is a route object with a lazy page behind a guard (RequirePermission with
// WORKFORCE_PERMISSIONS codes from ./permissions.js); URLs carry only fixed words and ids (random UUIDs), never a name or anything typed.
// - /workforce/exits: Exits (hr.exit.read); /workforce/exits/:exitId: one exit (same guard). The Exit card is on the staff page (/admin/staff/:staffId).
// - /workforce/clearance: Clearance (hr.exit.clear).
import { RequirePermission } from "../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS } from "./permissions.js";

export const workforceExitRoutes = [
  {
    element: <RequirePermission code={WORKFORCE_PERMISSIONS.exitRead} hospitalWide />,
    children: [
      { path: "/workforce/exits", lazy: async () => ({ Component: (await import("./exits/ExitsPage.jsx")).ExitsPage }) },
      { path: "/workforce/exits/:exitId", lazy: async () => ({ Component: (await import("./exits/ExitPage.jsx")).ExitPage }) },
    ],
  },
  {
    element: <RequirePermission code={WORKFORCE_PERMISSIONS.exitClear} hospitalWide />,
    children: [{ path: "/workforce/clearance", lazy: async () => ({ Component: (await import("./exits/ClearancePage.jsx")).ClearancePage }) }],
  },
];
