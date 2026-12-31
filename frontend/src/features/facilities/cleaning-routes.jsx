// Facilities routes for housekeeping area schedules and cleaning rounds (slice 33, Facilities 3; ONE builder fills this array and its own folder, ./cleaning/).
// Each is a route object with a lazy page behind a guard (RequirePermission with FACILITIES_PERMISSIONS codes from ./permissions.js); URLs carry only fixed words
// and ids (random UUIDs), never anything typed. Planned: /facilities/cleaning/rounds (Cleaning rounds), /facilities/cleaning/schedules (Cleaning schedules),
// /facilities/cleaning/compliance (Cleaning compliance), /facilities/cleaning/extra (Extra cleaning).
import { RequirePermission } from "../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "./permissions.js";
import { RequireAnyPermission } from "./requests/parts.jsx";

const P = FACILITIES_PERMISSIONS;

export const facilitiesCleaningRoutes = [
  {
    element: <RequireAnyPermission codes={[P.cleaningRead, P.cleaningWork, P.cleaningRequest, P.cleaningManage]} />,
    children: [{ path: "/facilities/cleaning/rounds", lazy: async () => ({ Component: (await import("./cleaning/RoundsPage.jsx")).RoundsPage }) }],
  },
  {
    element: <RequireAnyPermission codes={[P.cleaningRead, P.cleaningManage]} />,
    children: [
      { path: "/facilities/cleaning/schedules", lazy: async () => ({ Component: (await import("./cleaning/SchedulesPage.jsx")).SchedulesPage }) },
      { path: "/facilities/cleaning/compliance", lazy: async () => ({ Component: (await import("./cleaning/CompliancePage.jsx")).CompliancePage }) },
    ],
  },
  {
    element: <RequirePermission code={P.cleaningRequest} />,
    children: [{ path: "/facilities/cleaning/extra", lazy: async () => ({ Component: (await import("./cleaning/ExtraPage.jsx")).ExtraPage }) }],
  },
];
