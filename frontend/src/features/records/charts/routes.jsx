// The Charts, record page and Records to complete screens, lazy-loaded (slice 26). URLs carry only ids (random UUIDs) and fixed words.
// - /records/charts: the Charts list (records.chart.read, hospital-wide: the medical records officer and the medical superintendent).
// - /records/charts/:admissionId: one record.
// - /records/to-complete: Records to complete (records.deficiency.read for any unit: the server shows each clinician their own department or unit).
import { RequirePermission } from "../../platform/auth/index.js";
import { RECORDS_CHART_PERMISSIONS } from "./permissions.js";

export const recordsChartRoutes = [
  {
    element: <RequirePermission code={RECORDS_CHART_PERMISSIONS.chartRead} hospitalWide />,
    children: [
      { path: "/records/charts", lazy: async () => ({ Component: (await import("./ChartsPage.jsx")).ChartsPage }) },
      { path: "/records/charts/:admissionId", lazy: async () => ({ Component: (await import("./RecordPage.jsx")).RecordPage }) },
    ],
  },
  {
    element: <RequirePermission code={RECORDS_CHART_PERMISSIONS.deficiencyRead} />,
    children: [{ path: "/records/to-complete", lazy: async () => ({ Component: (await import("../deficiencies/DeficienciesPage.jsx")).DeficienciesPage }) }],
  },
];
