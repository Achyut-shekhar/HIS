// Demo midnight censuses for his_dev (slice 17, spec W13, the census cases). Only the demo seed (src/demo-seed.js) calls this.
//
// A stay's start time is stamped by the database, so a stay that began "three days ago" cannot be made through the API. This seed
// therefore reaches the owner connection (env MIGRATION_DATABASE_URL, which the demo seed script has) and, with the guard triggers
// switched off for the length of one statement batch, gives the demo stays and the room tariffs back-dated times. Nothing else in the
// application does this; without that connection (the seed's own test runs everything inside one rolled-back transaction) the
// census cases are skipped and the result says why.
//
// The cases, on census dates F, F+1 and F+2 (F is four days before today; census_first_date is set to F):
//   - the first three dates completed with their bed-day charges, N6 and N7 (a TPA patient priced from the cash list) in the medical ward
//   - N9's transfer to a nearer bed across midnight: one bed-day on F (old bed), one on F+1 (new bed), none double
//   - R6 in the ICU from F: the ICU rate starts on F+1, so F's bed-day has no tariff and waits in billing's exception queue
//   - E (the emergency case) in the ICU: its start time is corrected to after the F+1 midnight, and the billing head runs F+1 again:
//     version 2 reverses E's bed-day (a removed line) and carries the others without posting anything
//   - yesterday has no census and a FAILED job run row: the overdue case the Background jobs screen shows
// Re-runs add nothing: nothing is done when any census run exists.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { censusInstantIso, JOB_NAMES } from "@his/shared/census-rules";
import { addDays, hospitalDate } from "@his/shared/dates";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { recordRun, withJobTx } from "#platform/jobs/index.js";
import { setSetting, SETTING_KEYS } from "#platform/settings/index.js";
import { takeCensus } from "../features/census/census.engine.js";
import { RERUN_SCOPE, rerunCensus } from "../features/census/census.service.js";

const GUARDS = [
  ["bed_stay", "bed_stay_guard"],
  ["admission", "admission_guard"],
  ["bed_state_event", "inpatient_frozen_guard"],
  ["bed", "his_stamp"],
  ["bed", "bed_guard"],
];

/** Seeds the censuses. `admissions` is seedDemoInpatient's list ({ key, admissionNo }). Returns { skipped: true, reason? } or the counts. */
export async function seedDemoCensus(prisma, { now = () => new Date(), env = {}, admissions = [] } = {}) {
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM census_run`;
  if (n > 0) return { skipped: true };
  const url = env.MIGRATION_DATABASE_URL;
  if (!url) return { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const no = Object.fromEntries(admissions.map((a) => [a.key, a.admissionNo]));
  if (!no.N6 || !no.N7 || !no.N9 || !no.R6 || !no.E) return { skipped: true, reason: "NO_ADMISSIONS" };

  const at = now();
  const today = hospitalDate(at);
  const F = addDays(today, -4);
  const dates = [F, addDays(F, 1), addDays(F, 2)];
  const iso = (date, hhmm) => `${date}T${hhmm}:00Z`;
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  // The audit triggers stamp every write from app.user_id: this session is the system user, for every statement below.
  await owner.query("SELECT set_config('app.user_id', $1, false)", [SYSTEM_USER_ID]);
  const sql = async (text, params) => (await owner.query(text, params)).rows;
  const off = async (fn) => {
    for (const [t, g] of GUARDS) await sql(`ALTER TABLE ${t} DISABLE TRIGGER ${g}`);
    try {
      return await fn();
    } finally {
      for (const [t, g] of GUARDS) await sql(`ALTER TABLE ${t} ENABLE TRIGGER ${g}`);
    }
  };
  /** Gives an admission's stays (oldest first) these times and its beds' events a history that matches. */
  const backdate = async (admissionNo, stays) => {
    const rows = await sql(
      "SELECT s.id::text AS id, s.bed_id::text AS bed, a.id::text AS admission FROM bed_stay s JOIN admission a ON a.id = s.admission_id WHERE a.admission_no = $1 AND s.voided_at IS NULL ORDER BY s.started_at, s.id",
      [admissionNo],
    );
    if (rows.length !== stays.length) throw new Error(`seedDemoCensus: ${admissionNo} has ${rows.length} stays, expected ${stays.length}`);
    for (const [i, s] of stays.entries()) {
      await sql("UPDATE bed_stay SET started_at = $2::timestamptz, ended_at = $3::timestamptz WHERE id = $1", [rows[i].id, s.startedAt, s.endedAt]);
      await sql("UPDATE bed SET created_at = LEAST(created_at, $2::timestamptz) WHERE id = $1", [rows[i].bed, new Date(new Date(s.startedAt).getTime() - 2 * 86400e3).toISOString()]);
      const events = await sql("SELECT id::text AS id FROM bed_state_event WHERE bed_id = $1 ORDER BY at, created_at, id", [rows[i].bed]);
      for (const [k, e] of events.entries()) {
        await sql("UPDATE bed_state_event SET at = $2::timestamptz WHERE id = $1", [e.id, k === events.length - 1 && s.endedAt ? s.endedAt : s.startedAt]);
      }
    }
    await sql("UPDATE admission SET started_at = $2::timestamptz - interval '1 hour', allotted_at = $2::timestamptz, ward_arrived_at = $2::timestamptz WHERE id = $1", [rows[0].admission, stays[0].startedAt]);
  };

  try {
    // Room tariffs valid from before F; the ICU rate from F+1, so F's ICU bed-day has no tariff.
    await sql("ALTER TABLE tariff DISABLE TRIGGER tariff_before_write");
    await sql("ALTER TABLE tariff DISABLE TRIGGER his_stamp");
    try {
      await sql(
        `UPDATE tariff SET valid_from = $1::date, created_at = $1::date FROM billable_service s
          WHERE s.id = tariff.service_id AND s.code IN ('BED-GENERAL', 'BED-SEMI', 'BED-PRIVATE', 'BED-HDU') AND tariff.valid_from > $1::date`,
        [addDays(F, -30)],
      );
      await sql(
        `UPDATE tariff SET valid_from = $1::date, created_at = $1::date FROM billable_service s
          WHERE s.id = tariff.service_id AND s.code = 'BED-ICU' AND tariff.valid_from > $1::date`,
        [dates[1]],
      );
    } finally {
      await sql("ALTER TABLE tariff ENABLE TRIGGER his_stamp");
      await sql("ALTER TABLE tariff ENABLE TRIGGER tariff_before_write");
    }
    await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, F));

    await off(async () => {
      await backdate(no.N6, [{ startedAt: iso(addDays(F, -1), "04:30"), endedAt: null }]); // 10:00 IST the day before F
      await backdate(no.N7, [{ startedAt: iso(F, "03:30"), endedAt: null }]);
      // N9: the first bed until 00:30 IST on F+1 (after the F midnight), the nearer bed from then on: one bed-day on each date.
      await backdate(no.N9, [
        { startedAt: iso(F, "06:30"), endedAt: iso(F, "19:00") },
        { startedAt: iso(F, "19:00"), endedAt: null },
      ]);
      await backdate(no.R6, [{ startedAt: iso(F, "04:30"), endedAt: null }]);
      await backdate(no.E, [{ startedAt: iso(dates[1], "14:30"), endedAt: null }]); // 20:00 IST on F+1
    });

    const log = { error() {}, info() {}, warn() {} };
    const runTx = (fn, opts) => withJobTx(prisma, fn, opts);
    for (const date of dates) await takeCensus({ date, triggeredBy: "SCHEDULER", runTx, log });
    for (const date of dates) {
      await recordRun(prisma, { job: JOB_NAMES.CENSUS, runKey: date, status: "SUCCEEDED", startedAt: new Date(censusInstantIso(date)), finishedAt: new Date(new Date(censusInstantIso(date)).getTime() + 60_000), counts: { census: 1 } });
    }
    // Yesterday: the run was missed and failed, and no census exists for it (the overdue case).
    const yesterday = addDays(today, -1);
    await recordRun(prisma, { job: JOB_NAMES.CENSUS, runKey: yesterday, status: "FAILED", errorCode: "40001", startedAt: new Date(censusInstantIso(yesterday)), finishedAt: new Date(new Date(censusInstantIso(yesterday)).getTime() + 60_000) });

    // The emergency case's start is corrected to after the F+1 midnight; the billing head runs F+1 again: E's bed-day is reversed.
    await off(() => backdate(no.E, [{ startedAt: iso(dates[1], "19:30"), endedAt: null }]));
    const head = await prisma.user.findUnique({ where: { username: "sunita.pant" }, select: { id: true, staffId: true } });
    if (!head) throw new Error("The demo user sunita.pant is missing: run the demo seed from the start");
    const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: head.id, staffId: head.staffId }, at));
    const ctx = { userId: head.id, sessionId: null, requestId: null };
    const reason = "The emergency patient's bed time was entered wrongly and corrected after the first run";
    const body = { reason };
    await rerunCensus({
      prisma,
      ctx,
      idem: { key: randomUUID(), scope: RERUN_SCOPE, requestHash: fingerprint(RERUN_SCOPE, { date: dates[1], ...body }) },
      date: dates[1],
      reason,
      caller: { userId: head.id, staffId: head.staffId, perms: permissions },
      now: at,
      log,
    });
    const [{ runs }] = await prisma.$queryRaw`SELECT count(*)::int AS runs FROM census_run`;
    return { skipped: false, firstDate: F, runs };
  } finally {
    await owner.end();
  }
}
