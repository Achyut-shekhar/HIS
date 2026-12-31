// Device counts frozen at the midnight census (slice 23, I4): per unit and device kind, the patients on the unit's census lines with a device in
// place at the run's as_of (inserted_at <= as_of < removed_at), entered-in-error episodes never, a patient with two central lines once; a Run
// again writes its own rows and supersedes the old ones; the counts are written only by the census (the guard recomputes them: HIS31).
// Every test has its own dates (2026-09-xx) and units (icuWorld makes new ones), so files that share this worker's database do not meet.
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { censusInstantIso } from "@his/shared/census-rules";
import { addDays } from "@his/shared/dates";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { withJobTx } from "#platform/jobs/index.js";
import { setSetting, SETTING_KEYS } from "#platform/settings/index.js";
import { createTestContext, loginAs, ownerExec, testDb } from "#test/helpers.js";
import { ensureBeds } from "#modules/inpatient/index.js";
import { createUnit } from "#test/helpers.js";
import { icuWorld, IP, key, staffOf } from "#test/icu-chart-fixtures.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { plantIcu } from "../icu-chart/icu.plant.js";
import { takeCensus } from "./census.engine.js";

let ctx;
let x;
let dayN = 0;
const nextDate = () => addDays("2026-09-02", dayN++);
const sql = async (text, params) => (await ownerExec(text, params)).rows;
const T = (date, sec = 0) => new Date(new Date(censusInstantIso(date)).getTime() + sec * 1000).toISOString();
const system = (fn, opts) => withJobTx(ctx.prisma, fn, opts);
const take = (date, over = {}) => takeCensus({ date, triggeredBy: "SCHEDULER", runTx: system, log: pino({ level: "silent" }), ...over });

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  x = await icuWorld(ctx);
  await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, "2026-01-01"));
}, 300_000);
afterAll(() => ctx.close());

/** Moves the admission's stays so the ICU stay began at `startedAt` (the ward stay before it ended then): it is open at any later instant. */
async function stayedSince(admission, startedAt) {
  const owner = new pg.Client({ connectionString: testDb().ownerUrl });
  await owner.connect();
  try {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await owner.query("ALTER TABLE admission DISABLE TRIGGER admission_guard");
    await owner.query("ALTER TABLE bed_stay DISABLE TRIGGER bed_stay_guard");
    const stays = (await owner.query("SELECT id::text AS id FROM bed_stay WHERE admission_id = $1::uuid AND voided_at IS NULL ORDER BY (ended_at IS NULL), started_at, id", [admission.id])).rows;
    const day = new Date(new Date(startedAt).getTime() - 86_400_000).toISOString();
    await owner.query("UPDATE bed_stay SET started_at = $2::timestamptz, ended_at = $3::timestamptz WHERE id = $1::uuid", [stays[0].id, day, startedAt]);
    await owner.query("UPDATE bed_stay SET started_at = $2::timestamptz, ended_at = NULL WHERE id = $1::uuid", [stays[1].id, startedAt]);
    await owner.query("UPDATE admission SET started_at = $2::timestamptz, allotted_at = $2::timestamptz, ward_arrived_at = $2::timestamptz WHERE id = $1::uuid", [admission.id, day]);
    await owner.query("SET CONSTRAINTS ALL IMMEDIATE");
    await owner.query("ALTER TABLE bed_stay ENABLE TRIGGER bed_stay_guard");
    await owner.query("ALTER TABLE admission ENABLE TRIGGER admission_guard");
    await owner.query("COMMIT");
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await owner.end();
  }
}

/** An ICU unit of its own (stays stay open across dates, so each test counts only its own people), with beds and a nurse. */
let tagN = 0;
async function newIcu() {
  const unit = await createUnit(ctx.prisma, { kind: "ICU" });
  const codes = Array.from({ length: 12 }, (_, i) => `CD${(tagN++).toString(36).toUpperCase()}${i}`);
  await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass: "ICU", codes }]);
  const beds = (await sql("SELECT id::text AS id FROM bed WHERE unit_id = $1::uuid ORDER BY code", [unit.id])).map((r) => r.id);
  const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
  nurse.staffId = await staffOf(nurse);
  return { unit, beds, nurse, next: 0 };
}
/** An ICU patient of `unit` whose ICU stay began two days before `date`'s census. */
async function patientOn(date, unit) {
  const { admission, patient } = await wardPatient(ctx, x.w);
  await x.moveTo(admission, unit, unit.beds[unit.next++], unit.nurse, "ICU");
  await stayedSince(admission, T(date, -2 * 86400));
  return { admission, patient };
}
let nurseOf;
const device = (admission, kind, over = {}) => ({
  type: "device",
  admissionId: admission.id,
  userId: nurseOf.user.id,
  kind,
  detail: { VENTILATOR: "ENDOTRACHEAL_TUBE", CENTRAL_LINE: "INTERNAL_JUGULAR", URINARY_CATHETER: "URETHRAL" }[kind],
  side: kind === "CENTRAL_LINE" ? "LEFT" : null,
  insertedWhere: "THIS_UNIT",
  insertedByStaffId: nurseOf.staffId,
  recordedAt: "2026-08-01T00:00:00Z",
  ...over,
});
const plant = (ops) => plantIcu({ url: testDb().ownerUrl, ops });
const countsOf = async (date, unitId, version = 1) =>
  Object.fromEntries(
    (await sql(
      `SELECT d.kind, d.patients FROM census_device_count d JOIN census_run r ON r.id = d.run_id WHERE r.census_date = $1::date AND r.version = $2 AND d.unit_id = $3::uuid ORDER BY d.kind`,
      [date, version, unitId],
    )).map((r) => [r.kind, r.patients]),
  );

const wardUnitOf = async (admission) =>
  (await sql("SELECT b.unit_id::text AS id FROM bed_stay s JOIN bed b ON b.id = s.bed_id WHERE s.admission_id = $1::uuid AND s.ended_at IS NULL", [admission.id]))[0].id;
const removedAt = (at) => ({ at, reason: "NO_LONGER_NEEDED", userId: nurseOf.user.id });
const inError = (date) => ({ at: T(date, 100), reason: "Put on the wrong patient", userId: nurseOf.user.id });

describe("device counts at the census instant", () => {
  it("counts per unit and kind at as_of: inserted by 18:30:00Z counts, 18:30:01Z does not; removed at 18:30:00Z does not, 18:30:01Z does; in error never; two central lines once", async () => {
    const date = nextDate();
    const icu = await newIcu();
    nurseOf = icu.nurse;
    const ps = [];
    for (let i = 0; i < 8; i++) ps.push(await patientOn(date, icu));
    const [a, b, c, d, e, f, g, h] = ps.map((p) => p.admission);
    const old = T(date, -86400);
    await plant([
      device(a, "VENTILATOR", { insertedAt: T(date, -1) }), // 18:29:59: counts
      device(b, "VENTILATOR", { insertedAt: T(date, 0) }), // exactly at the instant: counts
      device(c, "VENTILATOR", { insertedAt: T(date, 1) }), // 18:30:01: not yet
      device(d, "VENTILATOR", { insertedAt: old, removed: removedAt(T(date, 0)) }), // out at the instant: not counted
      device(e, "VENTILATOR", { insertedAt: old, removed: removedAt(T(date, 1)) }), // out a second after: counted
      device(f, "VENTILATOR", { insertedAt: old, error: inError(date) }), // in error: never
      device(g, "CENTRAL_LINE", { insertedAt: old }),
      device(g, "CENTRAL_LINE", { insertedAt: old, detail: "FEMORAL", side: "RIGHT" }), // a second line on the same patient: one patient
      device(g, "URINARY_CATHETER", { insertedAt: old }),
      device(h, "URINARY_CATHETER", { insertedAt: old, error: inError(date) }),
    ]);
    const out = await take(date);
    expect(out.run.version).toBe(1);
    expect(await countsOf(date, icu.unit.id)).toEqual({ VENTILATOR: 3, CENTRAL_LINE: 1, URINARY_CATHETER: 1 });
    expect(await take(date)).toMatchObject({ skipped: true, why: "ALREADY_DONE" });
  }, 240_000);

  it("a unit with census patients but no device is counted at zero for each kind", async () => {
    const date = nextDate();
    const icu = await newIcu();
    await patientOn(date, icu);
    await take(date);
    expect(await countsOf(date, icu.unit.id)).toEqual({ VENTILATOR: 0, CENTRAL_LINE: 0, URINARY_CATHETER: 0 });
  }, 120_000);

  it("a device counts on the unit the patient is in (a catheter on a ward counts on that ward), not on the ICU", async () => {
    const date = nextDate();
    const icu = await newIcu();
    nurseOf = icu.nurse; // any recorder will do for a plant
    const p = await x.ward();
    await stayedWard(p.admission, T(date, -86400));
    await plant([device(p.admission, "URINARY_CATHETER", { insertedAt: T(date, -3600) })]);
    await take(date);
    expect((await countsOf(date, await wardUnitOf(p.admission))).URINARY_CATHETER).toBe(1);
    expect(await countsOf(date, icu.unit.id)).toEqual({}); // the ICU had no patient: no count of its own, so no device rows
  }, 120_000);
});

async function stayedWard(admission, startedAt) {
  const owner = new pg.Client({ connectionString: testDb().ownerUrl });
  await owner.connect();
  try {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await owner.query("ALTER TABLE admission DISABLE TRIGGER admission_guard");
    await owner.query("ALTER TABLE bed_stay DISABLE TRIGGER bed_stay_guard");
    await owner.query("UPDATE bed_stay SET started_at = $2::timestamptz WHERE admission_id = $1::uuid AND ended_at IS NULL", [admission.id, startedAt]);
    await owner.query("UPDATE admission SET started_at = $2::timestamptz, allotted_at = $2::timestamptz, ward_arrived_at = $2::timestamptz WHERE id = $1::uuid", [admission.id, startedAt]);
    await owner.query("SET CONSTRAINTS ALL IMMEDIATE");
    await owner.query("ALTER TABLE bed_stay ENABLE TRIGGER bed_stay_guard");
    await owner.query("ALTER TABLE admission ENABLE TRIGGER admission_guard");
    await owner.query("COMMIT");
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await owner.end();
  }
}

describe("a rerun and the database's own checks", () => {
  it("Run again writes its own device rows: a correction after the day was frozen changes the new version only, and the old one stays", async () => {
    const date = nextDate();
    const icu = await newIcu();
    nurseOf = icu.nurse;
    const p = await patientOn(date, icu);
    await plant([device(p.admission, "VENTILATOR", { insertedAt: T(date, -86400) })]);
    await take(date);
    expect((await countsOf(date, icu.unit.id, 1)).VENTILATOR).toBe(1);
    await sql("ALTER TABLE ip_device_episode DISABLE TRIGGER ip_device_episode_guard");
    try {
      await sql(
        "UPDATE ip_device_episode SET status = 'ENTERED_IN_ERROR', error_reason = 'Put on the wrong patient', error_at = now(), error_by_staff_id = $2::uuid, version = version + 1 WHERE admission_id = $1::uuid",
        [p.admission.id, icu.nurse.staffId],
      );
    } finally {
      await sql("ALTER TABLE ip_device_episode ENABLE TRIGGER ip_device_episode_guard");
    }
    expect((await countsOf(date, icu.unit.id, 1)).VENTILATOR).toBe(1); // frozen until the census is run again
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    const res = await head.browser.post(`${IP}/census/${date}/rerun`, { reason: "A device was entered in error after the first run" }, key());
    expect(res.status).toBe(201);
    expect((await countsOf(date, icu.unit.id, 2)).VENTILATOR).toBe(0);
    expect((await countsOf(date, icu.unit.id, 1)).VENTILATOR).toBe(1);
    const [first] = await sql("SELECT superseded_by FROM census_run WHERE census_date = $1::date AND version = 1", [date]);
    expect(first.superseded_by).toBe(2);
  }, 240_000);

  it("only the census writes the counts: the app cannot update or delete them, the owner cannot update, nobody inserts into a finished run (HIS31)", async () => {
    const date = nextDate();
    const icu = await newIcu();
    nurseOf = icu.nurse;
    const p = await patientOn(date, icu);
    await plant([device(p.admission, "VENTILATOR", { insertedAt: T(date, -86400) })]);
    await take(date);
    const [run] = await sql("SELECT id::text AS id FROM census_run WHERE census_date = $1::date AND version = 1", [date]);
    const app = new pg.Client({ connectionString: testDb().appUrl });
    await app.connect();
    const attempt = async (text, params) => {
      await app.query("BEGIN");
      try {
        await app.query("SELECT set_config('app.user_id', $1, true)", [icu.nurse.user.id]);
        await app.query(text, params);
        return "ok";
      } catch (e) {
        return e.code;
      } finally {
        await app.query("ROLLBACK").catch(() => {});
      }
    };
    try {
      expect(await attempt("INSERT INTO census_device_count (run_id, unit_id, kind, patients) VALUES ($1::uuid, $2::uuid, 'URINARY_CATHETER', 0)", [run.id, icu.unit.id])).toBe("HIS31");
      expect(await attempt("UPDATE census_device_count SET patients = 9 WHERE run_id = $1::uuid", [run.id])).toBe("42501");
      expect(await attempt("DELETE FROM census_device_count WHERE run_id = $1::uuid", [run.id])).toBe("42501");
    } finally {
      await app.end();
    }
    const refused = await ownerExec("UPDATE census_device_count SET patients = 9 WHERE run_id = $1::uuid", [run.id]).then(() => "ok", (e) => e.code);
    expect(refused).toBe("HIS31");
  }, 240_000);

  it("while a run is RUNNING the guard recomputes the number: a different value, or a unit with no count of its own, is refused", async () => {
    const date = nextDate();
    const icu = await newIcu();
    nurseOf = icu.nurse;
    const p = await patientOn(date, icu);
    await plant([device(p.admission, "VENTILATOR", { insertedAt: T(date, -86400) })]);
    const [{ id: runId }] = await sql("INSERT INTO census_run (census_date, version, as_of, triggered_by) VALUES ($1::date, 1, $2::timestamptz, 'SCHEDULER') RETURNING id::text AS id", [date, censusInstantIso(date)]);
    const app = new pg.Client({ connectionString: testDb().appUrl });
    await app.connect();
    const write = async (patients) => {
      await app.query("BEGIN");
      try {
        await app.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
        await app.query("INSERT INTO census_device_count (run_id, unit_id, kind, patients) VALUES ($1::uuid, $2::uuid, 'VENTILATOR', $3)", [runId, icu.unit.id, patients]);
        return "ok";
      } catch (e) {
        return e.code;
      } finally {
        await app.query("ROLLBACK").catch(() => {});
      }
    };
    try {
      expect(await write(0)).toBe("HIS31"); // no count of the unit in this run yet
      await sql("INSERT INTO census_unit_count (run_id, unit_id, occupied, vacant_clean, reserved, to_clean, cleaning, blocked) VALUES ($1::uuid, $2::uuid, 1, 0, 0, 0, 0, 0)", [runId, icu.unit.id]);
      // the run has no census line for the patient, so the number its own lines give is 0: a ventilator patient typed in is refused, 0 is stored
      expect(await write(1)).toBe("HIS31");
      expect(await write(0)).toBe("ok");
    } finally {
      await app.end();
      await sql("UPDATE census_run SET status = 'FAILED', error_code = 'TEST' WHERE id = $1::uuid", [runId]);
    }
  }, 240_000);
});
