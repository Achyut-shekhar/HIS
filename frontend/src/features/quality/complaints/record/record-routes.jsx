// The Record a complaint route (slice 35): quality.complaint.record, any scope (a ward nurse holds it through a unit grant). COMPLAINT_PATHS.record is a fixed word, matched before /quality/complaints/:id.
import { RequirePermission } from "../../../platform/auth/index.js";
import { QUALITY_PERMISSIONS } from "../../permissions.js";

export const recordComplaintRoutes = [
  {
    element: <RequirePermission code={QUALITY_PERMISSIONS.complaintRecord} />,
    children: [{ path: "/quality/complaints/new", lazy: async () => ({ Component: (await import("./RecordComplaintPage.jsx")).RecordComplaintPage }) }],
  },
];
