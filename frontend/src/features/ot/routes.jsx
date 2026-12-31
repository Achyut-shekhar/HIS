// The OT screens, lazy-loaded (slice 22). The server checks the same permissions on every request and narrows what each user
// sees. URLs carry only ids (random UUIDs) and fixed words.
// - /ot/schedule: the OT schedule (a day, one table per theatre). /ot/bookings/:bookingId: one booking.
// - /ot/today: Today's cases (the OT nurse; ot.case.run for any unit). /ot/cases/:caseId: one case (the nurse runs it, the anaesthetist
//   and the surgeon write their records on it).
// - /ot/pre-anaesthetic and /ot/pre-anaesthetic/:bookingId: the anaesthetist's list and the check form.
// Book OT and the OT tab are on the inpatient chart (OtTab in ChartOtTab.jsx).
import { RequirePermission } from "../platform/auth/index.js";
import { OT_PERMISSIONS } from "./permissions.js";

export { OT_PERMISSIONS };

const page = (load, name) => async () => ({ Component: (await load())[name] });

export const otRoutes = [
  {
    element: <RequirePermission code={OT_PERMISSIONS.scheduleRead} />,
    children: [
      { path: "/ot/schedule", lazy: page(() => import("./OtSchedulePage.jsx"), "OtSchedulePage") },
      { path: "/ot/bookings/:bookingId", lazy: page(() => import("./BookingPage.jsx"), "BookingPage") },
      { path: "/ot/cases/:caseId", lazy: page(() => import("./CasePage.jsx"), "CasePage") },
    ],
  },
  {
    element: <RequirePermission code={OT_PERMISSIONS.caseRun} />,
    children: [{ path: "/ot/today", lazy: page(() => import("./TodaysCasesPage.jsx"), "TodaysCasesPage") }],
  },
  {
    element: <RequirePermission code={OT_PERMISSIONS.pacRecord} hospitalWide />,
    children: [
      { path: "/ot/pre-anaesthetic", lazy: page(() => import("./PacQueuePage.jsx"), "PacQueuePage") },
      { path: "/ot/pre-anaesthetic/:bookingId", lazy: page(() => import("./PacFormPage.jsx"), "PacFormPage") },
    ],
  },
];
