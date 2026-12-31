// Which run key a firing of a job is for. A daily job's key is a hospital date, a monthly job's a month, a frequent job's a minute.
import { addDays, hospitalDate } from "@his/shared/dates";
import { JOB_CATALOGUE } from "@his/shared/census-rules";

/**
 * The run key of `name` fired at `now`: the census (keyIsDayBefore) is for the day that just ended, the other daily jobs for today
 * (hospital date, so 18:29:59Z is still the 13th and 18:30:00Z the 14th), a monthly job for this month, and a frequent (TICK) job
 * for its UTC minute ("2026-12-18T11:05").
 */
export function runKeyFor(name, now) {
  const def = JOB_CATALOGUE[name];
  if (!def) throw new TypeError(`unknown job ${name}`);
  const today = hospitalDate(now);
  if (def.keyKind === "MONTH") return today.slice(0, 7);
  if (def.keyKind === "DATE") return def.keyIsDayBefore ? addDays(today, -1) : today;
  return now.toISOString().slice(0, 16);
}
