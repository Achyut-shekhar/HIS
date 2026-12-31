// The midnight census engine (slice 17, spec W4, W5): takes the census of one hospital date, as of 00:00 Asia/Kolkata at its end, from the
// timestamped rows, so a run three hours late, a catch-up and a rerun see the same stays and the same bed states. Used by the midnight
// job (system user), the sweeper's catch-up (same job) and the billing head's Run again (the person's own transactions).
//
//   takeCensus({ prisma, date, triggeredBy, reason, runTx, checkpoint, staleSec, log })
//     -> { skipped: true, why } | { run: { id, version }, counts: { units, lines, carried, charges, exceptions, reversed }, base }
//
// A run is one census_run row (version 1 for the scheduler, n+1 for a person's rerun) written in per-ward chunks, each its own short
// transaction: the lines of the stays open at the instant in that ward (one bed-day each), the charge each line posts through billing
// (priced by billing's priceFee on the visit's list for the date; a missing tariff is a charge exception, never a failure), and the ward's
// counts frozen from bed_state_event. Everything is idempotent: a line exists once per run and admission (ON CONFLICT DO NOTHING) and only
// the writer of a line posts its charge, so a repeated, resumed or concurrent run posts once. A failed run is taken up again by the next.
//
// A superseding run (version n+1) posts only corrections against the previous version: an unchanged line is carried (no charge), a line
// that is gone reverses its charge, a new line posts one, a line whose class or price list changed reverses the old charge and posts the
// new one. The database checks every step (census_*_guard, charge_guard: HIS25 and HIS12).
import { censusInstantIso, supersedeDiff, supersedeSummary } from "@his/shared/census-rules";
import { PROBLEM } from "@his/shared/problems";
import { postFee, priceFee, reverseCharge } from "#modules/billing/index.js";
import { HttpProblem } from "#platform/http/problem.js";
import { errorCodeOf, JobLeaseLost } from "#platform/jobs/index.js";

export const IPD_BED_DAY = "IPD_BED_DAY";
/** A RUNNING census whose heartbeat is older than this (seconds) is taken up again by a person's Run again; the lease holders resume at once. */
export const CENSUS_STALE_SEC = 120;

const running = () => new HttpProblem(409, PROBLEM.CENSUS_RUNNING, "The census of this day is being taken now: wait for it to finish");

/** The runs of a date, newest version first. */
async function runsOf(tx, date) {
  return tx.$queryRaw`
    SELECT id::text AS id, version, status::text AS status, triggered_by::text AS "triggeredBy", superseded_by AS "supersededBy",
           (heartbeat_at < now() - make_interval(secs => ${CENSUS_STALE_SEC})) AS stale
      FROM census_run WHERE census_date = ${date}::date ORDER BY version DESC`;
}

/**
 * Finds what to work on, or starts it (in one transaction, under the date's lock):
 *   { skipped, why }  nothing to do
 *   { run, base, resumed }  base: the previous finished version a superseding run corrects (null for version 1)
 */
export async function openRun(tx, { date, triggeredBy, reason }) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`census:${date}`}, 0))`;
  const runs = await runsOf(tx, date);
  const latest = runs[0] ?? null;
  const person = triggeredBy === "PERSON";
  const baseOf = (version) => runs.find((r) => r.version === version - 1) ?? null;

  if (latest && latest.status === "RUNNING") {
    if (person ? !latest.stale : latest.triggeredBy === "PERSON") {
      if (person) throw running();
      return { skipped: true, why: "RERUN_IN_PROGRESS" };
    }
    await tx.$executeRaw`UPDATE census_run SET status = 'RUNNING' WHERE id = ${latest.id}::uuid`; // the heartbeat
    return { run: { id: latest.id, version: latest.version }, base: baseOf(latest.version), resumed: true };
  }
  if (latest && latest.status === "FAILED") {
    await tx.$executeRaw`UPDATE census_run SET status = 'RUNNING', error_code = NULL, finished_at = NULL WHERE id = ${latest.id}::uuid`;
    return { run: { id: latest.id, version: latest.version }, base: baseOf(latest.version), resumed: true };
  }
  if (!person) {
    if (latest) return { skipped: true, why: "ALREADY_DONE" };
    const [row] = await tx.$queryRaw`
      INSERT INTO census_run (census_date, version, as_of, triggered_by)
      VALUES (${date}::date, 1, ${censusInstantIso(date)}::timestamptz, ${triggeredBy}::census_trigger) RETURNING id::text AS id`;
    return { run: { id: row.id, version: 1 }, base: null, resumed: false };
  }
  // A person's Run again needs a finished census that is still the current version.
  if (!latest || latest.status !== "SUCCEEDED" || latest.supersededBy !== null) {
    throw new HttpProblem(409, PROBLEM.CENSUS_DATE_NOT_ALLOWED, "There is no finished census of this day to run again", { reason: "INVALID" });
  }
  const version = latest.version + 1;
  const [row] = await tx.$queryRaw`
    INSERT INTO census_run (census_date, version, as_of, triggered_by, reason)
    VALUES (${date}::date, ${version}, ${censusInstantIso(date)}::timestamptz, 'PERSON', ${reason}) RETURNING id::text AS id`;
  return { run: { id: row.id, version }, base: latest, resumed: false };
}

/** The wards to take: those with a stay open at the instant, and those with an active bed that already existed then. */
async function unitsToTake(tx, asOf) {
  const rows = await tx.$queryRaw`
    SELECT u.id::text AS id FROM unit u
     WHERE u.id IN (SELECT b.unit_id FROM bed_stay s JOIN bed b ON b.id = s.bed_id
                     WHERE s.started_at <= ${asOf}::timestamptz AND s.voided_at IS NULL AND (s.ended_at IS NULL OR s.ended_at > ${asOf}::timestamptz))
        OR u.id IN (SELECT b.unit_id FROM bed b WHERE COALESCE((SELECT ev.from_active FROM bed_active_event ev WHERE ev.bed_id = b.id AND ev.at > ${asOf}::timestamptz ORDER BY ev.at, ev.created_at, ev.id LIMIT 1), b.active) AND b.created_at <= ${asOf}::timestamptz)
     ORDER BY u.id`;
  return rows.map((r) => r.id);
}

/**
 * The ward's beds by state as of the instant: the latest bed_state_event at or before it; where there is none, the state the bed's first
 * later event came from; where the bed never changed, its state. Beds that were inactive at the instant (a later switch-off or switch-on is read from bed_active_event), and beds made after it, are not counted.
 */
async function unitCounts(tx, unitId, asOf) {
  const [row] = await tx.$queryRaw`
    WITH st AS (
      SELECT COALESCE(
               (SELECT e.to_state FROM bed_state_event e WHERE e.bed_id = b.id AND e.at <= ${asOf}::timestamptz ORDER BY e.at DESC, e.created_at DESC, e.id DESC LIMIT 1),
               (SELECT e.from_state FROM bed_state_event e WHERE e.bed_id = b.id AND e.at > ${asOf}::timestamptz ORDER BY e.at, e.created_at, e.id LIMIT 1),
               b.state) AS state
        FROM bed b WHERE b.unit_id = ${unitId}::uuid AND COALESCE((SELECT ev.from_active FROM bed_active_event ev WHERE ev.bed_id = b.id AND ev.at > ${asOf}::timestamptz ORDER BY ev.at, ev.created_at, ev.id LIMIT 1), b.active) AND b.created_at <= ${asOf}::timestamptz)
    SELECT count(*) FILTER (WHERE state = 'OCCUPIED')::int AS occupied, count(*) FILTER (WHERE state = 'VACANT_CLEAN')::int AS "vacantClean",
           count(*) FILTER (WHERE state = 'RESERVED')::int AS reserved, count(*) FILTER (WHERE state = 'VACANT_DIRTY')::int AS "toClean",
           count(*) FILTER (WHERE state = 'CLEANING')::int AS cleaning, count(*) FILTER (WHERE state = 'BLOCKED')::int AS blocked,
           count(*)::int AS beds
      FROM st`;
  return row;
}

/**
 * Admissions whose live final bill is billed through `date` or later (slice 24, D10): the census posts no bed-day for them and writes no line,
 * and a Run again leaves their earlier line and charge as they are (takeRemovals skips them). Returns a Set of admission ids.
 */
async function billedThroughOf(tx, admissionIds, date) {
  if (admissionIds.length === 0) return new Set();
  const rows = await tx.$queryRaw`
    SELECT b.admission_id::text AS id FROM ip_bill b
     WHERE b.admission_id = ANY(${admissionIds}::uuid[]) AND b.kind = 'FINAL' AND b.status = 'LIVE' AND b.billed_through >= ${date}::date`;
  return new Set(rows.map((r) => r.id));
}

/** The stays open at the instant in a ward, one per admission, with what a line copies. */
async function candidatesOf(tx, unitId, asOf) {
  return tx.$queryRaw`
    SELECT s.id::text AS "stayId", s.admission_id::text AS "admissionId", s.bed_id::text AS "bedId", s.bed_class_id::text AS "bedClassId",
           b.unit_id::text AS "unitId", c.code::text AS "classCode", bed_class_service_at(c.id, ${asOf}::timestamptz)::text AS "serviceId", a.patient_id::text AS "patientId",
           a.encounter_id::text AS "encounterId", e.price_list_id::text AS "priceListId", e.doctor_staff_id::text AS "doctorStaffId"
      FROM bed_stay s
      JOIN bed b ON b.id = s.bed_id
      JOIN bed_class c ON c.id = s.bed_class_id
      JOIN admission a ON a.id = s.admission_id
      JOIN encounter e ON e.id = a.encounter_id
     WHERE b.unit_id = ${unitId}::uuid AND s.started_at <= ${asOf}::timestamptz AND s.voided_at IS NULL
       AND (s.ended_at IS NULL OR s.ended_at > ${asOf}::timestamptz) AND a.status <> 'CANCELLED'
       -- slice 25 (SE9): no bed-day for an instant after a recorded time of death (the bed stays occupied until the body leaves, but it is not charged)
       AND NOT EXISTS (SELECT 1 FROM ip_end_record r WHERE r.admission_id = a.id AND r.kind = 'DEATH' AND r.status IN ('RECORDED', 'ENDED') AND r.event_at <= ${asOf}::timestamptz)
     ORDER BY a.admission_no`;
}

/** The lines of a run: Map admissionId -> { id, carriedFromId, bedClassId, priceListId }. */
async function linesOf(tx, runId) {
  const rows = await tx.$queryRaw`
    SELECT admission_id::text AS "admissionId", id::text AS id, carried_from_id::text AS "carriedFromId", bed_class_id::text AS "bedClassId", price_list_id::text AS "priceListId",
           service_id::text AS "serviceId"
      FROM census_line WHERE run_id = ${runId}::uuid`;
  return new Map(rows.map((r) => [r.admissionId, r]));
}

/** Reverses the bed-day charge of an original line, once: false when it has no charge (an exception) or was reversed already. */
async function reverseOnce(tx, lineId) {
  const [row] = await tx.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM charge c WHERE c.source_type = 'IPD_BED_DAY' AND c.source_id = ${lineId}::uuid AND c.entry_type = 'CHARGE') AS charged,
           EXISTS (SELECT 1 FROM charge c WHERE c.source_type = 'IPD_BED_DAY' AND c.source_id = ${lineId}::uuid AND c.entry_type = 'REVERSAL') AS reversed`;
  if (!row.charged || row.reversed) return false;
  return reverseCharge(tx, { sourceType: IPD_BED_DAY, sourceId: lineId });
}

/**
 * The device counts of a unit (slice 23, I4): for each device kind, the patients on the unit's census lines of THIS run (carried lines
 * included, so a resumed chunk and a rerun count the same people) with at least one active, not-entered-in-error episode of the kind at the
 * instant: inserted_at <= as_of < coalesce(removed_at, infinity). A patient with two central lines counts once. A row is written for every
 * kind, zero included, so a day counted without devices differs from a day counted before devices were recorded. The guard (HIS31)
 * recomputes the number, so only this answer can be stored.
 */
async function takeDeviceCounts(tx, { run, unitId, asOf, date }) {
  await tx.$executeRaw`
    INSERT INTO census_device_count (run_id, unit_id, kind, patients)
    SELECT ${run.id}::uuid, ${unitId}::uuid, k.kind,
           (SELECT count(DISTINCT p.admission_id)::int
              FROM (SELECT l.admission_id FROM census_line l WHERE l.run_id = ${run.id}::uuid AND l.unit_id = ${unitId}::uuid
                    UNION
                    SELECT s.admission_id FROM bed_stay s JOIN bed b ON b.id = s.bed_id JOIN admission a ON a.id = s.admission_id
                     WHERE b.unit_id = ${unitId}::uuid AND s.started_at <= ${asOf}::timestamptz AND s.voided_at IS NULL
                       AND (s.ended_at IS NULL OR s.ended_at > ${asOf}::timestamptz) AND a.status::text <> 'CANCELLED'
                       AND ip_final_bill_skips_day(s.admission_id, ${date}::date)) p
              JOIN ip_device_episode e ON e.admission_id = p.admission_id
             WHERE e.kind = k.kind AND e.status <> 'ENTERED_IN_ERROR'
               AND e.inserted_at <= ${asOf}::timestamptz AND (e.removed_at IS NULL OR e.removed_at > ${asOf}::timestamptz))
      FROM (VALUES ('VENTILATOR'), ('CENTRAL_LINE'), ('URINARY_CATHETER')) AS k(kind)
    ON CONFLICT (run_id, unit_id, kind) DO NOTHING`;
}

/** One ward's lines, charges and counts in the caller's transaction. */
async function takeUnit(tx, { run, date, asOf, unitId, base, baseLines }) {
  const tally = { lines: 0, carried: 0, charges: 0, exceptions: 0, reversed: 0, skipped_final_bill: 0 };
  await tx.$executeRaw`SELECT set_config('lock_timeout', '5s', true)`;
  await tx.$executeRaw`UPDATE census_run SET status = 'RUNNING' WHERE id = ${run.id}::uuid`; // the heartbeat
  const have = await linesOf(tx, run.id);
  const candidates = await candidatesOf(tx, unitId, asOf);
  const billed = await billedThroughOf(tx, candidates.map((c) => c.admissionId), date);
  for (const c of candidates) {
    if (have.has(c.admissionId)) continue;
    if (billed.has(c.admissionId)) {
      tally.skipped_final_bill += 1; // billed through this date: no line, no bed-day, an earlier one stays (D10)
      continue;
    }
    const old = base ? baseLines.get(c.admissionId) : undefined;
    const unchanged = old !== undefined && old.bedClassId === c.bedClassId && old.priceListId === c.priceListId && old.serviceId === c.serviceId;
    const carriedFrom = unchanged ? (old.carriedFromId ?? old.id) : null;
    if (old !== undefined && !unchanged && (await reverseOnce(tx, old.carriedFromId ?? old.id))) tally.reversed += 1;
    const [line] = await tx.$queryRaw`
      INSERT INTO census_line (run_id, admission_id, bed_stay_id, bed_id, unit_id, bed_class_id, service_id, price_list_id, carried_from_id)
      VALUES (${run.id}::uuid, ${c.admissionId}::uuid, ${c.stayId}::uuid, ${c.bedId}::uuid, ${c.unitId}::uuid, ${c.bedClassId}::uuid, ${c.serviceId}::uuid,
              ${c.priceListId}::uuid, ${carriedFrom}::uuid)
      ON CONFLICT (run_id, admission_id) DO NOTHING RETURNING id::text AS id`;
    if (!line) continue; // another writer made it (and posts its charge)
    tally.lines += 1;
    if (unchanged) {
      tally.carried += 1;
      continue;
    }
    const fee = await priceFee(tx, { priceListId: c.priceListId, on: date, serviceId: c.serviceId, doctorStaffId: c.doctorStaffId });
    const posted = await postFee(tx, { fee, encounterId: c.encounterId, patientId: c.patientId, sourceType: IPD_BED_DAY, sourceId: line.id });
    if (posted.chargeId) tally.charges += 1;
    else tally.exceptions += 1;
  }
  const n = await unitCounts(tx, unitId, asOf);
  if (n.beds > 0 || tally.lines > 0 || have.size > 0 || tally.skipped_final_bill > 0) {
    await tx.$executeRaw`
      INSERT INTO census_unit_count (run_id, unit_id, occupied, vacant_clean, reserved, to_clean, cleaning, blocked)
      VALUES (${run.id}::uuid, ${unitId}::uuid, ${n.occupied}, ${n.vacantClean}, ${n.reserved}, ${n.toClean}, ${n.cleaning}, ${n.blocked})
      ON CONFLICT (run_id, unit_id) DO NOTHING`;
    await takeDeviceCounts(tx, { run, unitId, asOf, date });
  }
  return tally;
}

/** The lines the previous version had for admissions that are no longer counted: their charges are reversed. */
async function takeRemovals(tx, { run, baseLines, date }) {
  const have = await linesOf(tx, run.id);
  const billed = await billedThroughOf(tx, [...baseLines.keys()], date);
  let reversed = 0;
  for (const [admissionId, old] of baseLines) {
    if (have.has(admissionId) || billed.has(admissionId)) continue; // billed through the date: its bed-day stays as it was
    if (await reverseOnce(tx, old.carriedFromId ?? old.id)) reversed += 1;
  }
  return reversed;
}

async function finish(tx, { run, base }) {
  await tx.$executeRaw`UPDATE census_run SET status = 'SUCCEEDED' WHERE id = ${run.id}::uuid AND status = 'RUNNING'`;
  if (base) await tx.$executeRaw`UPDATE census_run SET superseded_by = ${run.version} WHERE id = ${base.id}::uuid AND superseded_by IS NULL`;
}

/** What a superseding run changed against its base, in the shared words (carried, added, removed, changed, charges posted and reversed). */
export async function changesOf(db, { runId, baseRunId }) {
  const rows = async (id) =>
    db.$queryRaw`SELECT l.admission_id::text AS "admissionId", c.code::text AS "bedClass", l.price_list_id::text AS "priceListId"
                   FROM census_line l JOIN bed_class c ON c.id = l.bed_class_id WHERE l.run_id = ${id}::uuid`;
  const [run] = await db.$queryRaw`SELECT census_date::text AS date FROM census_run WHERE id = ${runId}::uuid`;
  const before = await rows(baseRunId);
  const after = await rows(runId);
  // Admissions billed through the date have no line in the new run and keep the old one: they are carried, not removed (D10).
  const billed = await billedThroughOf(db, before.map((r) => r.admissionId), run.date);
  const nowHave = new Set(after.map((r) => r.admissionId));
  const kept = before.filter((r) => billed.has(r.admissionId) && !nowHave.has(r.admissionId));
  const summary = supersedeSummary(supersedeDiff(before, [...after, ...kept]));
  return { ...summary, skippedFinalBill: kept.length };
}

/**
 * Takes the census of `date`. `runTx(fn, opts)` runs fn in a transaction attributed to whoever is acting (the system user for the job,
 * the person for Run again); `checkpoint()` is called between chunks (the job's lease). Throws what failed after marking the run FAILED.
 */
export async function takeCensus({ date, triggeredBy, reason = null, runTx, checkpoint = async () => {}, log, opened: already = null }) {
  const opened = already ?? (await runTx((tx) => openRun(tx, { date, triggeredBy, reason }), { attempts: 1 }));
  if (opened.skipped) return opened;
  const { run, base } = opened;
  const asOf = censusInstantIso(date);
  const total = { units: 0, lines: 0, carried: 0, charges: 0, exceptions: 0, reversed: 0, skipped_final_bill: 0 };
  try {
    const units = await runTx((tx) => unitsToTake(tx, asOf));
    const baseLines = base ? await runTx((tx) => linesOf(tx, base.id)) : new Map();
    for (const unitId of units) {
      await checkpoint();
      const tally = await runTx((tx) => takeUnit(tx, { run, date, asOf, unitId, base, baseLines }));
      total.units += 1;
      for (const k of Object.keys(tally)) total[k] += tally[k];
    }
    if (base) {
      await checkpoint();
      total.reversed += await runTx((tx) => takeRemovals(tx, { run, baseLines, date }));
    }
    await checkpoint();
    await runTx((tx) => finish(tx, { run, base }));
  } catch (err) {
    if (err instanceof JobLeaseLost) throw err; // another worker holds the run now: it is not marked here
    const errorCode = errorCodeOf(err);
    // Marked FAILED in a transaction of its own (the failing one was rolled back); the next run takes it up again. Never wrapped.
    await runTx((tx) => tx.$executeRaw`UPDATE census_run SET status = 'FAILED', error_code = ${errorCode} WHERE id = ${run.id}::uuid AND status = 'RUNNING'`).catch((e) =>
      log?.error?.({ errorCode: errorCodeOf(e) }, "could not mark the census run failed"),
    );
    throw err;
  }
  return { run, base, counts: total };
}
