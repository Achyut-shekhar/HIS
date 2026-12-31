// Regressions from the slice 19 probe. Findings covered:
//  B1 early-warning scale master never changed by the app role (W5, W12)
//  B6 emergency case open across midnight still refuses a second active order of the same test (W3)
//  B2 a reviewed run is not flagged (W6)
//  B4 fluid entry before ward arrival refused (W7)
//  B5 observation inside the clock allowance is listed right after saving (W4)
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { edWorld, takenCase } from "#test/emergency-fixtures.js";
import { labWorld } from "#test/lab-fixtures.js";
import { IP, backdateArrival, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 240_000);
afterAll(async () => {
  await app?.end();
  await ctx?.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

/** Runs fn as `userId` on the app role in a transaction that is always rolled back: the error's SQLSTATE, or null when fn succeeded. */
async function inTx(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    await app.query("ROLLBACK");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code ?? "error";
  }
}

/** The app's clock is frozen at the context's start: bring it to real time, then an instant `minutesAgo` minutes before it. */
const ago = (minutesAgo) => {
  ctx.clock.set(new Date());
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
};
const FULL = { respiratoryRate: 16, spo2: 97, onOxygen: false, systolicBp: 125, diastolicBp: 80, pulse: 70, temperatureTenths: 370, consciousness: "ALERT", painScore: null, note: null };
const MEDIUM = { ...FULL, respiratoryRate: 22, spo2: 93, pulse: 95 };

describe("B1: the early-warning scale master (W5, W12)", () => {
  it("refuses a band added to an existing version and a version inserted already APPROVED", async () => {
    const [v1] = (await ownerExec("SELECT id::text AS id FROM ews_scale_version WHERE version = 1")).rows;
    const nurse = w.nurseA.user.id;
    const addBand = await inTx(nurse, (c) => c.query("INSERT INTO ews_scale_band (version_id, parameter, low, high, points) VALUES ($1::uuid, 'PULSE', 20, 300, 9)", [v1.id]));
    expect(addBand).toBe("HIS27");
    const approved = await inTx(nurse, (c) =>
      c.query(`INSERT INTO ews_scale_version (version, status, effective_from, name, medium_from, high_from, single_parameter_points,
                 interval_zero_min, interval_low_min, interval_low_medium_min, interval_medium_min, interval_high_min)
               VALUES (99, 'APPROVED', DATE '2026-12-01', 'Probe scale', 50, 60, 9, 720, 360, 60, 60, 30)`),
    );
    expect(approved).toBe("HIS27");
  });
  it("refuses a new PROVISIONAL version written by the app role, which would at once become the live scale", async () => {
    const a = (await wardPatient(ctx, w)).admission;
    await backdateArrival(a, 5);
    const nurse = w.nurseA.user.id;
    const PARAMS = ["RESPIRATORY_RATE", "SPO2", "OXYGEN", "SYSTOLIC_BP", "PULSE", "CONSCIOUSNESS", "TEMPERATURE"];
    let latestInsideTx = null;
    const code = await inTx(nurse, async (c) => {
      const { rows } = await c.query(`INSERT INTO ews_scale_version (version, status, effective_from, name, medium_from, high_from, single_parameter_points,
                 interval_zero_min, interval_low_min, interval_low_medium_min, interval_medium_min, interval_high_min)
               VALUES (2, 'PROVISIONAL', DATE '2030-01-01', 'All zero', 50, 60, 9, 2880, 2880, 2880, 2880, 2880) RETURNING id::text AS id`);
      const v2 = rows[0].id;
      for (const p of PARAMS) await c.query("INSERT INTO ews_scale_band (version_id, parameter, low, high, points) VALUES ($1::uuid, $2, NULL, NULL, 0)", [v2, p]);
      latestInsideTx = (await c.query("SELECT version FROM ews_scale_version ORDER BY version DESC LIMIT 1")).rows[0].version;
      const zero = Object.fromEntries(PARAMS.map((p) => [p, 0]));
      await c.query(
        `INSERT INTO ip_observation (admission_id, encounter_id, patient_id, observed_at, recorded_by_staff_id, respiratory_rate, spo2, on_oxygen, systolic_bp,
                diastolic_bp, pulse, temperature_tenths, consciousness, scale_version_id, score_calculated, points, total_points, highest_single_points, band)
         SELECT a.id, a.encounter_id, a.patient_id, now(), u.staff_id, 30, 88, true, 85, 50, 140, 390, 'VOICE', $3::uuid, true, $4::jsonb, 0, 0, 'ZERO'
           FROM admission a, app_user u WHERE a.id = $1::uuid AND u.id = $2::uuid`,
        [a.id, nurse, v2, JSON.stringify(zero)],
      );
    });
    expect({ code, latestInsideTx }).toEqual({ code: "HIS27", latestInsideTx: null });
  });
});

describe("D2: one active order of a test per emergency visit, in the database too", () => {
  it("the database refuses a second ORDERED item of the same test on a case open past midnight", async () => {
    const ew = await edWorld(ctx);
    const lw = await labWorld(ctx, ew.o, { only: ["cbc"] });
    const c = await takenCase(ew, { kind: "UNKNOWN", sex: "MALE", ageYears: 41 });
    const body = { items: [{ serviceId: lw.services.cbc.id, priority: "ROUTINE", note: null }] };
    const first = await ew.doctor.browser.post(`/api/v1/opd/visits/${c.encounterId}/orders`, body, key());
    expect(first.status).toBe(201);
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("ALTER TABLE clinical_order_item DISABLE TRIGGER USER");
      await owner.query("UPDATE clinical_order_item SET ordered_on = ordered_on - 1 WHERE encounter_id = $1", [c.encounterId]);
      await owner.query("ALTER TABLE clinical_order_item ENABLE TRIGGER USER");
      await owner.query("COMMIT");
    } finally {
      await owner.end();
    }
    const code = await inTx(ew.doctor.userId, async (cl) => {
      const { rows } = await cl.query(
        "INSERT INTO clinical_order (encounter_id, patient_id, ordered_by_staff_id) SELECT e.id, e.patient_id, e.doctor_staff_id FROM encounter e WHERE e.id = $1::uuid RETURNING id::text AS id",
        [c.encounterId],
      );
      await cl.query(
        "INSERT INTO clinical_order_item (order_id, encounter_id, patient_id, service_id, priority) SELECT $1::uuid, e.id, e.patient_id, $3::uuid, 'ROUTINE' FROM encounter e WHERE e.id = $2::uuid",
        [rows[0].id, c.encounterId, lw.services.cbc.id],
      );
    });
    expect(["23505", "HIS11"]).toContain(code);
    const [{ n }] = (await ownerExec("SELECT count(*)::int AS n FROM clinical_order_item WHERE encounter_id = $1 AND status = 'ORDERED'", [c.encounterId])).rows;
    expect(n).toBe(1);
  });
});

describe("B6: emergency orders (W3)", () => {
  it("an emergency case still open after midnight refuses a second active order of the same test", async () => {
    const ew = await edWorld(ctx);
    const lw = await labWorld(ctx, ew.o, { only: ["cbc"] });
    const c = await takenCase(ew, { kind: "UNKNOWN", sex: "MALE", ageYears: 40 });
    const body = { items: [{ serviceId: lw.services.cbc.id, priority: "ROUTINE", note: null }] };
    const first = await ew.doctor.browser.post(`/api/v1/opd/visits/${c.encounterId}/orders`, body, key());
    expect(first.status).toBe(201);
    const client = await ownerClient();
    try {
      await client.query("BEGIN");
      await client.query("ALTER TABLE clinical_order_item DISABLE TRIGGER USER");
      await client.query("UPDATE clinical_order_item SET ordered_on = ordered_on - 1 WHERE encounter_id = $1", [c.encounterId]);
      await client.query("ALTER TABLE clinical_order_item ENABLE TRIGGER USER");
      await client.query("COMMIT");
    } finally {
      await client.end();
    }
    const again = await ew.doctor.browser.post(`/api/v1/opd/visits/${c.encounterId}/orders`, body, key());
    expect([again.status, again.body.code]).toEqual([409, "order_exists"]);
    const [{ n }] = (await ownerExec("SELECT count(*)::int AS n FROM clinical_order_item WHERE encounter_id = $1 AND status = 'ORDERED'", [c.encounterId])).rows;
    expect(n).toBe(1);
  });
});

describe("B2: needs review (W6)", () => {
  it("once a doctor's review clears the flag, no row of the run is still marked flagged", async () => {
    const a = (await wardPatient(ctx, w)).admission;
    await backdateArrival(a, 5);
    const rec = await w.nurseA.browser.post(`${IP}/admissions/${a.id}/observations`, { observedAt: ago(2), ...MEDIUM }, key());
    expect(rec.status).toBe(201);
    const med = rec.body.observation;
    expect(med.flagged).toBe(true);
    const reviewed = await w.resident.browser.post(`${IP}/observations/${med.id}/review`, { note: "Seen, fluids started, repeat in 1 hour" });
    expect(reviewed.status).toBe(201);
    const list = await w.resident.browser.get(`${IP}/admissions/${a.id}/observations`);
    expect(list.body.needsReview).toBe(false);
    expect(list.body.observations.find((o) => o.id === med.id).flagged).toBe(false);
    expect(reviewed.body.observation.flagged).toBe(false);
  });
});

describe("B4: intake and output (W7)", () => {
  it("refuses an entry measured before the patient reached the ward", async () => {
    const justArrived = (await wardPatient(ctx, w)).admission;
    const res = await w.nurseA.browser.post(`${IP}/admissions/${justArrived.id}/fluids`, { observedAt: ago(60), direction: "IN", route: "IV", volumeMl: 500, note: null }, key());
    expect([res.status, res.body.code]).toEqual([422, "observation_before_arrival"]);
  });
  it("the database refuses it too", async () => {
    const a = (await wardPatient(ctx, w)).admission;
    const code = await inTx(w.nurseA.user.id, (c) =>
      c.query(
        `INSERT INTO ip_fluid_entry (admission_id, encounter_id, patient_id, observed_at, direction, route, volume_ml, recorded_by_staff_id)
         SELECT a.id, a.encounter_id, a.patient_id, now() - interval '60 minutes', 'IN', 'IV', 500, u.staff_id
           FROM admission a, app_user u WHERE a.id = $1::uuid AND u.id = $2::uuid`,
        [a.id, w.nurseA.user.id],
      ),
    );
    expect(code).toBe("HIS27");
  });
});

describe("B5: observations list (W4)", () => {
  it("lists an observation recorded with clock allowance right after it is saved", async () => {
    const a = (await wardPatient(ctx, w)).admission;
    await backdateArrival(a, 5);
    ctx.clock.set(new Date());
    const res = await w.nurseA.browser.post(`${IP}/admissions/${a.id}/observations`, { observedAt: new Date(Date.now() + 90_000).toISOString(), ...FULL }, key());
    expect(res.status).toBe(201);
    const list = await w.nurseA.browser.get(`${IP}/admissions/${a.id}/observations`);
    expect(list.status).toBe(200);
    expect(list.body.observations.map((o) => o.id)).toContain(res.body.observation.id);
  });
});
