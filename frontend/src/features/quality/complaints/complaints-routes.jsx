// Quality routes for complaints and the feedback reports (slice 35, the complaints and reports builder). Each is a route object with a lazy page behind a guard;
// URLs are COMPLAINT_PATHS and FEEDBACK_PATHS: fixed words and ids (random UUIDs), never a name or anything typed.
// - COMPLAINT_PATHS.record (Record a complaint) is built by the slip and form builder: ./record/record-routes.jsx. COMPLAINT_PATHS.list: quality.complaint.read or quality.complaint.handle (the server narrows to the
//   caller's department). COMPLAINT_PATHS.one(id): any login; the server answers 404 to anyone who may not read it.
// - FEEDBACK_PATHS.scores, .comments and .complaintTimes: quality.feedback.read or quality.complaint.handle (own department): ./reports-routes.jsx.
// Static paths rank above /quality/complaints/:id in the router, so /quality/complaints/new never opens a complaint page.
import { reportRoutes } from "../feedback/reports/reports-routes.jsx";
import { COMPLAINT_READERS, RequireAnyPermission } from "./parts.jsx";

export const complaintRoutes = [
  {
    element: <RequireAnyPermission codes={COMPLAINT_READERS} />,
    children: [{ path: "/quality/complaints", lazy: async () => ({ Component: (await import("./ComplaintsPage.jsx")).ComplaintsPage }) }],
  },
  { path: "/quality/complaints/:id", lazy: async () => ({ Component: (await import("./ComplaintPage.jsx")).ComplaintPage }) },
  ...reportRoutes,
];
