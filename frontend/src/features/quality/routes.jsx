// The quality screens, lazy-loaded. Each needs a grant of quality.review.read for any unit (the server checks the same on every request and
// scopes what each user sees: the head of department reads only its own department's cases). URLs carry only ids (random UUIDs) and fixed words.
// - /quality/reviews: the Reviews page.
// - /quality/reviews/:reviewId: one review.
// - Incident reporting (slice 34): ./incidents/incidents-routes.jsx, spread below.
// - Complaints (slice 35): ./complaints/complaints-routes.jsx; feedback reports (slice 35): ./feedback/feedback-routes.jsx. Both spread below.
import { RequirePermission } from "../platform/auth/index.js";
import { complaintRoutes } from "./complaints/complaints-routes.jsx";
import { recordComplaintRoutes } from "./complaints/record/record-routes.jsx";
import { feedbackRoutes } from "./feedback/feedback-routes.jsx";
import { incidentRoutes } from "./incidents/incidents-routes.jsx";
import { QUALITY_PERMISSIONS } from "./permissions.js";

export { QUALITY_PERMISSIONS };

export const qualityRoutes = [
  ...incidentRoutes,
  ...complaintRoutes,
  ...recordComplaintRoutes,
  ...feedbackRoutes,
  {
    element: <RequirePermission code={QUALITY_PERMISSIONS.reviewRead} />,
    children: [
      { path: "/quality/reviews", lazy: async () => ({ Component: (await import("./reviews/ReviewsPage.jsx")).ReviewsPage }) },
      { path: "/quality/reviews/:reviewId", lazy: async () => ({ Component: (await import("./reviews/ReviewPage.jsx")).ReviewPage }) },
    ],
  },
];
