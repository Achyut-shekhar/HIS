// The midnight census job (slice 17, spec W5, W10): inpatient.midnight_census, one run per hospital date, the key being the date the census
// is for (yesterday at fire time). The scheduler fires it just after midnight; the sweeper runs the dates a worker missed, oldest first.
// Each run computes as of its own instant, so a catch-up equals the on-time run. The platform leases the run (job_run); the census's
// own rows (census_run, a unit chunk at a time) are what make a resumed or repeated run post once.
import { censusDateAllowed, JOB_NAMES } from "@his/shared/census-rules";
import { hospitalDate } from "@his/shared/dates";
import { JobSkip } from "#platform/jobs/index.js";
import { getCensusFirstDate } from "#platform/settings/index.js";
import { takeCensus } from "./census.engine.js";

/** Why a date is not taken, as the code its SKIPPED run records. */
const SKIP_CODE = Object.freeze({
  NOT_SWITCHED_ON: "CENSUS_NOT_SWITCHED_ON",
  BEFORE_START: "CENSUS_BEFORE_FIRST_DATE",
  NOT_YET: "CENSUS_NOT_YET",
  INVALID: "CENSUS_BAD_DATE",
});

/** The job definition the inpatient module exports. */
export function censusJob() {
  return {
    name: JOB_NAMES.CENSUS,
    firstDate: ({ prisma }) => getCensusFirstDate(prisma),
    async handler(run) {
      const allowed = censusDateAllowed(run.date, hospitalDate(run.now()), await getCensusFirstDate(run.prisma));
      if (!allowed.ok) throw new JobSkip(SKIP_CODE[allowed.reason]);
      const out = await takeCensus({
        date: run.date,
        triggeredBy: run.triggeredBy === "SCHEDULER" ? "SCHEDULER" : "SWEEPER",
        runTx: (fn, opts) => run.withTx(fn, opts),
        checkpoint: () => run.checkpoint(),
        log: run.logger,
      });
      if (out.skipped) {
        run.logger.info({ why: out.why }, "census already taken or being rerun");
        return { units: 0, lines: 0, carried: 0, charges: 0, exceptions: 0, reversed: 0, skipped_final_bill: 0 };
      }
      return out.counts;
    },
  };
}
