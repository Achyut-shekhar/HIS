// The quality module's routes, under /api/v1/quality (shapes in shared/src/contracts/reviews.js, incidents.js, feedback.js and complaints.js).
import express from "express";
import { complaintsRoutes } from "./features/complaints/complaints.routes.js";
import { feedbackReportsRoutes } from "./features/feedback/feedback.reports.routes.js";
import { feedbackRoutes } from "./features/feedback/feedback.routes.js";
import { incidentsRoutes } from "./features/incidents/incidents.routes.js";
import { reviewsRoutes } from "./features/reviews/reviews.routes.js";

export function qualityRouter({ auth, prisma, now, config }) {
  const router = express.Router();
  router.use(auth.authenticate());
  router.use(reviewsRoutes({ prisma, now }));
  router.use(incidentsRoutes({ prisma, now }));
  router.use(feedbackRoutes({ prisma, now, config }));
  router.use(feedbackReportsRoutes({ prisma }));
  router.use(complaintsRoutes({ prisma, now }));
  return router;
}
