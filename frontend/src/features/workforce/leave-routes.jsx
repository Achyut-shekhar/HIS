// Workforce routes for leave, swaps and My shifts and leave (slice 30, leave builder). Each is a route object with a lazy page behind a guard from
// ../platform/auth/index.js; URLs carry only fixed words and ids (random UUIDs), never a name or a reason.
// - /workforce/me: My shifts and leave. Every login; the server answers 403 no_staff_record to one without a staff record, and the page says so.
// - /workforce/leave: Leave requests by status. Any of hr.leave.record, hr.leave.approve, hr.roster.write (the server narrows what is listed).
// - /workforce/leave/new: Record leave for someone (hr.leave.record).
// - /workforce/leave/:leaveId: one leave (the same guard as the list; the server answers 404 to anyone who may not see it).
import { RequirePermission } from "../platform/auth/index.js";
import { RequireAnyPermission } from "./leave/parts.jsx";
import { WORKFORCE_PERMISSIONS } from "./permissions.js";

export const workforceLeaveRoutes = [
  { path: "/workforce/me", lazy: async () => ({ Component: (await import("./me/MyShiftsPage.jsx")).MyShiftsPage }) },
  {
    element: <RequireAnyPermission codes={[WORKFORCE_PERMISSIONS.leaveRecord, WORKFORCE_PERMISSIONS.leaveApprove, WORKFORCE_PERMISSIONS.rosterWrite]} />,
    children: [
      { path: "/workforce/leave", lazy: async () => ({ Component: (await import("./leave/LeaveListPage.jsx")).LeaveListPage }) },
      { path: "/workforce/leave/:leaveId", lazy: async () => ({ Component: (await import("./leave/LeavePage.jsx")).LeavePage }) },
      {
        element: <RequirePermission code={WORKFORCE_PERMISSIONS.leaveRecord} />,
        children: [{ path: "/workforce/leave/new", lazy: async () => ({ Component: (await import("./leave/RecordLeavePage.jsx")).RecordLeavePage }) }],
      },
    ],
  },
];
