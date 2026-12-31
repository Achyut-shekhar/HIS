// Alert routes (slice 34; the alerts builder fills this array and its own folder, ./alerts/ or files beside this one). Each is a route object with a lazy page
// behind a guard; URLs are ALERT_PATHS: fixed words and ids (random UUIDs).
// - ALERT_PATHS.mine: My alerts, any login with a staff record (the bell opens it). ALERT_PATHS.one(id): any login; the server answers 404 to anyone who may
//   not see the alert.
// - ALERT_PATHS.all and .ackTimes: alerts.read_all (ALERTS_PERMISSIONS.readAll, hospital-wide). ALERT_PATHS.settings: alerts.read_all or alerts.settings.manage.
// Static paths rank above /alerts/:id in the router.
import { RequirePermission } from "../platform/auth/index.js";
import { ALERTS_PERMISSIONS } from "./permissions.js";
import { RequireAnyPermission } from "./parts.jsx";

export const alertsRoutes = [
  { path: "/alerts/mine", lazy: async () => ({ Component: (await import("./MyAlertsPage.jsx")).MyAlertsPage }) },
  {
    element: <RequirePermission code={ALERTS_PERMISSIONS.readAll} hospitalWide />,
    children: [
      { path: "/alerts", lazy: async () => ({ Component: (await import("./AllAlertsPage.jsx")).AllAlertsPage }) },
      { path: "/alerts/ack-times", lazy: async () => ({ Component: (await import("./AckTimesPage.jsx")).AckTimesPage }) },
    ],
  },
  {
    element: <RequireAnyPermission codes={[ALERTS_PERMISSIONS.readAll, ALERTS_PERMISSIONS.settingsManage]} />,
    children: [{ path: "/alerts/settings", lazy: async () => ({ Component: (await import("./AlertTimesPage.jsx")).AlertTimesPage }) }],
  },
  { path: "/alerts/:id", lazy: async () => ({ Component: (await import("./AlertPage.jsx")).AlertPage }) },
];
