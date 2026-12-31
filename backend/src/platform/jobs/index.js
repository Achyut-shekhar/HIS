// Public API of the platform's background-job library (slice 17): everything else imports from here.
//   - the /platform module (the Background jobs screen's two GETs), composed in modules/index.js like /admin and /approvals
//   - the lease, runner, registry, sweeper and purge jobs the worker (backend/src/worker.js) is built from
//   - withJobTx, for a module's job handler that works in chunks (also available as run.withTx inside a handler)
import { jobsRoutes } from "./jobs.routes.js";

/** The /platform module for createApp. `jobs` is the list of registered job definitions (for their schedules on the screen). */
export function createJobsModule({ jobs = [] } = {}) {
  return { path: "/platform", router: (deps) => jobsRoutes({ ...deps, jobs }) };
}

export { claimRun, finishRun, heartbeat, safeCounts, safeErrorCode, recordRun, succeededKeys, successFacts, workerLabel } from "./job-run.js";
export { runKeyFor } from "./keys.js";
export { createMaintPool } from "./maint.js";
export { AUDIT_PARTITION_MONTHS_AHEAD, auditPartitionsJob, MAINT_MISSING_CODE, PURGE_SQL, purgeJobs } from "./purge.js";
export { buildRegistry, collectModuleJobs, defineJob } from "./registry.js";
export { errorCodeOf, JobLeaseLost, JobReview, JobSkip, needsReview, runJob } from "./runner.js";
export { alarmOverdue, candidateKeys, sweeperJob } from "./sweeper.js";
export { JOB_TX_TIMEOUT_MS, withJobTx } from "./with-job-tx.js";
export { listJobs, listRuns } from "./jobs.service.js";
export { createWorker } from "./worker-core.js";
