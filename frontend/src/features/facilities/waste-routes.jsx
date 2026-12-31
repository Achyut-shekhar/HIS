// Facilities routes for biomedical waste (slice 33, Facilities 4; ONE builder fills this array and its own folder, ./waste/). Each is a route object with a lazy
// page behind a guard (RequirePermission with FACILITIES_PERMISSIONS codes from ./permissions.js); URLs carry only fixed words and ids (random UUIDs), never
// anything typed.
// - /facilities/waste/bags: Waste bags (facilities.waste.record). /facilities/waste/handover: Waste handover and Operators (facilities.waste.handover).
//   /facilities/waste/report: Waste report (facilities.waste.read). /facilities/waste/handovers/:handoverId: one handover, printable (facilities.waste.read).
//   The buttons on them follow the server's youCan flags.
import { RequirePermission } from "../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "./permissions.js";

export const facilitiesWasteRoutes = [
  {
    element: <RequirePermission code={FACILITIES_PERMISSIONS.wasteRecord} />,
    children: [{ path: "/facilities/waste/bags", lazy: async () => ({ Component: (await import("./waste/WasteBagsPage.jsx")).WasteBagsPage }) }],
  },
  {
    element: <RequirePermission code={FACILITIES_PERMISSIONS.wasteHandover} hospitalWide />,
    children: [{ path: "/facilities/waste/handover", lazy: async () => ({ Component: (await import("./waste/WasteHandoverPage.jsx")).WasteHandoverPage }) }],
  },
  {
    element: <RequirePermission code={FACILITIES_PERMISSIONS.wasteRead} />,
    children: [{ path: "/facilities/waste/report", lazy: async () => ({ Component: (await import("./waste/WasteReportPage.jsx")).WasteReportPage }) }],
  },
  {
    // The server reads a handover hospital-wide only (the log and the page), so the route needs the hospital-wide grant too.
    element: <RequirePermission code={FACILITIES_PERMISSIONS.wasteRead} hospitalWide />,
    children: [{ path: "/facilities/waste/handovers/:handoverId", lazy: async () => ({ Component: (await import("./waste/HandoverPage.jsx")).HandoverPage }) }],
  },
];
