// Midnight census and background-job rules both sides need (Phase 2 slice 17, spec W4, W5, W10, W11). Pure: "now" is
// always passed in (an ISO instant string or a Date). Dates are YYYY-MM-DD in hospital time (Asia/Kolkata).
import { addDays, daysBetween, hospitalDate, isDateOnly, startOfHospitalDay } from "./dates.js";

function ms(instant) {
  const t = instant instanceof Date ? instant.getTime() : new Date(instant).getTime();
  if (!Number.isFinite(t)) throw new TypeError("expected a valid instant");
  return t;
}

// ---- Census instant and allowed dates (W4, W5)
/** Census runs and reruns look back at most this many days (the sweeper's catch-up window, W10). */
export const CENSUS_CATCH_UP_DAYS = 31;
/** The census of a date is as of 00:00 hospital time starting the next date. */
export const CENSUS_REASON_MIN = 10;
export const CENSUS_REASON_MAX = 300;

/** The instant the census of `date` is taken as of: 00:00 Asia/Kolkata of date+1 (= `date` 18:30:00Z). Returns a Date. */
export function censusInstant(date) {
  return startOfHospitalDay(addDays(date, 1));
}
/** censusInstant as an ISO string ("2026-12-16T18:30:00.000Z"). */
export const censusInstantIso = (date) => censusInstant(date).toISOString();

/** The census dates a status is one of. */
export const CENSUS_RUN_STATUSES = Object.freeze(["RUNNING", "SUCCEEDED", "FAILED"]);
export const CENSUS_RUN_STATUS_LABELS = Object.freeze({ RUNNING: "Running", SUCCEEDED: "Done", FAILED: "Failed" });
export const CENSUS_TRIGGERS = Object.freeze(["SCHEDULER", "SWEEPER", "PERSON"]);
export const CENSUS_TRIGGER_LABELS = Object.freeze({ SCHEDULER: "Midnight job", SWEEPER: "Catch-up", PERSON: "Run again" });
/** A line's result: a normal priced charge, or a charge exception (no tariff) that billing prices from its queue. */
export const CENSUS_LINE_CHARGE_STATES = Object.freeze(["CHARGED", "EXCEPTION"]);
/** The charge source posted by a census line (billing's charge source list gains it). */
export const BED_DAY_CHARGE_SOURCE = "IPD_BED_DAY";
export const NO_TARIFF_TEXT = "No tariff: billing will price it";

/**
 * Whether the census of `date` may run: a real date, before hospital today (strictly: the census of today cannot be taken
 * until midnight has passed), and on or after `firstDate` (the census_first_date setting; null = not switched on yet).
 * Returns { ok: true } or { ok: false, reason: "INVALID" | "NOT_YET" | "BEFORE_START" | "NOT_SWITCHED_ON" }.
 */
export function censusDateAllowed(date, today, firstDate) {
  if (!isDateOnly(date) || !isDateOnly(today)) return { ok: false, reason: "INVALID" };
  if (firstDate === null || firstDate === undefined) return { ok: false, reason: "NOT_SWITCHED_ON" };
  if (!isDateOnly(firstDate)) return { ok: false, reason: "INVALID" };
  if (daysBetween(date, today) < 1) return { ok: false, reason: "NOT_YET" };
  if (daysBetween(firstDate, date) < 0) return { ok: false, reason: "BEFORE_START" };
  return { ok: true };
}
export const isCensusDateAllowed = (date, today, firstDate) => censusDateAllowed(date, today, firstDate).ok;
export const CENSUS_DATE_REFUSAL_TEXT = Object.freeze({
  INVALID: "Enter the day as YYYY-MM-DD",
  NOT_YET: "The census of a day can be taken only after that day has ended",
  BEFORE_START: "The census starts from its first date; earlier days are not charged",
  NOT_SWITCHED_ON: "The census is not switched on yet",
});

/**
 * Every census date a sweeper should look at, oldest first: from max(firstDate, today - CENSUS_CATCH_UP_DAYS) to yesterday.
 * Empty when not switched on or when firstDate is today or later.
 */
export function censusCatchUpDates(today, firstDate) {
  if (firstDate === null || firstDate === undefined || !isDateOnly(firstDate) || !isDateOnly(today)) return [];
  const floor = addDays(today, -CENSUS_CATCH_UP_DAYS);
  const from = daysBetween(firstDate, floor) > 0 ? floor : firstDate;
  const out = [];
  for (let d = from; daysBetween(d, today) >= 1; d = addDays(d, 1)) out.push(d);
  return out;
}

// ---- The bed-day rule (W4)
/**
 * Whether a bed stay is open at `instant` and so is one bed-day: started at or before the instant, not voided, and not
 * ended at or before it (a stay that ended exactly at the instant is closed; a transfer at the instant counts the new
 * stay only). `stay` is { startedAt, endedAt | null, voidedAt | null }.
 */
export function isStayOpenAt(stay, instant) {
  if (stay.voidedAt !== null && stay.voidedAt !== undefined) return false;
  const t = ms(instant);
  if (ms(stay.startedAt) > t) return false;
  return stay.endedAt === null || stay.endedAt === undefined || ms(stay.endedAt) > t;
}
/** The stays that are one bed-day at `instant`, in the order given. */
export const bedDayStays = (stays, instant) => stays.filter((s) => isStayOpenAt(s, instant));
/** The bed-day stays of census date `date`. */
export const bedDayStaysOn = (stays, date) => bedDayStays(stays, censusInstant(date));

// ---- The superseding diff (W5)
/**
 * Compares the old run's lines with the lines the new run would have. A line is { admissionId, bedClass, priceListId, ... }
 * and its identity is the admission (one bed-day per admission and date). Returns
 *   { carried: [{ before, after }], removed: [line], added: [line], changed: [{ before, after }] }
 * carried = same class and price list (no new charge); removed = gone (reverse its charge); added = new (post a charge);
 * changed = class or price list differs (reverse the old charge and post a new one). Order follows the inputs.
 * Throws a TypeError when either list has two lines for one admission.
 */
export function supersedeDiff(oldLines, newLines) {
  const index = (lines, what) => {
    const m = new Map();
    for (const l of lines) {
      if (m.has(l.admissionId)) throw new TypeError(`${what} has two lines for one admission`);
      m.set(l.admissionId, l);
    }
    return m;
  };
  const before = index(oldLines, "old census");
  const after = index(newLines, "new census");
  const out = { carried: [], removed: [], added: [], changed: [] };
  for (const b of oldLines) {
    const a = after.get(b.admissionId);
    if (!a) out.removed.push(b);
    else if (a.bedClass === b.bedClass && (a.priceListId ?? null) === (b.priceListId ?? null)) out.carried.push({ before: b, after: a });
    else out.changed.push({ before: b, after: a });
  }
  for (const a of newLines) if (!before.has(a.admissionId)) out.added.push(a);
  return out;
}
/** Counts of a supersedeDiff, as the Run again screen shows them: charges posted = added + changed, reversed = removed + changed. */
export function supersedeSummary(diff) {
  return {
    carried: diff.carried.length,
    added: diff.added.length,
    removed: diff.removed.length,
    changed: diff.changed.length,
    chargesPosted: diff.added.length + diff.changed.length,
    chargesReversed: diff.removed.length + diff.changed.length,
  };
}

// ---- Background jobs (W3, W10, W11)
export const JOB_NAMES = Object.freeze({
  CENSUS: "inpatient.midnight_census",
  EXPIRE_HOLDS: "inpatient.expire_holds",
  PURGE_REFRESH_TOKENS: "platform.purge_refresh_tokens",
  PURGE_RATE_LIMITS: "platform.purge_rate_limits",
  PURGE_IDEMPOTENCY_KEYS: "platform.purge_idempotency_keys",
  AUDIT_PARTITIONS: "platform.audit_partitions",
  SWEEPER: "platform.sweeper",
  NOT_BILLED_CHECK: "billing.not_billed_check",
  INTERIM_BILLS: "billing.interim_bills",
  HR_RENEWAL_ALERTS: "hr.renewal_alerts",
  HR_STAFF_EXIT: "hr.staff_exit",
  FACILITIES_ESCALATIONS: "facilities.escalations",
  FACILITIES_CLEANING_ROUNDS: "facilities.cleaning_rounds", // slice 33: makes the day's cleaning rounds and marks earlier ones missed
  FACILITIES_COMPLIANCE_ALERTS: "facilities.compliance_alerts", // slice 33: writes the licence and statutory duty alerts
  ALERT_ESCALATIONS: "platform.alert_escalations", // slice 34: moves an alert nobody acknowledged in time up a level
  QUALITY_COMPLAINT_INTAKE: "quality.complaint_intake", // slice 35: raises the department head alert for a complaint the patient page made
  MIS_DAILY_SNAPSHOT: "mis.daily_snapshot", // slice 36: freezes yesterday's numbers at 00:30 and recounts the 7 dates before it
  MIS_DIGEST: "mis.digest", // slice 36: builds the digest at 09:00 (due 09:15) and tells the president or, in shadow, the medical superintendent
  MIS_MONTHLY_PACK: "mis.monthly_pack", // slice 37: on the 1st at 06:00 (due 12:00) builds the monthly MIS pack and the doctor scorecards of the month before
  MIS_MONTHLY_RELEASE: "mis.monthly_release", // slice 37: daily at 06:15 releases LIVE packs whose doctor window (3 days) has passed and tells the readers
});
/** job_run.status. SKIPPED is a run that could not start for a missing setting (no MAINT_DATABASE_URL), not a failure. */
// NEEDS_REVIEW (slice 28): the job ran to the end and found something for a person to look at (a Not billed count above 0); it counts as done for the overdue rule.
export const JOB_RUN_STATUSES = Object.freeze(["RUNNING", "SUCCEEDED", "FAILED", "SKIPPED", "NEEDS_REVIEW"]);
export const JOB_RUN_STATUS_LABELS = Object.freeze({ RUNNING: "Running", SUCCEEDED: "Done", FAILED: "Failed", SKIPPED: "Skipped", NEEDS_REVIEW: "Needs review" });
/** What a run key looks like: DATE "YYYY-MM-DD", MONTH "YYYY-MM", TICK a free-form slot (a 5-minute or hourly slot). */
export const JOB_KEY_KINDS = Object.freeze(["DATE", "MONTH", "TICK"]);
/** Retention defaults (W8). */
export const REFRESH_TOKEN_RETENTION_DAYS_DEFAULT = 90;
export const IDEMPOTENCY_KEY_RETENTION_DAYS = 30;
export const JOB_RUNS_SHOWN = 20;
export const JOBS_REFRESH_SECONDS = 60;

/**
 * The catalogue the Background jobs screen and the overdue rule read. `cron` is the default schedule (a module may be
 * configured otherwise; the screen shows what the job reports). deadline (DATE and MONTH jobs): the run for key K is
 * overdue (strictly after the deadline) if it has not SUCCEEDED by startOfDay(K + dayOffset) + minutes. staleAfterMinutes (TICK jobs): overdue if the
 * last success is older than that (or there is none and the worker has been up that long).
 */
export const JOB_CATALOGUE = Object.freeze({
  [JOB_NAMES.CENSUS]: Object.freeze({ label: "Midnight census", cron: "5 0 * * *", keyKind: "DATE", keyIsDayBefore: true, deadline: Object.freeze({ dayOffset: 1, minutes: 120 }), catchUp: true, link: "census" }),
  [JOB_NAMES.EXPIRE_HOLDS]: Object.freeze({ label: "Release lapsed bed holds", cron: "*/5 * * * *", keyKind: "TICK", staleAfterMinutes: 30 }),
  [JOB_NAMES.PURGE_REFRESH_TOKENS]: Object.freeze({ label: "Clear old sign-in tokens", cron: "30 3 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 480 }) }),
  [JOB_NAMES.PURGE_RATE_LIMITS]: Object.freeze({ label: "Clear expired rate-limit counters", cron: "35 3 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 480 }) }),
  [JOB_NAMES.PURGE_IDEMPOTENCY_KEYS]: Object.freeze({ label: "Clear old repeat-protection keys", cron: "40 3 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 480 }) }),
  [JOB_NAMES.AUDIT_PARTITIONS]: Object.freeze({ label: "Prepare audit log storage", cron: "0 2 1 * *", keyKind: "MONTH", deadline: Object.freeze({ dayOffset: 0, minutes: 480 }) }),
  [JOB_NAMES.NOT_BILLED_CHECK]: Object.freeze({ label: "Check for work done and not billed", cron: "0 2 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 480 }), link: "not_billed" }),
  [JOB_NAMES.INTERIM_BILLS]: Object.freeze({ label: "Interim bills on the set day", cron: "0 6 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 600 }) }),
  [JOB_NAMES.HR_RENEWAL_ALERTS]: Object.freeze({ label: "Raise renewal alerts", cron: "15 0 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 180 }) }),
  [JOB_NAMES.HR_STAFF_EXIT]: Object.freeze({ label: "End access of staff who have left", cron: "1 0 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 120 }) }),
  [JOB_NAMES.FACILITIES_ESCALATIONS]: Object.freeze({ label: "Escalate late maintenance requests", cron: "*/15 * * * *", keyKind: "TICK", staleAfterMinutes: 60 }),
  [JOB_NAMES.FACILITIES_CLEANING_ROUNDS]: Object.freeze({ label: "Make today's cleaning rounds", cron: "5 0 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 120 }) }),
  [JOB_NAMES.FACILITIES_COMPLIANCE_ALERTS]: Object.freeze({ label: "Raise licence and statutory duty alerts", cron: "20 0 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 180 }) }),
  [JOB_NAMES.ALERT_ESCALATIONS]: Object.freeze({ label: "Escalate alerts nobody acknowledged", cron: "*/5 * * * *", keyKind: "TICK", staleAfterMinutes: 30 }),
  [JOB_NAMES.QUALITY_COMPLAINT_INTAKE]: Object.freeze({ label: "Alert heads of department to new complaints", cron: "*/5 * * * *", keyKind: "TICK", staleAfterMinutes: 30 }),
  // Slice 36. Snapshot: key = yesterday, due 08:00 on the day after its key (the day it runs). Digest: key = today, due 09:15 the same day.
  [JOB_NAMES.MIS_DAILY_SNAPSHOT]: Object.freeze({ label: "Freeze yesterday's daily numbers", cron: "30 0 * * *", keyKind: "DATE", keyIsDayBefore: true, deadline: Object.freeze({ dayOffset: 1, minutes: 480 }), catchUp: true }),
  [JOB_NAMES.MIS_DIGEST]: Object.freeze({ label: "Build the daily digest", cron: "0 9 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 555 }), catchUp: true }),
  // Slice 37. Pack: key = the month the run happens in (the pack is of the month before), due 12:00 on the 1st; the sweeper's MONTH catch-up runs it late. Release: key = today.
  [JOB_NAMES.MIS_MONTHLY_PACK]: Object.freeze({ label: "Build last month's MIS", cron: "0 6 1 * *", keyKind: "MONTH", deadline: Object.freeze({ dayOffset: 0, minutes: 720 }) }),
  [JOB_NAMES.MIS_MONTHLY_RELEASE]: Object.freeze({ label: "Announce released monthly MIS", cron: "15 6 * * *", keyKind: "DATE", deadline: Object.freeze({ dayOffset: 0, minutes: 720 }) }),
  [JOB_NAMES.SWEEPER]: Object.freeze({ label: "Catch up missed runs", cron: "20 * * * *", keyKind: "TICK", staleAfterMinutes: 150 }),
});
export const jobLabel = (name) => JOB_CATALOGUE[name]?.label ?? name;

const pad2 = (n) => String(n).padStart(2, "0");
const at = (h, m) => `${pad2(h)}:${pad2(m)}`;
const isInt = (s, lo, hi) => /^[0-9]{1,2}$/.test(s) && Number(s) >= lo && Number(s) <= hi;
/**
 * A cron expression of the five forms the jobs use, in plain words (hospital time):
 *   "m h * * *" -> "Every day at 00:05"     "*\/n * * * *" -> "Every 5 minutes"
 *   "m * * * *" -> "Every hour at 20 minutes past"     "m h d * *" -> "On day 1 of every month at 02:00"
 * Anything else is shown as "Custom schedule (<cron>)" (the cron text is a setting, never patient data).
 */
export function describeCron(cron) {
  const f = typeof cron === "string" ? cron.trim().split(/\s+/) : [];
  if (f.length !== 5) return `Custom schedule (${String(cron).slice(0, 40)})`;
  const [m, h, dom, mon, dow] = f;
  const step = /^\*\/([0-9]{1,2})$/.exec(m);
  if (step && h === "*" && dom === "*" && mon === "*" && dow === "*" && Number(step[1]) >= 1 && Number(step[1]) <= 59) {
    return Number(step[1]) === 1 ? "Every minute" : `Every ${step[1]} minutes`;
  }
  if (isInt(m, 0, 59) && h === "*" && dom === "*" && mon === "*" && dow === "*") return Number(m) === 0 ? "Every hour on the hour" : `Every hour at ${Number(m)} minutes past`;
  if (isInt(m, 0, 59) && isInt(h, 0, 23) && dom === "*" && mon === "*" && dow === "*") return `Every day at ${at(Number(h), Number(m))}`;
  if (isInt(m, 0, 59) && isInt(h, 0, 23) && isInt(dom, 1, 28) && mon === "*" && dow === "*") return `On day ${Number(dom)} of every month at ${at(Number(h), Number(m))}`;
  return `Custom schedule (${cron.slice(0, 40)})`;
}
/** The schedule words for a catalogue job (its default cron unless one is given). */
export const jobScheduleText = (name, cron = JOB_CATALOGUE[name]?.cron) => (cron ? describeCron(cron) : "Not scheduled");

/** The instant a DATE or MONTH run key is due by (Date), or null for a TICK job. MONTH keys are "YYYY-MM" (due from the 1st). */
export function jobDeadline(name, runKey) {
  const def = JOB_CATALOGUE[name];
  if (!def || !def.deadline) return null;
  const date = def.keyKind === "MONTH" ? `${runKey}-01` : runKey;
  if (!isDateOnly(date)) throw new TypeError("expected a run key date");
  return new Date(startOfHospitalDay(addDays(date, def.deadline.dayOffset)).getTime() + def.deadline.minutes * 60_000);
}

/**
 * The overdue rule. `succeededKeys` is the set (array) of run keys with a SUCCEEDED run, `lastSuccessAt` the latest
 * success instant or null, `firstDate` the job's first date (the census_first_date setting for the census; null for a job
 * with no start date: it then looks back CENSUS_CATCH_UP_DAYS only), `workerUpSince` when the worker last started (TICK jobs
 * are never overdue before they have had the chance to run). Returns { overdue: boolean, keys: [run keys overdue, oldest first] }.
 * DATE jobs: every date from max(firstDate, today - 31) up to its last due key (the census: yesterday; others: today) whose deadline
 * has passed and has no success. MONTH jobs: the current and previous month. TICK jobs: overdue when the last success is older than staleAfterMinutes.
 */
export function overdueRuns(name, { now, succeededKeys = [], lastSuccessAt = null, firstDate = null, workerUpSince = null }) {
  const def = JOB_CATALOGUE[name];
  if (!def) throw new TypeError("unknown job");
  const t = ms(now);
  const done = new Set(succeededKeys);
  if (def.keyKind === "TICK") {
    const ref = lastSuccessAt ?? workerUpSince;
    return { overdue: ref !== null && t - ms(ref) > def.staleAfterMinutes * 60_000, keys: [] };
  }
  const today = hospitalDate(new Date(t));
  let candidates = [];
  if (def.keyKind === "MONTH") {
    const thisMonth = today.slice(0, 7);
    const prev = addDays(`${thisMonth}-01`, -1).slice(0, 7);
    candidates = [prev, thisMonth];
  } else {
    const last = def.keyIsDayBefore ? addDays(today, -1) : today;
    if (def.catchUp && firstDate === null) return { overdue: false, keys: [] }; // the census is not switched on
    // Only a job that catches up looks 31 days back; the others look at yesterday and today (no alarm on a fresh install).
    const floor = addDays(today, def.catchUp ? -CENSUS_CATCH_UP_DAYS : -1);
    const from = firstDate !== null && isDateOnly(firstDate) && daysBetween(floor, firstDate) > 0 ? firstDate : floor;
    for (let d = from; daysBetween(d, last) >= 0; d = addDays(d, 1)) candidates.push(d);
  }
  const keys = candidates.filter((k) => !done.has(k) && jobDeadline(name, k).getTime() < t);
  return { overdue: keys.length > 0, keys };
}
