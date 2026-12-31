// The approvals inbox: requests waiting for a second person's decision, of
// any kind the app registers. Other code reaches it only through this file.
export { approvalRoutes } from "./routes.jsx";
export { approvalKeys } from "./approvals.keys.js";
export { useInbox, useMyRequests } from "./approvals.queries.js";
export { mayApproveAny, mayProposeAny } from "./kinds.jsx";
export { BlockedBadge } from "./RequestStatus.jsx";
