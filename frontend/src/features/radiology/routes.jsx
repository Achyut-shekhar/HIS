// The radiology screens, lazy-loaded. Each needs a hospital-wide grant of its
// permission (the server checks the same on every request). URLs carry only
// ids (random UUIDs), a report's version number and fixed words: never a name,
// a UHID, an accession number or anything typed.
// - /radiology/to-book: To book (radiology.booking.manage).
// - /radiology/calendar: the Machine calendar (radiology.calendar.read).
// - /radiology/machines: Machines and downtime (radiology.machine.manage).
// - /radiology/today: Today's studies (radiology.study.perform).
// - /radiology/reporting: Reporting; /radiology/studies/:bookingId: the report editor (radiology.report.write).
// - /radiology/studies/:bookingId/report: a released report with its versions (radiology.report.read).
// - /radiology/study-setup: Study setup; /radiology/study-setup/:serviceId: one study's setup (radiology.master.read);
//   /set-up and /version: the forms (also radiology.master.propose). The service id is a random UUID.
// Critical values (shared with the lab) is at /lab/critical.
import { RequirePermission } from "../platform/auth/index.js";
import { RADIOLOGY_PERMISSIONS } from "./permissions.js";

export { RADIOLOGY_PERMISSIONS };

export const radiologyRoutes = [
  {
    element: <RequirePermission code={RADIOLOGY_PERMISSIONS.masterRead} hospitalWide />,
    children: [
      { path: "/radiology/study-setup", lazy: async () => ({ Component: (await import("./masters/StudySetupPage.jsx")).StudySetupPage }) },
      { path: "/radiology/study-setup/:serviceId", lazy: async () => ({ Component: (await import("./masters/StudyDetailPage.jsx")).StudyDetailPage }) },
      {
        element: <RequirePermission code={RADIOLOGY_PERMISSIONS.masterPropose} hospitalWide />,
        children: [
          { path: "/radiology/study-setup/:serviceId/set-up", lazy: async () => ({ Component: (await import("./masters/StudyFormPage.jsx")).StudyCreatePage }) },
          { path: "/radiology/study-setup/:serviceId/version", lazy: async () => ({ Component: (await import("./masters/StudyFormPage.jsx")).StudyVersionPage }) },
        ],
      },
    ],
  },
  {
    element: <RequirePermission code={RADIOLOGY_PERMISSIONS.bookingManage} hospitalWide />,
    children: [{ path: "/radiology/to-book", lazy: async () => ({ Component: (await import("./to-book/ToBookPage.jsx")).ToBookPage }) }],
  },
  {
    element: <RequirePermission code={RADIOLOGY_PERMISSIONS.calendarRead} hospitalWide />,
    children: [{ path: "/radiology/calendar", lazy: async () => ({ Component: (await import("./calendar/CalendarPage.jsx")).CalendarPage }) }],
  },
  {
    element: <RequirePermission code={RADIOLOGY_PERMISSIONS.machineManage} hospitalWide />,
    children: [{ path: "/radiology/machines", lazy: async () => ({ Component: (await import("./machines/MachinesPage.jsx")).MachinesPage }) }],
  },
  {
    element: <RequirePermission code={RADIOLOGY_PERMISSIONS.studyPerform} hospitalWide />,
    children: [{ path: "/radiology/today", lazy: async () => ({ Component: (await import("./today/TodayPage.jsx")).TodayPage }) }],
  },
  {
    element: <RequirePermission code={RADIOLOGY_PERMISSIONS.reportWrite} hospitalWide />,
    children: [
      { path: "/radiology/reporting", lazy: async () => ({ Component: (await import("./reporting/ReportingPage.jsx")).ReportingPage }) },
      { path: "/radiology/studies/:bookingId", lazy: async () => ({ Component: (await import("./reporting/ReportEditorPage.jsx")).ReportEditorPage }) },
    ],
  },
  {
    element: <RequirePermission code={RADIOLOGY_PERMISSIONS.reportRead} hospitalWide />,
    children: [{ path: "/radiology/studies/:bookingId/report", lazy: async () => ({ Component: (await import("./report/ReportPage.jsx")).ReportPage }) }],
  },
];
