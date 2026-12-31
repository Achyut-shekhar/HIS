// The daily snapshot job (slice 36, E5): mis.daily_snapshot at 00:30, key = yesterday (the date to freeze), due 08:00 the next day, catch-up on. It freezes the date's measures, then counts again the seven dates
// before it and writes a restatement for each number that changed. A repeat of the same key changes nothing (the frozen values are inserted once; a restatement is reported once). It returns counts only.
import { JOB_NAMES } from "@his/shared/census-rules";
import { hospitalDate } from "@his/shared/dates";
import { JobSkip } from "#platform/jobs/index.js";
import { freezeDate, recountBefore } from "./snapshots.service.js";
import * as repo from "./snapshots.repo.js";

/** The date the catch-up of the mis jobs starts from: the day the rules were first written. Shared by both jobs and the "jobs missed" signal. */
export const misFirstDate = ({ prisma }) => repo.firstDate(prisma);

export function dailySnapshotJob({ measures }) {
  return {
    name: JOB_NAMES.MIS_DAILY_SNAPSHOT,
    firstDate: misFirstDate,
    async handler(run) {
      const now = run.now();
      if (run.date === null || run.date >= hospitalDate(now)) throw new JobSkip("MIS_DATE_NOT_OVER"); // today's numbers are not final until the day is over
      const froze = await freezeDate({ db: run.prisma, runTx: (fn) => run.withTx(fn), registry: measures, date: run.date, now, logger: run.logger });
      await run.checkpoint();
      const recount = await recountBefore({ db: run.prisma, runTx: (fn) => run.withTx(fn), registry: measures, key: run.date, now, logger: run.logger });
      const counts = { frozen: froze.frozen, notRegistered: froze.notRegistered, examined: recount.examined, restated: recount.restated };
      run.logger.info({ counts }, "daily snapshot run");
      return counts;
    },
  };
}
