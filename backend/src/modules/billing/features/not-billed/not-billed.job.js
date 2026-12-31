// The nightly Not billed check (slice 28, E5): billing.not_billed_check at 02:00 hospital time, one run per hospital date. It counts yesterday's work done with no charge, yesterday's work
// done after its charge was reversed, and every charge exception waiting more than 2 days, and stores the three counts on its job_run. A count above 0 ends the run NEEDS_REVIEW
// (done, a person should look; never FAILED). Read-only: it changes nothing, so a second run of the same key gives the same counts (and a finished key is not claimed again).
import { NOT_BILLED_JOB_KEY } from "@his/shared/billing-control-rules";
import { JobSkip, needsReview } from "#platform/jobs/index.js";
import { nightlyCounts } from "./not-billed.service.js";

export function notBilledJob() {
  return {
    name: NOT_BILLED_JOB_KEY,
    async handler(run) {
      if (!run.date) throw new JobSkip("NOT_BILLED_BAD_DATE");
      const { counts, status } = await nightlyCounts(run.prisma, run.date);
      run.logger.info({ counts }, "not billed counted");
      return status === "NEEDS_REVIEW" ? needsReview(counts) : counts;
    },
  };
}
