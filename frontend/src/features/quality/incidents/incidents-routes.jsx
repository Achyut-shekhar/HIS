// Quality routes for incident reporting (slice 34; the incidents builder fills this array and its own folder, ./incidents/). Each is a route object with a
// lazy page behind a guard; URLs are INCIDENT_PATHS: fixed words and ids (random UUIDs), never a description, a number or anything typed.
// - INCIDENT_PATHS.report and .mine: any login. The server answers 403 no_staff_record to one without a staff record and the page says so (the user menu offers
//   them only to a login with a staff record, STAFF_MENU_PLACES).
// - INCIDENT_PATHS.one(id): any login; the server answers 404 to anyone with no part in the incident.
// - INCIDENT_PATHS.list and .overdueActions: quality.incident.read (QUALITY_PERMISSIONS.incidentRead, hospital-wide).
// Static paths rank above /quality/incidents/:id in the router, so /quality/incidents/mine never opens an incident page.
import { RequirePermission } from "../../platform/auth/index.js";
import { QUALITY_PERMISSIONS } from "../permissions.js";

export const incidentRoutes = [
  { path: "/quality/incidents/report", lazy: async () => ({ Component: (await import("./ReportIncidentPage.jsx")).ReportIncidentPage }) },
  { path: "/quality/incidents/mine", lazy: async () => ({ Component: (await import("./MyIncidentsPage.jsx")).MyIncidentsPage }) },
  {
    element: <RequirePermission code={QUALITY_PERMISSIONS.incidentRead} hospitalWide />,
    children: [
      { path: "/quality/incidents", lazy: async () => ({ Component: (await import("./IncidentsPage.jsx")).IncidentsPage }) },
      { path: "/quality/incidents/overdue-actions", lazy: async () => ({ Component: (await import("./OverdueActionsPage.jsx")).OverdueActionsPage }) },
    ],
  },
  { path: "/quality/incidents/:incidentId", lazy: async () => ({ Component: (await import("./IncidentPage.jsx")).IncidentPage }) },
];
