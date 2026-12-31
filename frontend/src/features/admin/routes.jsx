// The administration screens, lazy-loaded. Each needs a hospital-wide grant
// of its permission (the server checks the same on every request): staff
// records need hr.staff.read (the forms hr.staff.manage too), logins need
// platform.users.read. URLs carry only ids (random UUIDs) and fixed words,
// never anything typed.
import { useLocation } from "react-router";
import { RequirePermission } from "../platform/auth/index.js";
import { ADMIN_PERMISSIONS } from "./permissions.js";

export { ADMIN_PERMISSIONS };

/** Renders `Page` afresh for every navigation (keyed by the location), so a form opened again starts over with a new attempt. */
function remountPerVisit(Page) {
  return function PerVisit() {
    const { key } = useLocation();
    return <Page key={key} />;
  };
}

export const adminRoutes = [
  {
    element: <RequirePermission code={ADMIN_PERMISSIONS.staffRead} hospitalWide />,
    children: [
      { path: "/admin/staff", lazy: async () => ({ Component: (await import("./staff/StaffListPage.jsx")).StaffListPage }) },
      { path: "/admin/staff/:staffId", lazy: async () => ({ Component: (await import("./staff/StaffPage.jsx")).StaffPage }) },
      {
        element: <RequirePermission code={ADMIN_PERMISSIONS.staffManage} hospitalWide />,
        children: [
          { path: "/admin/staff/new", lazy: async () => ({ Component: remountPerVisit((await import("./staff/StaffFormPage.jsx")).NewStaffPage) }) },
          { path: "/admin/staff/:staffId/edit", lazy: async () => ({ Component: (await import("./staff/StaffFormPage.jsx")).EditStaffPage }) },
        ],
      },
      {
        element: <RequirePermission code={ADMIN_PERMISSIONS.departmentManage} hospitalWide />,
        children: [
          { path: "/admin/departments", lazy: async () => ({ Component: (await import("./departments/DepartmentsPage.jsx")).DepartmentsPage }) },
        ],
      },
    ],
  },
  {
    element: <RequirePermission code={ADMIN_PERMISSIONS.usersRead} hospitalWide />,
    children: [
      { path: "/admin/logins", lazy: async () => ({ Component: (await import("./logins/LoginsListPage.jsx")).LoginsListPage }) },
      { path: "/admin/logins/:loginId", lazy: async () => ({ Component: (await import("./logins/LoginDetailPage.jsx")).LoginDetailPage }) },
    ],
  },
  {
    element: <RequirePermission code={ADMIN_PERMISSIONS.jobsRead} hospitalWide />,
    children: [{ path: "/admin/jobs", lazy: async () => ({ Component: (await import("./jobs/JobsPage.jsx")).JobsPage }) }],
  },
];
