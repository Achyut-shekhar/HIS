// Not billed (slice 28, E5): reads of the billing_not_billed view (migration 20261224113000). Raw SQL, read-only; nothing here names a patient: a row carries the source, the date, the
// service or item and the ids of the visit, admission or exception it links to.
import { Prisma } from "@prisma/client";
import { NOT_BILLED_TABS } from "@his/shared/billing-control-rules";

/** The date range filter of a tab: the first two lists are by the day the work was done; the exceptions waiting are all of those open too long (their age, not a day, is what matters). */
const rangeOf = (tab, range) => (tab === "EXCEPTION_WAITING" ? Prisma.empty : Prisma.sql`AND v.done_on BETWEEN ${range.from}::date AND ${range.to}::date`);

/** { DONE_NO_CHARGE, DONE_AFTER_REVERSAL, EXCEPTION_WAITING } counts for the range (the exceptions are all of those waiting). */
export async function countsOf(db, range) {
  const rows = await db.$queryRaw`
    SELECT v.tab, count(*)::int AS n FROM billing_not_billed v
     WHERE v.tab = 'EXCEPTION_WAITING' OR v.done_on BETWEEN ${range.from}::date AND ${range.to}::date
     GROUP BY v.tab`;
  const out = Object.fromEntries(NOT_BILLED_TABS.map((t) => [t, 0]));
  for (const r of rows) out[r.tab] = r.n;
  return out;
}

/** One list, oldest first (the exceptions: oldest first by their own date), at most `limit` rows. */
export async function rowsOf(db, tab, range, limit) {
  const rows = await db.$queryRaw`
    SELECT v.tab, v.source_type::text AS "sourceType", v.event_id::text AS id, v.done_on::text AS "doneOn", v.description, v.encounter_id::text AS "encounterId",
           v.admission_id::text AS "admissionId", v.exception_id::text AS "exceptionId", dep.code AS "depCode", dep.name AS "depName",
           CASE WHEN v.created_at IS NULL THEN NULL ELSE floor(extract(epoch FROM (now() - v.created_at)) / 86400)::int END AS "ageDays"
      FROM billing_not_billed v LEFT JOIN department dep ON dep.id = v.department_id
     WHERE v.tab = ${tab} ${rangeOf(tab, range)}
     ORDER BY v.done_on, v.event_id
     LIMIT ${limit}`;
  return rows;
}

/** The nightly check's last run: { runKey, status, at, counts } or null. FAILED and SKIPPED runs count: a person should see that the check did not run. */
export async function lastCheck(db, job) {
  const [r] = await db.$queryRaw`
    SELECT run_key AS "runKey", status::text AS status, coalesce(finished_at, started_at) AS "at", counts
      FROM job_run WHERE job = ${job} AND status IN ('SUCCEEDED', 'NEEDS_REVIEW', 'FAILED') ORDER BY run_key DESC, started_at DESC LIMIT 1`;
  return r ?? null;
}
