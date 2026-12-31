// Workforce routes for attendance and the punch import (slice 30, attendance builder). Each is a route object with a lazy page behind a guard; URLs carry
// only fixed words, never a name. (The Staff this shift card is a component on the ward, ICU and emergency boards.)
//   /workforce/attendance          Attendance (hr.attendance.read)
//   /workforce/attendance/import   Import punches (hr.attendance.import)
import { RequireAny } from "./attendance/RequireAny.jsx";
import { WORKFORCE_PERMISSIONS as P } from "./permissions.js";

const page = (load, name) => ({ lazy: async () => ({ Component: (await load())[name] }) });

export const workforceAttendanceRoutes = [
  {
    element: <RequireAny codes={[P.attendanceRead]} />,
    children: [{ path: "/workforce/attendance", ...page(() => import("./attendance/AttendancePage.jsx"), "AttendancePage") }],
  },
  {
    element: <RequireAny codes={[P.attendanceImport]} />,
    children: [{ path: "/workforce/attendance/import", ...page(() => import("./import/ImportPunchesPage.jsx"), "ImportPunchesPage") }],
  },
];
