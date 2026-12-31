// Facilities routes for maintenance requests (slice 32, Facilities 1; the requests builder fills this array and its own folder, ./requests/). Each is a route
// object with a lazy page behind a guard; URLs carry only fixed words and ids (random UUIDs), never a description, a place or anything typed.
// - /facilities/requests/new: Report a fault, and /facilities/requests/mine: My maintenance requests. Every login; the server answers 403 no_staff_record to one
//   without a staff record, and the page says so (the user menu offers them only to a login with a staff record).
// - /facilities/requests/:id: one request. Any login: the server answers 404 to anyone who may not see it (the raiser, the assignee, a reader, a signer for its unit).
// - /facilities/requests: Maintenance requests (facilities.request.read). /facilities/requests/work: My work (facilities.request.work).
//   /facilities/requests/sign-off: Sign off (facilities.request.sign_off). /facilities/critical: Critical maintenance (facilities.request.read).
//   /facilities/limits: Priority limits (facilities.request.read or facilities.limits.manage).
import { RequirePermission } from "../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "./permissions.js";
import { RequireAnyPermission } from "./requests/parts.jsx";

export const facilitiesRequestRoutes = [
  { path: "/facilities/requests/new", lazy: async () => ({ Component: (await import("./requests/ReportFaultPage.jsx")).ReportFaultPage }) },
  { path: "/facilities/requests/mine", lazy: async () => ({ Component: (await import("./requests/MyRequestsPage.jsx")).MyRequestsPage }) },
  { path: "/facilities/requests/:id", lazy: async () => ({ Component: (await import("./requests/RequestPage.jsx")).RequestPage }) },
  {
    element: <RequirePermission code={FACILITIES_PERMISSIONS.requestRead} hospitalWide />,
    children: [
      { path: "/facilities/requests", lazy: async () => ({ Component: (await import("./requests/RequestsPage.jsx")).RequestsPage }) },
      { path: "/facilities/critical", lazy: async () => ({ Component: (await import("./requests/CriticalPage.jsx")).CriticalPage }) },
    ],
  },
  {
    element: <RequirePermission code={FACILITIES_PERMISSIONS.requestWork} />,
    children: [{ path: "/facilities/requests/work", lazy: async () => ({ Component: (await import("./requests/MyWorkPage.jsx")).MyWorkPage }) }],
  },
  {
    element: <RequirePermission code={FACILITIES_PERMISSIONS.requestSignOff} />,
    children: [{ path: "/facilities/requests/sign-off", lazy: async () => ({ Component: (await import("./requests/SignOffPage.jsx")).SignOffPage }) }],
  },
  {
    element: <RequireAnyPermission codes={[FACILITIES_PERMISSIONS.requestRead, FACILITIES_PERMISSIONS.limitsManage]} />,
    children: [{ path: "/facilities/limits", lazy: async () => ({ Component: (await import("./requests/LimitsPage.jsx")).LimitsPage }) }],
  },
];
