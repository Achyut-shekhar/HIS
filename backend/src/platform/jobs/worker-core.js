// The worker, as a function (backend/src/worker.js is the process around it): pg-boss fires each registered job on its cron, the runner
// claims the job_run lease for the run key and runs the handler. pg-boss only schedules and wakes the worker; job_run is the record and the
// dedupe, so a second worker, a late job or a caught-up date can never run one key twice at once or run a SUCCEEDED key again.
//
// pg-boss runs WITHOUT DDL: its schema (pgboss) is created by a migration as his_owner, and it starts with migrate: false and
// createSchema: false, so his_app needs no right to create or alter anything. Queues are rows in pgboss.queue (an INSERT). Every queue gets
// retryLimit 0 (the hourly sweeper is the retry, keyed by job_run), an expiry far above any run, and short retention.
import { PgBoss } from "pg-boss";
import { JOB_NAMES } from "@his/shared/census-rules";
import { alertJobs } from "../alerts/alerts.job.js";
import { errorForLog } from "../http/problem.js";
import { workerLabel } from "./job-run.js";
import { runKeyFor } from "./keys.js";
import { createMaintPool } from "./maint.js";
import { auditPartitionsJob, MAINT_MISSING_CODE, purgeJobs } from "./purge.js";
import { buildRegistry } from "./registry.js";
import { runJob } from "./runner.js";
import { sweeperJob } from "./sweeper.js";

const QUEUE_RETENTION_SEC = 3 * 24 * 3600;

/**
 * createWorker({ config, prisma, logger, moduleJobs, clock, bossFactory })
 *   moduleJobs: the jobs the modules export (collectModuleJobs(modules)).
 *   clock: { now() } for tests. bossFactory: a test double for pg-boss.
 * Returns { registry, runner, start(), stop() }.
 */
export function createWorker({ config, prisma, logger, moduleJobs = [], clock, bossFactory }) {
  const workerId = workerLabel();
  const startedAt = clock ? clock.now() : new Date();
  const maint = createMaintPool({ config, logger });
  const registry = new Map();
  const runner = (job, runKey, triggeredBy) => runJob({ prisma, config, logger, job, runKey, triggeredBy, workerId, maint, clock });
  let startPhase = false;
  const sweeper = sweeperJob({ registry, runner, workerStartedAt: startedAt, onStart: () => startPhase });
  for (const [name, job] of buildRegistry([...moduleJobs, ...purgeJobs(), auditPartitionsJob(), ...alertJobs(), sweeper])) registry.set(name, job);
  let boss = null;

  const now = () => (clock ? clock.now() : new Date());

  async function start() {
    if (!maint) {
      logger.warn(
        { code: MAINT_MISSING_CODE },
        "MAINT_DATABASE_URL is not set: the purge jobs and the audit-partition job will be recorded as SKIPPED. Run `npm run db:bootstrap` to create the login, then restart the worker.",
      );
    }
    boss = bossFactory ? bossFactory() : new PgBoss({
      connectionString: config.DATABASE_URL,
      schema: "pgboss",
      migrate: false, // the schema is built by a migration as his_owner; his_app has no DDL
      createSchema: false,
      reindex: false, // reindexing is DDL
      monitorVacuum: false,
      persistWarnings: false,
      max: config.WORKER_BOSS_POOL_MAX,
      supervise: true,
      schedule: true,
      application_name: "his_worker_boss",
    });
    boss.on("error", (err) => logger.error({ err: errorForLog(err) }, "pg-boss error"));
    await boss.start();

    const queueOptions = { retryLimit: 0, expireInSeconds: config.JOB_EXPIRE_SEC, retentionSeconds: QUEUE_RETENTION_SEC, deleteAfterSeconds: QUEUE_RETENTION_SEC };
    for (const job of registry.values()) {
      if (await boss.getQueue(job.name)) await boss.updateQueue(job.name, queueOptions);
      else await boss.createQueue(job.name, queueOptions);
      await boss.schedule(job.name, job.cron, {}, { tz: job.tz, missed: "skip" }); // a missed slot is the sweeper's to catch up
      await boss.work(job.name, { pollingIntervalSeconds: 5 }, async () => {
        const runKey = runKeyFor(job.name, now());
        await runner(job, runKey, "SCHEDULER"); // the outcome is in job_run; pg-boss is only the clock
      });
    }
    // A schedule left over from a job that no longer exists is removed, so it cannot keep firing into a queue nobody works.
    for (const s of await boss.getSchedules()) if (!registry.has(s.name)) await boss.unschedule(s.name, s.key);

    // On start: the sweeper once, so a worker that was off overnight catches up at once (and the audit partitions are made).
    startPhase = true;
    try {
      await runner(registry.get(JOB_NAMES.SWEEPER), runKeyFor(JOB_NAMES.SWEEPER, now()), "START");
    } finally {
      startPhase = false;
    }
    logger.info({ jobs: [...registry.keys()], maintenance: Boolean(maint) }, "worker started");
  }

  async function stop() {
    if (boss) await boss.stop({ graceful: true, close: true, timeout: config.WORKER_STOP_SEC * 1000 }).catch((err) => logger.warn({ err: errorForLog(err) }, "stopping pg-boss"));
    if (maint) await maint.end().catch((err) => logger.warn({ err: errorForLog(err) }, "closing the maintenance pool"));
  }

  return { registry, runner, start, stop, workerId };
}
