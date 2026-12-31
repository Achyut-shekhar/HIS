// Governance routes (slice 36), lazy pages behind a guard each; URLs are MIS_PATHS (fixed words and ids, random UUIDs).
// - /mis/digest (Today's digest, where the bell alert opens), /mis/digests and /mis/digests/:id: mis.digest.read.
// - /mis/red-flags (Red flags now) and /mis/rules (Red-flag rules): mis.redflag.read. Change on the rules and /mis/audience: mis.redflag.manage (the page checks it too).
// - /mis/numbers: mis.numbers.read.
// - Slice 37: /mis/monthly(/:id) monthly.read or manage; /mis/kpis(/:code) kpi.read; /mis/scorecards scorecard.department, .all or monthly.manage; /mis/scorecards/:id also scorecard.own;
//   /mis/my-scorecard scorecard.own; /mis/scorecard-queries and /mis/monthly-audience monthly.manage.
import { RequirePermission } from "../platform/auth/index.js";
import { MIS_PERMISSIONS } from "./permissions.js";
import { RequireAny } from "./guards.jsx";

export const misRoutes = [
  {
    element: <RequirePermission code={MIS_PERMISSIONS.digestRead} hospitalWide />,
    children: [
      { path: "/mis/digest", lazy: async () => ({ Component: (await import("./DigestPages.jsx")).TodaysDigestPage }) },
      { path: "/mis/digests", lazy: async () => ({ Component: (await import("./DigestPages.jsx")).PastDigestsPage }) },
      { path: "/mis/digests/:id", lazy: async () => ({ Component: (await import("./DigestPages.jsx")).DigestPage }) },
    ],
  },
  {
    element: <RequirePermission code={MIS_PERMISSIONS.redflagRead} hospitalWide />,
    children: [
      { path: "/mis/red-flags", lazy: async () => ({ Component: (await import("./RedFlagsNowPage.jsx")).RedFlagsNowPage }) },
      { path: "/mis/rules", lazy: async () => ({ Component: (await import("./RulesPage.jsx")).RulesPage }) },
    ],
  },
  {
    element: <RequirePermission code={MIS_PERMISSIONS.redflagManage} hospitalWide />,
    children: [{ path: "/mis/audience", lazy: async () => ({ Component: (await import("./AudiencePage.jsx")).AudiencePage }) }],
  },
  {
    element: <RequirePermission code={MIS_PERMISSIONS.numbersRead} hospitalWide />,
    children: [{ path: "/mis/numbers", lazy: async () => ({ Component: (await import("./NumbersPage.jsx")).NumbersPage }) }],
  },
  // The monthly MIS (slice 37). Each guard is the permission the server checks; the pages narrow further by what the server answers.
  {
    element: <RequireAny codes={[MIS_PERMISSIONS.monthlyRead, MIS_PERMISSIONS.monthlyManage]} hospitalWide />,
    children: [
      { path: "/mis/monthly", lazy: async () => ({ Component: (await import("./MonthlyPacksPage.jsx")).MonthlyPacksPage }) },
      { path: "/mis/monthly/:id", lazy: async () => ({ Component: (await import("./PackPage.jsx")).PackPage }) },
    ],
  },
  {
    element: <RequirePermission code={MIS_PERMISSIONS.kpiRead} hospitalWide />,
    children: [
      { path: "/mis/kpis", lazy: async () => ({ Component: (await import("./KpiDictionaryPage.jsx")).KpiDictionaryPage }) },
      { path: "/mis/kpis/:code", lazy: async () => ({ Component: (await import("./KpiPage.jsx")).KpiPage }) },
    ],
  },
  {
    element: <RequireAny codes={[MIS_PERMISSIONS.scorecardDepartment, MIS_PERMISSIONS.scorecardAll, MIS_PERMISSIONS.monthlyManage]} hospitalWide />,
    children: [{ path: "/mis/scorecards", lazy: async () => ({ Component: (await import("./ScorecardsPage.jsx")).ScorecardsPage }) }],
  },
  {
    // One scorecard: the doctor's own (scorecard.own) or one in scope; the server answers 404 for any other.
    element: <RequireAny codes={[MIS_PERMISSIONS.scorecardOwn, MIS_PERMISSIONS.scorecardDepartment, MIS_PERMISSIONS.scorecardAll, MIS_PERMISSIONS.monthlyManage]} />,
    children: [{ path: "/mis/scorecards/:id", lazy: async () => ({ Component: (await import("./ScorecardPage.jsx")).ScorecardPage }) }],
  },
  {
    element: <RequirePermission code={MIS_PERMISSIONS.scorecardOwn} />,
    children: [{ path: "/mis/my-scorecard", lazy: async () => ({ Component: (await import("./MyScorecardPage.jsx")).MyScorecardPage }) }],
  },
  {
    element: <RequirePermission code={MIS_PERMISSIONS.monthlyManage} hospitalWide />,
    children: [
      { path: "/mis/scorecard-queries", lazy: async () => ({ Component: (await import("./QueriesPage.jsx")).QueriesPage }) },
      { path: "/mis/monthly-audience", lazy: async () => ({ Component: (await import("./MonthlyAudiencePage.jsx")).MonthlyAudiencePage }) },
    ],
  },
];
