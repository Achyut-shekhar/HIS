// The cleaning rounds job (slice 33, E2 and E6): facilities.cleaning_rounds at 00:05 hospital time, one run per hospital date. For the run's date it
//   1. makes the rounds of every active slot of an active area that runs on that weekday and has started (a slot added or made active today starts tomorrow), once per slot and day, then
//   2. marks every round of an earlier day that is still DUE as MISSED (a person never does; a round a person holds at this moment is left for the next run).
// A second or a racing run of the same date makes nothing more (the unique slot and day, ON CONFLICT DO NOTHING; the named lock makes a racing run wait). Rounds of a day a night's run was missed
// are not made later (the sweeper runs today's key only); the alarm still fires. It returns counts only: no area, unit or name reaches the log or the job screen.
import { JOB_NAMES } from "@his/shared/census-rules";
import { lockByName } from "#platform/db/locks.js";
import { JobSkip } from "#platform/jobs/index.js";
import * as repo from "./cleaning.repo.js";

export const CLEANING_JOB_LOCK = "facilities.cleaning_rounds";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Does the work of one date inside `tx` (a system-user transaction) and returns { made, missed }. */
export async function makeCleaningRounds(tx, date) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', '30s', true)`;
  await lockByName(tx, CLEANING_JOB_LOCK);
  const made = await repo.makeRounds(tx, date);
  const missed = await repo.markMissed(tx, date);
  return { made, missed };
}

export function cleaningRoundsJob() {
  return {
    name: JOB_NAMES.FACILITIES_CLEANING_ROUNDS,
    async handler(run) {
      if (!run.date || !DATE.test(run.date)) throw new JobSkip("CLEANING_ROUNDS_BAD_DATE");
      const counts = await run.withTx((tx) => makeCleaningRounds(tx, run.date));
      run.logger.info({ counts }, "cleaning rounds made");
      return counts;
    },
  };
}
