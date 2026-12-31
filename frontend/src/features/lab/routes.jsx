// The laboratory screens, lazy-loaded. Each needs a hospital-wide grant of its
// permission (the server checks the same on every request). URLs carry only
// ids (random UUIDs), a report's version number and fixed words: never a name,
// a UHID, a sample number or anything typed.
// - /lab/collection: Sample collection (lab.sample.collect). Print label is on it.
// - /lab/receive: Receive samples (lab.sample.receive).
// - /lab/worklist: the Lab worklist (lab.worklist.read); /lab/tests/:orderItemId: one test.
// - /lab/tests/:orderItemId/report: the report with its versions (lab.report.read).
// - /lab/test-setup: Test setup; /lab/test-setup/:serviceId: one test's setup (lab.master.read); /set-up and /ranges: the
//   forms (also lab.master.propose). The service id is a random UUID.
// - /lab/critical: Critical values, lab and radiology entries together (lab.critical.record,
//   lab.critical.oversee or radiology.critical.record).
import { Alert, Center } from "@mantine/core";
import { Outlet } from "react-router";
import { RequirePermission, useAuth } from "../platform/auth/index.js";
import { RADIOLOGY_PERMISSIONS } from "../radiology/permissions.js";
import { LAB_PERMISSIONS } from "./permissions.js";

export { LAB_PERMISSIONS };

/** Lets a user in who holds any one of `codes`, hospital-wide. */
function RequireAnyPermission({ codes }) {
  const { can } = useAuth();
  if (!codes.some((code) => can(code, { hospitalWide: true }))) {
    return (
      <Center mt="xl">
        <Alert color="gray" role="status" maw={480}>
          You do not have access to this screen. Ask IT if you need it.
        </Alert>
      </Center>
    );
  }
  return <Outlet />;
}

export const labRoutes = [
  {
    element: <RequirePermission code={LAB_PERMISSIONS.masterRead} hospitalWide />,
    children: [
      { path: "/lab/test-setup", lazy: async () => ({ Component: (await import("./masters/TestSetupPage.jsx")).TestSetupPage }) },
      { path: "/lab/test-setup/:serviceId", lazy: async () => ({ Component: (await import("./masters/TestSetupDetailPage.jsx")).TestSetupDetailPage }) },
      {
        element: <RequirePermission code={LAB_PERMISSIONS.masterPropose} hospitalWide />,
        children: [
          { path: "/lab/test-setup/:serviceId/set-up", lazy: async () => ({ Component: (await import("./masters/SetupFormPage.jsx")).SetupFormPage }) },
          { path: "/lab/test-setup/:serviceId/ranges", lazy: async () => ({ Component: (await import("./masters/RangesPage.jsx")).RangesPage }) },
        ],
      },
    ],
  },
  {
    element: <RequirePermission code={LAB_PERMISSIONS.sampleCollect} hospitalWide />,
    children: [{ path: "/lab/collection", lazy: async () => ({ Component: (await import("./collection/CollectionPage.jsx")).CollectionPage }) }],
  },
  {
    element: <RequirePermission code={LAB_PERMISSIONS.sampleReceive} hospitalWide />,
    children: [{ path: "/lab/receive", lazy: async () => ({ Component: (await import("./receive/ReceivePage.jsx")).ReceivePage }) }],
  },
  {
    element: <RequirePermission code={LAB_PERMISSIONS.worklistRead} hospitalWide />,
    children: [
      { path: "/lab/worklist", lazy: async () => ({ Component: (await import("./worklist/WorklistPage.jsx")).WorklistPage }) },
      { path: "/lab/tests/:orderItemId", lazy: async () => ({ Component: (await import("./worklist/TestPage.jsx")).TestPage }) },
    ],
  },
  {
    element: <RequirePermission code={LAB_PERMISSIONS.reportRead} hospitalWide />,
    children: [{ path: "/lab/tests/:orderItemId/report", lazy: async () => ({ Component: (await import("./report/ReportPage.jsx")).ReportPage }) }],
  },
  {
    element: <RequireAnyPermission codes={[LAB_PERMISSIONS.criticalRecord, LAB_PERMISSIONS.criticalOversee, RADIOLOGY_PERMISSIONS.criticalRecord]} />,
    children: [{ path: "/lab/critical", lazy: async () => ({ Component: (await import("./critical/CriticalPage.jsx")).CriticalPage }) }],
  },
];
