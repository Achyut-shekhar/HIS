// The emergency screens, lazy-loaded. Each needs a grant of its permission for any unit (the server checks the same on
// every request and scopes what each user sees: a head of department reads only their unit's medico-legal records).
// URLs carry only ids (random UUIDs) and fixed words: never a name, a UHID or anything typed.
// - /ed/board: the Emergency board (ed.case.read).
// - /ed/cases/:encounterId: one case (ed.case.read).
// - /ed/arrival: New arrival (ed.case.register).
// - /ed/mlc: the MLC register; /ed/mlc/:mlcId: one medico-legal record (ed.mlc.read).
import { RequirePermission } from "../platform/auth/index.js";
import { ED_PERMISSIONS } from "./permissions.js";

export { ED_PERMISSIONS };

export const edRoutes = [
  {
    element: <RequirePermission code={ED_PERMISSIONS.caseRead} />,
    children: [
      { path: "/ed/board", lazy: async () => ({ Component: (await import("./board/BoardPage.jsx")).BoardPage }) },
      { path: "/ed/cases/:encounterId", lazy: async () => ({ Component: (await import("./case/CasePage.jsx")).CasePage }) },
    ],
  },
  {
    element: <RequirePermission code={ED_PERMISSIONS.caseRegister} />,
    children: [{ path: "/ed/arrival", lazy: async () => ({ Component: (await import("./arrival/ArrivalPage.jsx")).ArrivalPage }) }],
  },
  {
    element: <RequirePermission code={ED_PERMISSIONS.mlcRead} />,
    children: [
      { path: "/ed/mlc", lazy: async () => ({ Component: (await import("./mlc/MlcRegisterPage.jsx")).MlcRegisterPage }) },
      { path: "/ed/mlc/:mlcId", lazy: async () => ({ Component: (await import("./mlc/MlcPage.jsx")).MlcPage }) },
    ],
  },
];
