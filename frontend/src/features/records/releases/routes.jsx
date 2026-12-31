// The Releases screen, lazy-loaded. It needs a grant of records.release.read (the server checks the same on every request).
// URLs carry only fixed words: /records/releases.
import { RequirePermission } from "../../platform/auth/index.js";
import { RELEASE_PERMISSIONS } from "./permissions.js";

export const releaseRoutes = [
  {
    element: <RequirePermission code={RELEASE_PERMISSIONS.read} />,
    children: [{ path: "/records/releases", lazy: async () => ({ Component: (await import("./ReleasesPage.jsx")).ReleasesPage }) }],
  },
];
