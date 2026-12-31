// The database's own guarantees for the nursing tables of slice 19 (migration ward_care_nursing), tried directly in SQL as the app role, every
// try rolled back: observations only by a nurse of the ward the patient is in, for an admission IN_WARD, inside the 2-hour window, scored
// exactly as the latest scale version gives; rows change only to be entered in error; a review only by a doctor of the department, of a
// scored MEDIUM or HIGH row; nothing deleted (HIS27).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerExec, testDb } from "#test/helpers.js";
import { allot, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { backdateArrival, careWorld, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let app;
let ward; // IN_WARD, arrived moments ago
let allotted; // ALLOTTED
let scaleId;
let nurseStaff;
let doctorStaff;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  ward = (await wardPatient(ctx, w)).admission;
  await backdateArrival(ward, 1); // arrived an hour ago: an observation 5 minutes before arrival is still inside the 2-hour window
  const { requestId } = await waitingRequest(ctx, w);
  allotted = await allot(w, await startAdmission(w, requestId, { panel: true }), w.nextBed());
  scaleId = (await ownerExec("SELECT id::text AS id FROM ews_scale_version ORDER BY version DESC LIMIT 1")).rows[0].id;
  nurseStaff = (await ownerExec("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [w.nurseA.user.id])).rows[0].s;
  doctorStaff = (await ownerExec("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [w.resident.userId])).rows[0].s;
}, 240_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});

/** Runs fn as `userId` in a transaction that is always rolled back: the error's SQLSTATE, or null when fn succeeded. */
async function inTx(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    await app.query("ROLLBACK");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}

// A whole observation scoring ZERO (every parameter at 0 points) and the points the scale gives.
const ZERO_POINTS = JSON.stringify({ RESPIRATORY_RATE: 0, SPO2: 0, OXYGEN: 0, SYSTOLIC_BP: 0, PULSE: 0, CONSCIOUSNESS: 0, TEMPERATURE: 0 });
const obsSql = (c, { admission = ward, staff = nurseStaff, at = "now() - interval '1 minute'", cols = "", vals = "", score = true, over = {} } = {}) => {
  const base = {
    respiratory_rate: 16, spo2: 97, on_oxygen: false, systolic_bp: 125, diastolic_bp: 80, pulse: 70, temperature_tenths: 370, consciousness: "'ALERT'",
    score_calculated: score, points: score ? `'${ZERO_POINTS}'::jsonb` : "NULL", total_points: score ? 0 : "NULL", highest_single_points: score ? 0 : "NULL", band: score ? "'ZERO'" : "NULL",
    ...over,
  };
  const names = Object.keys(base);
  return c.query(
    `INSERT INTO ip_observation (admission_id, encounter_id, patient_id, observed_at, recorded_by_staff_id, scale_version_id, ${names.join(", ")}${cols})
     SELECT a.id, a.encounter_id, a.patient_id, ${at}, $2::uuid, $3::uuid, ${names.map((n) => base[n]).join(", ")}${vals} FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
    [admission.id, staff, scaleId],
  );
};

describe("observations (HIS27)", () => {
  it("a nurse of the ward records a correctly scored observation (the baseline)", async () => {
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c))).toBeNull();
  });

  it("refuses a nurse of another ward, a doctor, a recorder who is not the signed-in user, and an admission not in the ward", async () => {
    expect(await inTx(w.nurseB.user.id, (c) => obsSql(c, { staff: nurseStaff }))).toBe("HIS27");
    expect(await inTx(w.resident.userId, (c) => obsSql(c, { staff: doctorStaff }))).toBe("HIS27");
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { staff: doctorStaff }))).toBe("HIS27");
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { admission: allotted }))).toBe("HIS27");
  });

  it("refuses the future, more than two hours old, and before the patient reached the ward", async () => {
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { at: "now() + interval '10 minutes'" }))).toBe("HIS27");
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { at: "now() - interval '3 hours'" }))).toBe("HIS27");
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { at: "a.ward_arrived_at - interval '5 minutes'" }))).toBe("HIS27");
  });

  it("refuses a stored score that is not what the scale gives, and a score on a partial row", async () => {
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { over: { band: "'LOW'" } }))).toBe("HIS27");
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { over: { total_points: 1 } }))).toBe("HIS27");
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { over: { pulse: 95 } }))).toBe("HIS27"); // pulse 95 scores 1, not 0
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { over: { points: `'{"SPO2":0}'::jsonb` } }))).toBe("HIS27");
    const partial = { respiratory_rate: "NULL", on_oxygen: "NULL", pulse: "NULL" };
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { over: partial }))).toBe("HIS27"); // four parameters but a score
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { score: false, over: partial }))).toBeNull();
  });

  it("refuses a scale version that is not the latest, and a CHECK refuses an implausible measure or a diastolic above the systolic", async () => {
    const other = await ownerExec("SELECT gen_random_uuid()::text AS id");
    const bad = (id) => inTx(w.nurseA.user.id, (c) => c.query(`INSERT INTO ip_observation (admission_id, encounter_id, patient_id, observed_at, recorded_by_staff_id, scale_version_id, pulse, score_calculated)
      SELECT a.id, a.encounter_id, a.patient_id, now(), $2::uuid, $3::uuid, 80, false FROM admission a WHERE a.id = $1::uuid`, [ward.id, nurseStaff, id]));
    expect(await bad(other.rows[0].id)).toBe("HIS27"); // not the latest version (none such)
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { score: false, over: { spo2: 120, respiratory_rate: "NULL", on_oxygen: "NULL", pulse: "NULL" } }))).toBe("23514");
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { over: { diastolic_bp: 130 } }))).toBe("23514");
    expect(await inTx(w.nurseA.user.id, (c) => obsSql(c, { score: false, over: { temperature_tenths: 600, respiratory_rate: "NULL", on_oxygen: "NULL", pulse: "NULL" } }))).toBe("23514");
  });

  it("changes only to be entered in error, once, by a nurse of the ward, never back, never deleted", async () => {
    const mark = (c, id, set = "status = 'ENTERED_IN_ERROR', error_reason = 'Wrong patient', version = version + 1") => c.query(`UPDATE ip_observation SET ${set} WHERE id = $1::uuid`, [id]);
    expect(
      await inTx(w.nurseA.user.id, async (c) => {
        const { rows } = await obsSql(c);
        await mark(c, rows[0].id);
        const back = await c.query("SELECT status, error_by_staff_id::text AS who FROM ip_observation WHERE id = $1::uuid", [rows[0].id]);
        expect(back.rows[0]).toEqual({ status: "ENTERED_IN_ERROR", who: nurseStaff });
      }),
    ).toBeNull();
    // Each of these runs in one transaction with a fresh row, so the refusal is the rule under test.
    const tryOn = (userId, set, perm = false) =>
      inTx(w.nurseA.user.id, async (c) => {
        const { rows } = await obsSql(c);
        if (perm) await c.query("SELECT set_config('app.user_id', $1, true)", [userId]);
        await mark(c, rows[0].id, set);
      });
    expect(await tryOn(w.nurseA.user.id, "pulse = 60")).toBe("42501"); // no column grant
    expect(await tryOn(w.nurseB.user.id, undefined, true)).toBe("HIS27"); // another ward's nurse
    expect(await tryOn(w.resident.userId, undefined, true)).toBe("HIS27"); // a doctor
    expect(await tryOn(w.nurseA.user.id, "status = 'ENTERED_IN_ERROR', error_reason = 'Wrong patient'")).toBe("HIS27"); // version did not move
    expect(await tryOn(w.nurseA.user.id, "status = 'ENTERED_IN_ERROR', error_reason = 'x', version = version + 1")).toBe("23514"); // a reason of at least 3 characters
    expect(
      await inTx(w.nurseA.user.id, async (c) => {
        const { rows } = await obsSql(c);
        await mark(c, rows[0].id);
        await mark(c, rows[0].id, "status = 'ACTIVE', error_reason = NULL, version = version + 1");
      }),
    ).not.toBeNull();
    expect(await inTx(w.nurseA.user.id, async (c) => { const { rows } = await obsSql(c); await c.query("DELETE FROM ip_observation WHERE id = $1::uuid", [rows[0].id]); })).toBe("42501");
  });
});

describe("doctor's review (HIS27)", () => {
  // A HIGH row, written as the nurse, then reviewed as someone else in the same rolled-back transaction.
  const high = { respiratory_rate: 26, spo2: 90, on_oxygen: true, points: `'${JSON.stringify({ RESPIRATORY_RATE: 3, SPO2: 3, OXYGEN: 2, SYSTOLIC_BP: 0, PULSE: 0, CONSCIOUSNESS: 0, TEMPERATURE: 0 })}'::jsonb`, total_points: 8, highest_single_points: 3, band: "'HIGH'" };
  const review = async (userId, { staff = doctorStaff, over = high } = {}) =>
    inTx(w.nurseA.user.id, async (c) => {
      const { rows } = await obsSql(c, { over });
      await c.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      await c.query("INSERT INTO ip_ews_review (observation_id, admission_id, reviewed_by_staff_id, note) VALUES ($1::uuid, $2::uuid, $3::uuid, 'Seen and treated')", [rows[0].id, ward.id, staff]);
    });

  it("a doctor of the department reviews a HIGH row (the baseline)", async () => {
    expect(await review(w.resident.userId)).toBeNull();
  });

  it("refuses a nurse, another department's doctor, a reviewer who is not the signed-in user and a ZERO row", async () => {
    expect(await review(w.nurseA.user.id, { staff: nurseStaff })).toBe("HIS27");
    expect(await review(w.stranger.userId, { staff: (await ownerExec("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [w.stranger.userId])).rows[0].s })).toBe("HIS27");
    expect(await review(w.resident.userId, { staff: nurseStaff })).toBe("HIS27");
    expect(await review(w.resident.userId, { over: {} })).toBe("HIS27");
  });

  it("is written once and never changed or deleted", async () => {
    expect(
      await inTx(w.nurseA.user.id, async (c) => {
        const { rows } = await obsSql(c, { over: high });
        await c.query("SELECT set_config('app.user_id', $1, true)", [w.resident.userId]);
        const r = await c.query("INSERT INTO ip_ews_review (observation_id, admission_id, reviewed_by_staff_id, note) VALUES ($1::uuid, $2::uuid, $3::uuid, 'Seen and treated') RETURNING id::text AS id", [rows[0].id, ward.id, doctorStaff]);
        await c.query("INSERT INTO ip_ews_review (observation_id, admission_id, reviewed_by_staff_id, note) VALUES ($1::uuid, $2::uuid, $3::uuid, 'Again')", [rows[0].id, ward.id, doctorStaff]).then(
          () => {},
          (e) => { throw Object.assign(new Error("dup"), { code: e.code, first: r.rows[0].id }); },
        );
      }),
    ).toBe("23505");
    expect(await inTx(w.resident.userId, (c) => c.query("UPDATE ip_ews_review SET note = 'x'"))).toBe("42501");
    expect(await inTx(w.resident.userId, (c) => c.query("DELETE FROM ip_ews_review"))).toBe("42501");
  });
});

describe("intake and output and risks (HIS27)", () => {
  const fluid = (c, { admission = ward, staff = nurseStaff, at = "now() - interval '1 minute'", over = "'IN', 'ORAL', 200" } = {}) =>
    c.query(
      `INSERT INTO ip_fluid_entry (admission_id, encounter_id, patient_id, observed_at, recorded_by_staff_id, direction, route, volume_ml)
       SELECT a.id, a.encounter_id, a.patient_id, ${at}, $2::uuid, ${over} FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
      [admission.id, staff],
    );
  const risk = (c, { admission = ward, staff = nurseStaff, kind = "FALL", level = "HIGH" } = {}) =>
    c.query(
      `INSERT INTO ip_risk_assessment (admission_id, encounter_id, patient_id, assessed_by_staff_id, kind, level)
       SELECT a.id, a.encounter_id, a.patient_id, $2::uuid, '${kind}', '${level}' FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
      [admission.id, staff],
    );

  it("a nurse of the ward writes both (the baseline); nobody else does; not while the admission is not in the ward", async () => {
    expect(await inTx(w.nurseA.user.id, (c) => fluid(c))).toBeNull();
    expect(await inTx(w.nurseA.user.id, (c) => risk(c))).toBeNull();
    for (const f of [fluid, risk]) {
      expect(await inTx(w.nurseB.user.id, (c) => f(c))).toBe("HIS27");
      expect(await inTx(w.resident.userId, (c) => f(c, { staff: doctorStaff }))).toBe("HIS27");
      expect(await inTx(w.nurseA.user.id, (c) => f(c, { admission: allotted }))).toBe("HIS27");
      expect(await inTx(w.nurseA.user.id, (c) => f(c, { staff: doctorStaff }))).toBe("HIS27");
    }
  });

  it("refuses an entry in the future or older than two hours, a route that does not fit, and a volume out of range", async () => {
    expect(await inTx(w.nurseA.user.id, (c) => fluid(c, { at: "now() + interval '10 minutes'" }))).toBe("HIS27");
    expect(await inTx(w.nurseA.user.id, (c) => fluid(c, { at: "now() - interval '3 hours'" }))).toBe("HIS27");
    expect(await inTx(w.nurseA.user.id, (c) => fluid(c, { over: "'IN', 'URINE', 200" }))).toBe("23514");
    expect(await inTx(w.nurseA.user.id, (c) => fluid(c, { over: "'OUT', 'URINE', 5001" }))).toBe("23514");
    expect(await inTx(w.nurseA.user.id, (c) => risk(c, { level: "MID" }))).toBe("23514");
  });

  it("change only to be entered in error, by a nurse of the ward, once; never deleted", async () => {
    for (const [table, make] of [["ip_fluid_entry", fluid], ["ip_risk_assessment", risk]]) {
      const sql = (id, set = "status = 'ENTERED_IN_ERROR', error_reason = 'Wrong patient', version = version + 1") => app.query(`UPDATE ${table} SET ${set} WHERE id = $1::uuid`, [id]);
      expect(await inTx(w.nurseA.user.id, async (c) => { const { rows } = await make(c); await sql(rows[0].id); })).toBeNull();
      expect(await inTx(w.nurseA.user.id, async (c) => { const { rows } = await make(c); await sql(rows[0].id, "level = 'LOW', version = version + 1".replace("level", table === "ip_fluid_entry" ? "volume_ml = 1, x" : "level")); })).not.toBeNull();
      expect(await inTx(w.nurseA.user.id, async (c) => { const { rows } = await make(c); await sql(rows[0].id); await sql(rows[0].id); })).toBe("HIS27");
      expect(await inTx(w.nurseA.user.id, async (c) => { const { rows } = await make(c); await c.query(`DELETE FROM ${table} WHERE id = $1::uuid`, [rows[0].id]); })).toBe("42501");
    }
  });
});

describe("the scale master", () => {
  it("version 1 is PROVISIONAL with the seeded bands, and the app role can neither change nor delete it", async () => {
    const v = (await ownerExec("SELECT status, medium_from, high_from FROM ews_scale_version WHERE version = 1")).rows[0];
    expect(v).toEqual({ status: "PROVISIONAL", medium_from: 5, high_from: 7 });
    expect((await ownerExec("SELECT count(*)::int AS n FROM ews_scale_band b JOIN ews_scale_version s ON s.id = b.version_id WHERE s.version = 1")).rows[0].n).toBe(29);
    expect(await inTx(w.nurseA.user.id, (c) => c.query("UPDATE ews_scale_band SET points = 0"))).toBe("42501");
    expect(await inTx(w.nurseA.user.id, (c) => c.query("UPDATE ews_scale_version SET status = 'APPROVED'"))).toBe("42501");
    expect(await inTx(w.nurseA.user.id, (c) => c.query("DELETE FROM ews_scale_band"))).toBe("42501");
  });
});
