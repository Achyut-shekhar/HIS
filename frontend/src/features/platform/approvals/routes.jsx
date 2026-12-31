// The approvals screens, lazy-loaded, for every signed-in user: the server
// decides what each one may see and decide. The app passes the kinds it
// knows (app/approval-kinds.js); the platform never imports a hospital
// module. URLs carry only request ids (random UUIDs).
import { ApprovalKindsOutlet, checkKinds } from "./kinds.jsx";

export function approvalRoutes(kinds) {
  checkKinds(kinds);
  return [
    {
      element: <ApprovalKindsOutlet kinds={kinds} />,
      children: [
        { path: "/approvals", lazy: async () => ({ Component: (await import("./InboxPage.jsx")).InboxPage }) },
        { path: "/approvals/mine", lazy: async () => ({ Component: (await import("./MyRequestsPage.jsx")).MyRequestsPage }) },
        { path: "/approvals/:approvalId", lazy: async () => ({ Component: (await import("./ApprovalPage.jsx")).ApprovalPage }) },
      ],
    },
  ];
}
