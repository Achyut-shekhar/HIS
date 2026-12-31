// The digest job (slice 36, E6): mis.digest at 09:00, key = today (the digest date), due 09:15 the same day, catch-up on. It builds the digest of the key's date once: freezes yesterday's numbers if the snapshot has not
// run, evaluates the enabled signals, writes the digest with its flags, and tells the president (LIVE) or the medical superintendent (SHADOW). A key that already has a digest changes nothing. A digest built after
// 09:15 is marked late. It returns counts only (no owner, no item, no name reaches the log).
import { JOB_NAMES } from "@his/shared/census-rules";
import { hospitalDate } from "@his/shared/dates";
import { JobSkip } from "#platform/jobs/index.js";
import { misFirstDate } from "../snapshots/snapshot.job.js";
import { buildDigest } from "./digest.service.js";

export function digestJob({ signals, measures }) {
  return {
    name: JOB_NAMES.MIS_DIGEST,
    firstDate: misFirstDate,
    async handler(run) {
      const now = run.now();
      if (run.date === null || run.date > hospitalDate(now)) throw new JobSkip("MIS_DATE_NOT_YET"); // a digest is not built ahead of its day
      const out = await buildDigest({ db: run.prisma, runTx: (fn) => run.withTx(fn), signals, measures, date: run.date, now, logger: run.logger });
      const counts = out.built ? { built: 1, flags: out.flags, late: out.late ? 1 : 0, live: out.audience === "LIVE" ? 1 : 0, signalsSkipped: out.signalsSkipped } : { built: 0, flags: 0, late: 0, live: 0, signalsSkipped: 0 };
      run.logger.info({ counts }, "digest run");
      return counts;
    },
  };
}
