// The census screens' answers and Run again (slice 17, spec W6, W14; shapes in shared/src/contracts/census.js). The engine that takes a
// census is census.engine.js; the midnight job is census.job.js. Money (paise) goes only to callers who hold billing.charge.read: the
// admission desk and the medical superintendent see the counts and the lines, never an amount.
import { Prisma } from "@prisma/client";
import { censusDateAllowed, JOB_NAMES, jobDeadline } from "@his/shared/census-rules";
import { addDays, hospitalDate } from "@his/shared/dates";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { fromDbPaise } from "#platform/db/money.js";
import { withTx } from "#platform/db/tx.js";
import { idempotent } from "#platform/idempotency/index.js";
import { getCensusFirstDate } from "#platform/settings/index.js";
import { PROBLEM } from "@his/shared/problems";
import { holds, iso, lockTimeout } from "../../internal/common.js";
import { CENSUS_STALE_SEC, changesOf, openRun, takeCensus } from "./census.engine.js";

export const RERUN_SCOPE = "inpatient.census_rerun";
const LIST_DAYS = 31;
/** A person's Run again works in per-ward transactions; each gets the job's longer allowance, not a request's 5 seconds. */
const CHUNK_TIMEOUT_MS = 60_000;

/** Whether the caller may see amounts on the census. */
export const canSeeCensusMoney = (caller) => holds(caller, "billing.charge.read");

// A line's charge, from the original line's charge (a carried line has none of its own) and its exception: CHARGED with the charge, or
// EXCEPTION (no tariff yet). The charge shown is the one the line posted, reversed or not (an older version shows what it posted).
const LINE_CHARGE_JOINS = Prisma.sql`LEFT JOIN charge ch ON ch.source_type = 'IPD_BED_DAY' AND ch.entry_type = 'CHARGE' AND ch.source_id = COALESCE(l.carried_from_id, l.id)`;

/** Per run: bed-days, lines waiting for a price, and the charged total (paise as text). */
async function runTotals(db, runIds) {
  if (runIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT l.run_id::text AS "runId", count(*)::int AS "bedDays", count(*) FILTER (WHERE ch.id IS NULL)::int AS exceptions,
           coalesce(sum(ch.amount_paise), 0)::text AS total
      FROM census_line l ${LINE_CHARGE_JOINS}
     WHERE l.run_id = ANY(${runIds}::uuid[]) GROUP BY l.run_id`;
  return new Map(rows.map((r) => [r.runId, r]));
}

const overdueNow = (date, status, now) => status !== "SUCCEEDED" && now.getTime() > jobDeadline(JOB_NAMES.CENSUS, date).getTime();

/** GET /census?from&to -> { firstDate, today, entries } (newest date first). */
export async function listCensus({ prisma, caller, query, now }) {
  const today = hospitalDate(now);
  const money = canSeeCensusMoney(caller);
  const firstDate = await getCensusFirstDate(prisma);
  const to = query.to ?? addDays(today, -1);
  const from = query.from ?? addDays(to, -(LIST_DAYS - 1));
  const runs = await prisma.$queryRaw`
    SELECT r.id::text AS id, r.census_date::text AS date, r.status::text AS status, r.version, r.as_of AS "asOf", r.finished_at AS "finishedAt",
           (SELECT count(*)::int FROM census_run x WHERE x.census_date = r.census_date AND x.version < r.version) AS "supersededCount",
           (SELECT coalesce(sum(u.occupied), 0)::int FROM census_unit_count u WHERE u.run_id = r.id) AS occupied
      FROM census_run r
     WHERE r.census_date BETWEEN ${from}::date AND ${to}::date
       AND r.version = (SELECT max(x.version) FROM census_run x WHERE x.census_date = r.census_date)
     ORDER BY r.census_date DESC`;
  const totals = await runTotals(prisma, runs.map((r) => r.id));
  const entries = runs.map((r) => {
    const t = totals.get(r.id) ?? { bedDays: 0, exceptions: 0, total: "0" };
    return {
      date: r.date,
      status: r.status,
      version: r.version,
      supersededCount: r.supersededCount,
      occupied: r.occupied,
      bedDays: t.bedDays,
      exceptions: t.exceptions,
      asOf: iso(r.asOf),
      ...(money ? { totalPaise: fromDbPaise(t.total) } : {}),
      finishedAt: iso(r.finishedAt),
      overdue: overdueNow(r.date, r.status, now),
    };
  });
  // A day in the window with no run at all, past its deadline: the missed run, shown as a row of its own.
  if (firstDate !== null) {
    const have = new Set(entries.map((e) => e.date));
    for (let d = to; d >= from && d >= firstDate; d = addDays(d, -1)) {
      if (have.has(d) || !overdueNow(d, null, now)) continue;
      entries.push({ date: d, status: null, version: 0, supersededCount: 0, occupied: 0, bedDays: 0, exceptions: 0, asOf: null, ...(money ? { totalPaise: 0 } : {}), finishedAt: null, overdue: true });
    }
    entries.sort((a, b) => (a.date < b.date ? 1 : -1));
  }
  return { firstDate, today, entries };
}

/** GET /census/:date?version -> { census: CensusDetail } (latest version, or the one asked for); 404 when there is none. */
export async function censusDetail({ prisma, caller, date, version, now }) {
  const today = hospitalDate(now);
  const money = canSeeCensusMoney(caller);
  const firstDate = await getCensusFirstDate(prisma);
  const runs = await prisma.$queryRaw`
    SELECT r.id::text AS id, r.version, r.status::text AS status, r.as_of AS "asOf", r.started_at AS "startedAt", r.finished_at AS "finishedAt",
           r.triggered_by::text AS "triggeredBy", r.reason, r.superseded_by AS "supersededBy",
           (r.heartbeat_at < now() - make_interval(secs => ${CENSUS_STALE_SEC})) AS stale
      FROM census_run r WHERE r.census_date = ${date}::date ORDER BY r.version DESC`;
  const run = version === undefined ? runs[0] : runs.find((r) => r.version === version);
  if (!run) throw problems.notFound();
  const latest = runs[0];

  const totals = await runTotals(prisma, runs.map((r) => r.id));
  const totalOf = (r) => totals.get(r.id) ?? { bedDays: 0, exceptions: 0, total: "0" };
  const units = await prisma.$queryRaw`
    SELECT u.id::text AS "unitId", u.name, c.occupied, c.vacant_clean AS "vacantClean", c.reserved, c.to_clean AS "toClean", c.cleaning, c.blocked
      FROM census_unit_count c JOIN unit u ON u.id = c.unit_id WHERE c.run_id = ${run.id}::uuid ORDER BY u.name, u.id`;
  const lineRows = await prisma.$queryRaw`
    SELECT l.id::text AS id, l.admission_id::text AS "admissionId", a.admission_no AS "admissionNo",
            p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", u.id::text AS "unitId", u.name AS "unitName",
            b.id::text AS "bedId", b.code AS "bedCode", c.code::text AS "bedClass", c.name AS "className",
            l.carried_from_id::text AS "carriedFrom", ch.id::text AS "chargeId", ch.amount_paise::text AS amount
       FROM census_line l
       JOIN admission a ON a.id = l.admission_id
       JOIN patient p ON p.id = a.patient_id
       JOIN unit u ON u.id = l.unit_id
       JOIN bed b ON b.id = l.bed_id
       JOIN bed_class c ON c.id = l.bed_class_id
       ${LINE_CHARGE_JOINS}
     WHERE l.run_id = ${run.id}::uuid ORDER BY u.name, b.code, l.id`;
  const lines = lineRows.map((r) => ({
    id: r.id,
    admissionId: r.admissionId,
    admissionNo: r.admissionNo,
    patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
    unit: { id: r.unitId, name: r.unitName },
    bed: { id: r.bedId, code: r.bedCode },
    bedClass: r.bedClass,
    className: r.className,
    carriedFrom: r.carriedFrom,
    charge: r.chargeId === null ? { state: "EXCEPTION" } : { state: "CHARGED", ...(money ? { chargeId: r.chargeId, amountPaise: fromDbPaise(r.amount) } : {}) },
  }));
  const t = totalOf(run);
  const allowed = censusDateAllowed(date, today, firstDate).ok;
  return {
    census: {
      date,
      version: run.version,
      versions: runs
        .map((r) => ({
          version: r.version,
          status: r.status,
          startedAt: iso(r.startedAt),
          finishedAt: iso(r.finishedAt),
          triggeredBy: r.triggeredBy,
          reason: r.reason,
          supersededBy: r.supersededBy,
          bedDays: totalOf(r).bedDays,
          ...(money ? { totalPaise: fromDbPaise(totalOf(r).total) } : {}),
        }))
        .reverse(),
      status: run.status,
      asOf: iso(run.asOf),
      startedAt: iso(run.startedAt),
      finishedAt: iso(run.finishedAt),
      triggeredBy: run.triggeredBy,
      reason: run.reason,
      supersededBy: run.supersededBy,
      units,
      lines,
      totals: { occupied: units.reduce((n, u) => n + u.occupied, 0), bedDays: t.bedDays, exceptions: t.exceptions, ...(money ? { chargedPaise: fromDbPaise(t.total) } : {}) },
      youCan: { rerun: holds(caller, "inpatient.census.rerun") },
      // whenever openRun would accept it: a finished current version, or a run that failed or was left by a dead process (taken up again)
      canRerun: allowed && ((latest.status === "SUCCEEDED" && latest.supersededBy === null) || latest.status === "FAILED" || (latest.status === "RUNNING" && latest.stale)),
    },
  };
}

/** The census of a run's version, by the run's id (after a rerun, or a replay of one). */
async function detailOfRun({ prisma, caller, runId, now }) {
  const [r] = await prisma.$queryRaw`SELECT census_date::text AS date, version FROM census_run WHERE id = ${runId}::uuid`;
  if (!r) throw new Error("census run not found");
  return (await censusDetail({ prisma, caller, date: r.date, version: r.version, now })).census;
}

/** What the run changed against the version before it (zeros for a version 1). */
async function changesOfRun(prisma, runId) {
  const [r] = await prisma.$queryRaw`
    SELECT r.version, (SELECT b.id::text FROM census_run b WHERE b.census_date = r.census_date AND b.version = r.version - 1) AS "baseRunId"
      FROM census_run r WHERE r.id = ${runId}::uuid`;
  if (!r?.baseRunId) return { carried: 0, added: 0, removed: 0, changed: 0, chargesPosted: 0, chargesReversed: 0 };
  return changesOf(prisma, { runId, baseRunId: r.baseRunId });
}

/**
 * POST /census/:date/rerun -> { replayed, census, changes }. The billing head's Run again of the latest version of a day that has ended:
 * 409 census_date_not_allowed (today, a future day, before the first day, not switched on), 409 census_running. The key is claimed with the
 * run's first transaction (which opens version n+1 under the day's lock), so a repeat of the same key answers with that same version.
 * The work then goes ward by ward, each in its own transaction, attributed to the person.
 */
export async function rerunCensus({ prisma, ctx, idem, date, reason, caller, now, log }) {
  const today = hospitalDate(now);
  const allowed = censusDateAllowed(date, today, await getCensusFirstDate(prisma));
  if (!allowed.ok) throw new HttpProblem(409, PROBLEM.CENSUS_DATE_NOT_ALLOWED, "The census of this day cannot be run again", { reason: allowed.reason });
  const runTx = (fn) => withTx(prisma, ctx, fn, { timeoutMs: CHUNK_TIMEOUT_MS });
  const out = await withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    return idempotent(tx, idem, async () => {
      const opened = await openRun(tx, { date, triggeredBy: "PERSON", reason });
      return { status: 201, resourceId: opened.run.id, opened };
    });
  });
  if (!out.replayed) await takeCensus({ date, triggeredBy: "PERSON", reason, runTx, log, opened: out.opened });
  return {
    replayed: out.replayed,
    census: await detailOfRun({ prisma, caller, runId: out.resourceId, now }),
    changes: await changesOfRun(prisma, out.resourceId),
  };
}
