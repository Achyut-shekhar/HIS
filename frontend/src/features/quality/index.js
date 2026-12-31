// The quality feature: the death, LAMA and referral reviews (Phase 2 slice 25), incident reporting (slice 34), feedback and complaints (slice 35). Other features and the app reach it only through this file.
export { QUALITY_PERMISSIONS } from "./permissions.js";
export { qualityRoutes } from "./routes.jsx";
export { qualityKeys } from "./reviews/reviews.keys.js";
export { incidentKeys } from "./incidents/incidents.keys.js";
export { INCIDENT_PATHS } from "./incidents/incident-paths.js";
export { useIncidentMenuCounts } from "./incidents/menu-counts.js";
// Feedback and complaints (slice 35)
export { feedbackKeys } from "./feedback/feedback.keys.js";
export { FEEDBACK_PATHS } from "./feedback/feedback-paths.js";
export { complaintKeys } from "./complaints/complaints.keys.js";
export { COMPLAINT_PATHS } from "./complaints/complaint-paths.js";
export { useComplaintMenuCounts } from "./complaints/menu-counts.js";
// The feedback card of a completed OPD visit and an ended stay (slip, paper form, status line); shown only to holders of quality.feedback.slip.
export { FeedbackActions } from "./feedback/FeedbackActions.jsx";
