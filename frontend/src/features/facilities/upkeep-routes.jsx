// Facilities routes for preventive maintenance, calibration, contracts and breakdowns (slice 32, Facilities 2; ONE builder fills this array and its own folder,
// ./upkeep/, and the body of ./assets/AssetUpkeepCards.jsx). Each is a route object with a lazy page behind a guard (RequirePermission with FACILITIES_PERMISSIONS
// codes from ./permissions.js); URLs carry only fixed words and ids (random UUIDs), never anything typed.
// - /facilities/upkeep/due: PM and calibration due. /facilities/upkeep/contracts-ending: Contracts ending. /facilities/breakdowns: Breakdowns (open and recent).
//   /facilities/breakdowns/:breakdownId: one breakdown with the bookings to move. /facilities/downtime: the Downtime report. All need facilities.asset.read
//   (the buttons on them follow the server's youCan flags).
import { RequirePermission } from "../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "./permissions.js";

export const facilitiesUpkeepRoutes = [
  {
    element: <RequirePermission code={FACILITIES_PERMISSIONS.assetRead} />,
    children: [
      { path: "/facilities/upkeep/due", lazy: async () => ({ Component: (await import("./upkeep/DuePage.jsx")).DuePage }) },
      { path: "/facilities/upkeep/contracts-ending", lazy: async () => ({ Component: (await import("./upkeep/ContractsEndingPage.jsx")).ContractsEndingPage }) },
      { path: "/facilities/breakdowns", lazy: async () => ({ Component: (await import("./upkeep/BreakdownsPage.jsx")).BreakdownsPage }) },
      { path: "/facilities/breakdowns/:breakdownId", lazy: async () => ({ Component: (await import("./upkeep/BreakdownPage.jsx")).BreakdownPage }) },
      { path: "/facilities/downtime", lazy: async () => ({ Component: (await import("./upkeep/DowntimeReportPage.jsx")).DowntimeReportPage }) },
    ],
  },
];
