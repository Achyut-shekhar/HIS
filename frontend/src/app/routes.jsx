// The route table. router.jsx mounts it in the browser; component tests mount
// it in a memory router. Each feature adds its lazy routes here with the
// permission they need. errorElement: a crash in any page shows an error
// screen, not a blank page. Every signed-in screen, the password change and
// the two-step login set-up included, sits in the frame (AppLayout). The
// login and its second step (/login/verify) sit outside it.
import { Center, Loader } from "@mantine/core";
import { Navigate } from "react-router";
import { ChangePasswordPage, LoginPage, LoginVerifyPage, RequireAuth, TWO_STEP_SETUP_PATH } from "../features/platform/auth/index.js";
import { HomePage } from "../features/platform/home/HomePage.jsx";
import { patientRoutes } from "../features/patients/index.js";
import { billingRoutes } from "../features/billing/index.js";
import { qualityRoutes } from "../features/quality/index.js";
import { alertsRoutes } from "../features/alerts/index.js";
import { misRoutes } from "../features/mis/index.js";
import { opdRoutes } from "../features/opd/index.js";
import { labRoutes } from "../features/lab/index.js";
import { radiologyRoutes } from "../features/radiology/index.js";
import { pharmacyRoutes } from "../features/pharmacy/index.js";
import { storesRoutes } from "../features/stores/index.js";
import { workforceRoutes } from "../features/workforce/index.js";
import { facilitiesRoutes } from "../features/facilities/index.js";
import { edRoutes } from "../features/emergency/index.js";
import { inpatientRoutes } from "../features/inpatient/index.js";
import { otRoutes } from "../features/ot/index.js";
import { recordsChartRoutes } from "../features/records/charts/routes.jsx";
import { releaseRoutes } from "../features/records/releases/index.js";
import { retentionRoutes } from "../features/records/retention/index.js";
import { approvalRoutes } from "../features/platform/approvals/index.js";
import { adminRoutes } from "../features/admin/index.js";
import { RouteError } from "../shared/ErrorBoundary.jsx";
import { APPROVAL_KINDS } from "./approval-kinds.js";
import { AppLayout } from "./AppLayout.jsx";
import { PATIENT_SECTIONS } from "./patient-sections.js";
import { visibleTasks } from "./navigation.js";

const homeTasks = (can) => visibleTasks(can, APPROVAL_KINDS);

const loading = (
  <Center h="100vh">
    <Loader />
  </Center>
);

export const routes = [
  { path: "/login", element: <LoginPage />, errorElement: <RouteError /> },
  { path: "/login/verify", element: <LoginVerifyPage />, errorElement: <RouteError /> },
  {
    element: <RequireAuth />,
    errorElement: <RouteError />,
    hydrateFallbackElement: loading, // shown while a lazy screen loads on the first visit
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <HomePage tasksFor={homeTasks} /> },
          { path: "/change-password", element: <ChangePasswordPage /> },
          { path: "/account/security", lazy: async () => ({ Component: (await import("../features/platform/auth/SecurityPage.jsx")).SecurityPage }) },
          { path: TWO_STEP_SETUP_PATH, lazy: async () => ({ Component: (await import("../features/platform/auth/TwoStepSetupPage.jsx")).TwoStepSetupPage }) },
          ...patientRoutes(PATIENT_SECTIONS),
          ...opdRoutes,
          ...edRoutes,
          ...pharmacyRoutes,
          ...storesRoutes,
          ...workforceRoutes,
          ...facilitiesRoutes,
          ...labRoutes,
          ...radiologyRoutes,
          ...inpatientRoutes,
          ...otRoutes,
          ...billingRoutes,
          ...qualityRoutes,
          ...alertsRoutes,
          ...misRoutes,
          ...recordsChartRoutes,
          ...releaseRoutes,
          ...retentionRoutes,
          ...approvalRoutes(APPROVAL_KINDS),
          ...adminRoutes,
        ],
      },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
];
