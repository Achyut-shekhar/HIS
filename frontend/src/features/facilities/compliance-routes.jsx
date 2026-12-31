// Facilities routes for licences, statutory duties and the statutory calendar (slice 33, Facilities 5; ONE builder fills this array and its own folder,
// ./compliance/). Each is a route object with a lazy page behind a guard (RequirePermission with FACILITIES_PERMISSIONS codes from ./permissions.js); URLs carry
// only fixed words and ids (random UUIDs), never anything typed.
// - /facilities/licences (Licences, with the Expired tab), /facilities/duties (Statutory duties), /facilities/calendar (Statutory calendar) and
//   /facilities/expired-licences (Expired licences) need facilities.licence.read.
// - /facilities/licences/:licenceId and /facilities/duties/:dutyId open for facilities.licence.read or for the owner holding facilities.compliance.work (the server
//   decides which record an owner may open; the buttons follow its youCan flags). /facilities/licence-alerts (Licence alerts) opens for either too: a login with
//   only the work permission sees its own alerts. /facilities/my-compliance (My licences and duties) needs facilities.compliance.work.
import { RequirePermission } from "../platform/auth/index.js";
import { RequireAnyPermission } from "./compliance/parts.jsx";
import { FACILITIES_PERMISSIONS } from "./permissions.js";

const READ = [FACILITIES_PERMISSIONS.licenceRead, FACILITIES_PERMISSIONS.licenceManage]; // the server treats manage as read
const EITHER = [...READ, FACILITIES_PERMISSIONS.complianceWork];

export const facilitiesComplianceRoutes = [
  {
    element: <RequireAnyPermission codes={READ} />,
    children: [
      { path: "/facilities/licences", lazy: async () => ({ Component: (await import("./compliance/LicencesPage.jsx")).LicencesPage }) },
      { path: "/facilities/duties", lazy: async () => ({ Component: (await import("./compliance/DutiesPage.jsx")).DutiesPage }) },
      { path: "/facilities/calendar", lazy: async () => ({ Component: (await import("./compliance/CalendarPage.jsx")).CalendarPage }) },
      { path: "/facilities/expired-licences", lazy: async () => ({ Component: (await import("./compliance/ExpiredLicencesPage.jsx")).ExpiredLicencesPage }) },
    ],
  },
  {
    element: <RequireAnyPermission codes={EITHER} />,
    children: [
      { path: "/facilities/licences/:licenceId", lazy: async () => ({ Component: (await import("./compliance/LicencePage.jsx")).LicencePage }) },
      { path: "/facilities/duties/:dutyId", lazy: async () => ({ Component: (await import("./compliance/DutyPage.jsx")).DutyPage }) },
      { path: "/facilities/licence-alerts", lazy: async () => ({ Component: (await import("./compliance/AlertsPage.jsx")).AlertsPage }) },
    ],
  },
  {
    element: <RequirePermission code={FACILITIES_PERMISSIONS.complianceWork} hospitalWide />,
    children: [{ path: "/facilities/my-compliance", lazy: async () => ({ Component: (await import("./compliance/MyCompliancePage.jsx")).MyCompliancePage }) }],
  },
];
