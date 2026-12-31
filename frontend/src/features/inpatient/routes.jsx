// The inpatient screens, lazy-loaded (slice 7: the admission desk's requests; slice 16: admissions, beds, wards,
// transfers, housekeeping and bed operations). The desk's screens need a hospital-wide grant; the ward, doctor and
// housekeeping screens need the permission for any unit or department (the server checks the same on every request
// and narrows what each user sees). URLs carry only ids (random UUIDs) and fixed words.
// - /inpatient/admission-requests, /inpatient/admission-requests/:requestId: requests waiting for a bed.
// - /inpatient/admissions (desk), /inpatient/admissions/:admissionId, .../choose-bed: admissions and the bed choice.
// - /inpatient/inpatients and /inpatient/inpatients/:admissionId: a doctor's admissions.
// - /inpatient/beds: the bed board. /inpatient/transfers and .../:transferId/choose-bed: the desk's transfers.
// - /inpatient/ward and /inpatient/ward/admissions/:admissionId: the ward nurse's ward. /inpatient/cleaning: beds to clean.
// - /inpatient/ward/:unitId/handover: the ward's nursing handover; /inpatient/handovers: the Handovers page (slice 21).
// - /inpatient/diet and /inpatient/diet/:admissionId: the dietician's Diet orders and a patient's diet; /inpatient/kitchen: the kitchen list (slice 21).
// - /inpatient/operations: bed operations.
// - /inpatient/admissions/:admissionId/chart: an inpatient's chart (slice 19); /inpatient/rounds: Ward rounds.
// - /inpatient/discharges: the Discharges board (slice 24); /inpatient/discharges/:admissionId: the Discharge page without the chart; /inpatient/stay-ends: Stay ends (slice 25).
// - /inpatient/icu: the ICU board; /inpatient/device-days: Device days and ICU occupancy (slice 23; per unit permissions).
// - /inpatient/census and /inpatient/census/:date (a YYYY-MM-DD day): the midnight census.
// - /inpatient/bed-setup (bed setup) and /inpatient/room-classes (room classes and deposits): for whoever proposes or approves.
import { RequirePermission } from "../platform/auth/index.js";
import { INPATIENT_PERMISSIONS } from "./permissions.js";
import { ICU_PERMISSIONS } from "./icu/permissions.js";
import { DISCHARGE_PERMISSIONS } from "./discharge/permissions.js";
import { RequireAnyScope } from "./icu/RequireAnyScope.jsx";
import { RequireAnyPermission } from "./setup/RequireAnyPermission.jsx";

export { INPATIENT_PERMISSIONS };

const page = (load, name, props) => async () => {
  const Page = (await load())[name];
  return { Component: props ? () => <Page {...props} /> : Page };
};

export const inpatientRoutes = [
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.admissionRequestRead} hospitalWide />,
    children: [
      {
        path: "/inpatient/admission-requests",
        lazy: async () => ({ Component: (await import("./admission-requests/AdmissionRequestsPage.jsx")).AdmissionRequestsPage }),
      },
      {
        path: "/inpatient/admission-requests/:requestId",
        lazy: async () => ({ Component: (await import("./admission-requests/AdmissionRequestPage.jsx")).AdmissionRequestPage }),
      },
    ],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.admissionManage} hospitalWide />,
    children: [
      { path: "/inpatient/admissions", lazy: page(() => import("./admissions/AdmissionsPage.jsx"), "AdmissionsPage") },
      { path: "/inpatient/admissions/:admissionId/choose-bed", lazy: page(() => import("./beds/BedBoardPage.jsx"), "ChooseBedForAdmissionPage") },
      { path: "/inpatient/transfers", lazy: page(() => import("./transfers/TransfersPage.jsx"), "TransfersPage") },
      { path: "/inpatient/transfers/:transferId/choose-bed", lazy: page(() => import("./beds/BedBoardPage.jsx"), "ChooseBedForTransferPage") },
    ],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.admissionRead} />,
    children: [
      { path: "/inpatient/admissions/:admissionId", lazy: page(() => import("./admissions/AdmissionPage.jsx"), "AdmissionPage") },
      {
        path: "/inpatient/inpatients/:admissionId",
        lazy: page(() => import("./admissions/AdmissionPage.jsx"), "AdmissionPage", { parents: [{ label: "Inpatients", to: "/inpatient/inpatients" }] }),
      },
      {
        path: "/inpatient/ward/admissions/:admissionId",
        lazy: page(() => import("./admissions/AdmissionPage.jsx"), "AdmissionPage", { parents: [{ label: "My ward", to: "/inpatient/ward" }] }),
      },
    ],
  },
  {
    // The ward and the doctors (inpatient.chart.read) and the medical records officer, who reads an ended stay's chart (records.chart.read; the server
    // answers 404 for a stay that has not ended).
    element: <RequireAnyScope codes={[INPATIENT_PERMISSIONS.chartRead, "records.chart.read"]} />,
    children: [{ path: "/inpatient/admissions/:admissionId/chart", lazy: page(() => import("./chart/ChartPage.jsx"), "ChartPage") }],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.roundsOversee} />,
    children: [{ path: "/inpatient/rounds", lazy: page(() => import("./rounds/WardRoundsPage.jsx"), "WardRoundsPage") }],
  },
  {
    // The doctors' list: a department's doctor (transfer request) or an ICU doctor (round notes for their unit's patients).
    element: <RequireAnyScope codes={[INPATIENT_PERMISSIONS.transferRequest, INPATIENT_PERMISSIONS.roundWrite]} />,
    children: [
      {
        path: "/inpatient/inpatients",
        lazy: page(() => import("./admissions/AdmissionsPage.jsx"), "AdmissionsPage", { title: "Inpatients", base: "/inpatient/inpatients" }),
      },
    ],
  },
  {
    element: <RequirePermission code={ICU_PERMISSIONS.boardRead} />,
    children: [{ path: "/inpatient/icu", lazy: page(() => import("./icu/IcuBoardPage.jsx"), "IcuBoardPage") }],
  },
  {
    // Slice 24: the Discharges board (any unit or department; the server narrows what each reader sees).
    element: <RequirePermission code={DISCHARGE_PERMISSIONS.read} />,
    children: [
      { path: "/inpatient/discharges", lazy: page(() => import("./discharge/DischargesPage.jsx"), "DischargesPage") },
      // Slice 25 (F6): the Discharge page for a reader without the chart (the pharmacist): patient, clearances and readiness only.
      { path: "/inpatient/discharges/:admissionId", lazy: page(() => import("./discharge/DischargePage.jsx"), "DischargePage") },
    ],
  },
  {
    // Slice 25: the Stay ends page (LAMA, referral, absconding, death; the server narrows what each reader sees).
    element: <RequirePermission code={INPATIENT_PERMISSIONS.stayEndRead} />,
    children: [{ path: "/inpatient/stay-ends", lazy: page(() => import("./stay-ends/StayEndsPage.jsx"), "StayEndsPage") }],
  },
  {
    element: <RequirePermission code={ICU_PERMISSIONS.deviceDaysRead} />,
    children: [{ path: "/inpatient/device-days", lazy: page(() => import("./icu/DeviceDaysPage.jsx"), "DeviceDaysPage") }],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.bedRead} />,
    children: [{ path: "/inpatient/beds", lazy: page(() => import("./beds/BedBoardPage.jsx"), "BedBoardPage") }],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.wardCare} />,
    children: [{ path: "/inpatient/ward", lazy: page(() => import("./ward/MyWardPage.jsx"), "MyWardPage") }],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.handoverWrite} />,
    children: [{ path: "/inpatient/ward/:unitId/handover", lazy: page(() => import("./handover/HandoverPage.jsx"), "WardHandoverPage") }],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.handoverOversee} hospitalWide />,
    children: [{ path: "/inpatient/handovers", lazy: page(() => import("./handover/HandoversPage.jsx"), "HandoversPage") }],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.dietOrder} hospitalWide />,
    children: [
      { path: "/inpatient/diet", lazy: page(() => import("./diet/DietOrdersPage.jsx"), "DietOrdersPage") },
      { path: "/inpatient/diet/:admissionId", lazy: page(() => import("./diet/DietPatientPage.jsx"), "DietPatientPage") },
    ],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.kitchenList} hospitalWide />,
    children: [{ path: "/inpatient/kitchen", lazy: page(() => import("./kitchen/KitchenListPage.jsx"), "KitchenListPage") }],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.housekeepingWork} />,
    children: [{ path: "/inpatient/cleaning", lazy: page(() => import("./housekeeping/BedsToCleanPage.jsx"), "BedsToCleanPage") }],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.operationsRead} hospitalWide />,
    children: [{ path: "/inpatient/operations", lazy: page(() => import("./operations/OperationsPage.jsx"), "OperationsPage") }],
  },
  {
    element: <RequirePermission code={INPATIENT_PERMISSIONS.censusRead} hospitalWide />,
    children: [
      { path: "/inpatient/census", lazy: page(() => import("./census/CensusListPage.jsx"), "CensusListPage") },
      { path: "/inpatient/census/:date", lazy: page(() => import("./census/CensusDatePage.jsx"), "CensusDatePage") },
    ],
  },
  {
    element: <RequireAnyPermission codes={[INPATIENT_PERMISSIONS.bedSetupPropose, INPATIENT_PERMISSIONS.bedSetupApprove]} />,
    children: [{ path: "/inpatient/bed-setup", lazy: page(() => import("./setup/BedSetupPage.jsx"), "BedSetupPage") }],
  },
  {
    element: <RequireAnyPermission codes={[INPATIENT_PERMISSIONS.moneySetupPropose, INPATIENT_PERMISSIONS.moneySetupApprove]} />,
    children: [{ path: "/inpatient/room-classes", lazy: page(() => import("./setup/MoneySetupPage.jsx"), "MoneySetupPage") }],
  },
];
