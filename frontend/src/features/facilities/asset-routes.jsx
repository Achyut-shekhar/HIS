// Facilities routes for the asset register (slice 32, Facilities 2; ONE builder fills this array and its own folder, ./assets/). Each is a route object with a lazy
// page behind a guard (RequirePermission with FACILITIES_PERMISSIONS codes from ./permissions.js); URLs carry only fixed words and ids (random UUIDs), never a
// name, a serial number or anything typed.
// - /facilities/assets: Assets (facilities.asset.read). /facilities/assets/new: Register asset (facilities.asset.manage, for any grant: the server narrows the
//   kind). /facilities/assets/:assetId: one asset, with the upkeep cards.
import { RequirePermission } from "../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "./permissions.js";

export const facilitiesAssetRoutes = [
  {
    element: <RequirePermission code={FACILITIES_PERMISSIONS.assetRead} />,
    children: [
      { path: "/facilities/assets", lazy: async () => ({ Component: (await import("./assets/AssetsPage.jsx")).AssetsPage }) },
      { path: "/facilities/assets/:assetId", lazy: async () => ({ Component: (await import("./assets/AssetPage.jsx")).AssetPage }) },
    ],
  },
  {
    element: <RequirePermission code={FACILITIES_PERMISSIONS.assetManage} />,
    children: [{ path: "/facilities/assets/new", lazy: async () => ({ Component: (await import("./assets/RegisterAssetPage.jsx")).RegisterAssetPage }) }],
  },
];
