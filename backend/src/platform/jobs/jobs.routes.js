// GET /api/v1/platform/jobs and /platform/jobs/:name/runs: the Background jobs screen (IT admin, medical superintendent). Read-only.
// Permission platform.jobs.read, hospital-wide. No patient data, no money, no buttons.
import express from "express";
import { jobNameParams, jobRunsQuery, jobsQuery } from "@his/shared/contracts/census";
import { requirePermission } from "../authz/permissions.js";
import { validate } from "../http/validate.js";
import { listJobs, listRuns } from "./jobs.service.js";

export function jobsRoutes({ auth, prisma, now, jobs }) {
  const router = express.Router();
  router.use(auth.authenticate());
  const read = requirePermission("platform.jobs.read", { hospitalWide: true });

  router.get("/jobs", read, validate({ query: jobsQuery }), async (req, res) => {
    res.json(await listJobs({ prisma, now, jobs }));
  });

  router.get("/jobs/:name/runs", read, validate({ params: jobNameParams, query: jobRunsQuery }), async (req, res) => {
    res.json({ runs: await listRuns(prisma, req.params.name, res.locals.query.limit) });
  });

  return router;
}
