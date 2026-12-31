// The job registry. A module feeds its jobs through its index.js as `jobs: [{ name, cron, tz, handler, firstDate? }]` on the object it
// returns (next to path and router); the worker collects them with the platform's own (purges, partitions, sweeper). The worker never
// imports a feature file, and the platform never imports a module (lint).
//   name      one of JOB_NAMES (shared/src/census-rules.js): the catalogue gives the Background jobs screen its label, key kind and deadline
//   cron      five fields in `tz`; default: the catalogue's
//   tz        default Asia/Kolkata
//   handler   async (run) => counts | void (see runner.js)
//   firstDate async ({ prisma }) => "YYYY-MM-DD" | null, for jobs the sweeper catches up (the census: the census_first_date setting)
// The job's deadline is read from the shared catalogue (the overdue rule lives in shared/), not from the definition.
import { HOSPITAL_TIME_ZONE } from "@his/shared/dates";
import { JOB_CATALOGUE } from "@his/shared/census-rules";

const CRON = /^\S+(\s+\S+){4}$/;

/** Checks a job definition and fills the defaults; returns a frozen copy. */
export function defineJob(def) {
  if (!def || typeof def !== "object") throw new TypeError("a job is an object");
  const catalogue = JOB_CATALOGUE[def.name];
  if (!catalogue) throw new TypeError(`unknown job ${String(def.name)}: add it to JOB_NAMES and JOB_CATALOGUE in shared/src/census-rules.js`);
  if (typeof def.handler !== "function") throw new TypeError(`job ${def.name} needs a handler function`);
  const cron = def.cron ?? catalogue.cron;
  if (typeof cron !== "string" || !CRON.test(cron.trim())) throw new TypeError(`job ${def.name}: cron must have five fields`);
  const tz = def.tz ?? HOSPITAL_TIME_ZONE;
  if (typeof tz !== "string" || tz.length === 0) throw new TypeError(`job ${def.name}: tz must be a time zone name`);
  if (def.firstDate !== undefined && typeof def.firstDate !== "function") throw new TypeError(`job ${def.name}: firstDate must be an async function`);
  return Object.freeze({ name: def.name, cron: cron.trim(), tz, handler: def.handler, firstDate: def.firstDate });
}

/** A name -> job Map from definitions; a name defined twice is an error. */
export function buildRegistry(defs) {
  const registry = new Map();
  for (const def of defs) {
    const job = defineJob(def);
    if (registry.has(job.name)) throw new Error(`job ${job.name} is defined twice`);
    registry.set(job.name, job);
  }
  return registry;
}

/** The jobs the modules export: `modules` is the list createModules() returns. */
export function collectModuleJobs(modules) {
  return modules.flatMap((mod) => (Array.isArray(mod?.jobs) ? mod.jobs : []));
}
