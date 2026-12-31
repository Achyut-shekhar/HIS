// Workforce routes for rosters and staffing norms (slice 30, roster builder). Each is a route object with a lazy page behind a guard; URLs carry only
// fixed words and ids (random UUIDs), never a name or anything typed.
// - /workforce/rosters (list by scope and week) and /workforce/rosters/:rosterId (the grid): hr.roster.read (any grant: a unit's nurses read their own
//   unit's published roster; the server narrows to the scope).
// - /workforce/staffing-norms: the keepers of norms or rosters (any grant) and hospital-wide readers of attendance (mayReadNorms); not a nurse reading her roster.
import { Alert, Center } from "@mantine/core";
import { Outlet } from "react-router";
import { RequirePermission, useAuth } from "../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS, mayReadNorms } from "./permissions.js";

/** Route guard for the Staffing norms screen (the server checks the same on every request). */
function RequireNormsReader() {
  const { can } = useAuth();
  if (!mayReadNorms(can)) {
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

export const workforceRosterRoutes = [
  {
    element: <RequirePermission code={WORKFORCE_PERMISSIONS.rosterRead} />,
    children: [
      { path: "/workforce/rosters", lazy: async () => ({ Component: (await import("./rosters/RostersPage.jsx")).RostersPage }) },
      { path: "/workforce/rosters/:rosterId", lazy: async () => ({ Component: (await import("./rosters/RosterPage.jsx")).RosterPage }) },
    ],
  },
  {
    element: <RequireNormsReader />,
    children: [{ path: "/workforce/staffing-norms", lazy: async () => ({ Component: (await import("./norms/NormsPage.jsx")).NormsPage }) }],
  },
];
