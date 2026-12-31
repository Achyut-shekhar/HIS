// The interim bill on a set day (slice 28, E6, BL9): billing.interim_bills at 06:00 hospital time, one run per hospital date. For each admission in the ward whose stay has reached day N, 2N ... (N is
// the billing setting, 7 by default) and that has no interim bill dated within the last N days, it makes an interim bill through the executive's own code (makeBillIn), as the system user,
// each admission in its own transaction under its admission lock. Once per admission per day however often it runs: the rule asks for a bill dated today first, the database
// refuses a second system bill on a day (ip_bill_one_system_interim_per_day), and a finished run key is not claimed again. A run for a date that has just ended, made after midnight, decides by
// its own date. Result: { made, skipped } (skipped: due, but the admission was not billable at the moment or the bill could not be made; its id is in the log, never a name).
import { INTERIM_JOB_KEY, interimDue } from "@his/shared/billing-control-rules";
import { JobLeaseLost, JobSkip, errorCodeOf } from "#platform/jobs/index.js";
import { getSettings } from "../settings/settings.service.js";
import * as repo from "./ip-bill.repo.js";
import { makeSystemInterim } from "./ip-bill.service.js";

export function interimBillsJob() {
  return {
    name: INTERIM_JOB_KEY,
    async handler(run) {
      if (!run.date) throw new JobSkip("INTERIM_BAD_DATE");
      const { interimEveryDays } = (await getSettings({ prisma: run.prisma })).settings;
      let made = 0;
      let skipped = 0;
      for (const c of await repo.interimCandidates(run.prisma)) {
        const pre = interimDue({ status: "IN_WARD", stayStartedOn: c.stayStartedOn, today: run.date, everyDays: interimEveryDays, lastInterimOn: c.lastInterimOn });
        if (!pre.due) continue;
        await run.checkpoint();
        try {
          const out = await run.withTx((tx) => makeSystemInterim(tx, { admissionId: c.admissionId, runDate: run.date, everyDays: interimEveryDays, now: run.now() }));
          if (out.made) made += 1;
          else skipped += 1;
        } catch (err) {
          if (err instanceof JobLeaseLost) throw err;
          run.logger.warn({ admissionId: c.admissionId, errorCode: errorCodeOf(err) }, "interim bill not made");
          skipped += 1;
        }
      }
      run.logger.info({ made, skipped }, "interim bills made");
      return { made, skipped };
    },
  };
}
