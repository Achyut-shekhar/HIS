// The two monthly MIS jobs (slice 37, M5, M7). mis.monthly_pack: cron `0 6 1 * *`, key = the month the run happens in, builds the pack of the month BEFORE it (due 12:00 on the 1st; the sweeper's MONTH catch-up
// runs it after that if missed). A month that already has a pack changes nothing. mis.monthly_release: daily at 06:15, key = today, announces each LIVE pack whose doctor window has passed. Counts only in the log.
import { JOB_NAMES } from "@his/shared/census-rules";
import { hospitalDate } from "@his/shared/dates";
import { isMonth, previousMonth } from "@his/shared/kpi-rules";
import { JobSkip } from "#platform/jobs/index.js";
import { buildPack } from "./pack.build.js";
import { releaseDuePacks } from "./monthly.service.js";

export function monthlyPackJob({ monthly, measures }) {
  return {
    name: JOB_NAMES.MIS_MONTHLY_PACK,
    async handler(run) {
      const now = run.now();
      const key = run.runKey;
      if (!isMonth(key)) throw new JobSkip("MIS_MONTH_KEY_INVALID");
      if (key > hospitalDate(now).slice(0, 7)) throw new JobSkip("MIS_MONTH_NOT_YET"); // a pack is not built ahead of its month
      const out = await buildPack({ db: run.prisma, runTx: (fn) => run.withTx(fn), monthly, measures, month: previousMonth(key), now, logger: run.logger });
      const counts = out.built ? { built: 1, scorecards: out.scorecards, late: out.late ? 1 : 0, live: out.audience === "LIVE" ? 1 : 0, notRegistered: out.notRegistered } : { built: 0, scorecards: 0, late: 0, live: 0, notRegistered: 0 };
      run.logger.info({ counts }, "monthly pack run");
      return counts;
    },
  };
}

export function monthlyReleaseJob() {
  return {
    name: JOB_NAMES.MIS_MONTHLY_RELEASE,
    async handler(run) {
      const now = run.now();
      if (run.date === null || run.date > hospitalDate(now)) throw new JobSkip("MIS_DATE_NOT_YET");
      const released = await releaseDuePacks({ db: run.prisma, runTx: (fn) => run.withTx(fn), now });
      run.logger.info({ counts: { released } }, "monthly release run");
      return { released };
    },
  };
}
