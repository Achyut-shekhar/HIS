// The routes of the three feedback reports (slice 35). Each is a lazy page behind quality.feedback.read or quality.complaint.handle (a head of department:
// their own department; the server narrows). Spread into complaintRoutes (../../complaints/complaints-routes.jsx).
import { FEEDBACK_READERS, RequireAnyPermission } from "../../complaints/parts.jsx";
import { FEEDBACK_PATHS } from "../feedback-paths.js";

export const reportRoutes = [
  {
    element: <RequireAnyPermission codes={FEEDBACK_READERS} />,
    children: [
      { path: FEEDBACK_PATHS.scores, lazy: async () => ({ Component: (await import("./pages.jsx")).ScoresPage }) },
      { path: FEEDBACK_PATHS.comments, lazy: async () => ({ Component: (await import("./pages.jsx")).CommentsPage }) },
      { path: FEEDBACK_PATHS.complaintTimes, lazy: async () => ({ Component: (await import("./pages.jsx")).ComplaintTimesPage }) },
    ],
  },
];
