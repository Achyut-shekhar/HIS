// The hourly ICU chart (slice 23, I2): an entry is an observation + its ICU row + its intake and output lines in one transaction; allowed only
// in an ICU bed; a ventilator mode needs a ventilator; MAP and the GCS total are computed; entered in error marks the three together; the 2-hour
// back-entry rule; the hourly due and overdue rule on the flowsheet; scope; the database refuses what the API refuses (HIS31).
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { IP, icuWorld, key } from "#test/icu-chart-fixtures.js";

let ctx;
let x; // the ICU world
let app; // his_app, for the raw SQL

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  x = await icuWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
/** The app's clock is frozen at the context's start: bring it to real time, then an instant `minutesAgo` minutes before it. */
const ago = (minutesAgo) => {
  ctx.clock.set(new Date());
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
};
const VITALS = { respiratoryRate: 18, spo2: 96, onOxygen: true, systolicBp: 120, diastolicBp: 70, pulse: 88, temperatureTenths: 371, consciousness: "ALERT" };
const entryBody = (minutesAgo, over = {}) => ({ observedAt: ago(minutesAgo), ...VITALS, ...over });
const post = (who, admissionId, body, headers = key()) => who.browser.post(`${IP}/admissions/${admissionId}/icu-entries`, body, headers);
const okPost = async (who, admissionId, body) => {
  const res = await post(who, admissionId, body);
  if (res.status !== 201) throw new Error(`icu entry -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.entry;
};
const device = (who, admissionId, over = {}) =>
  who.browser.post(`${IP}/admissions/${admissionId}/devices`, { kind: "VENTILATOR", detail: "ENDOTRACHEAL_TUBE", side: null, insertedAt: ago(30), insertedWhere: "THIS_UNIT", insertedByStaffId: x.icuA.nurse.staffId, note: null, ...over }, key());
const flowsheet = (who, id, q = "") => who.browser.get(`${IP}/admissions/${id}/icu${q}`);
describe("recording an hourly entry", () => {
  it("writes the observation, the ICU row and the intake and output lines together, with MAP and the GCS total computed", async () => {
    const { admission } = await x.icuPatient();
    const entry = await okPost(
      x.icuA.nurse,
      admission.id,
      entryBody(10, {
        cvpCmH2o: 8,
        gcsEye: 3,
        gcsVerbal: "T",
        gcsMotor: 5,
        pupilLeftMm: 3,
        pupilLeftReaction: "BRISK",
        pupilRightMm: 4,
        pupilRightReaction: "SLUGGISH",
        rass: -2,
        fio2: 40,
        glucoseMgDl: 142,
        infusions: ["Noradrenaline 6 mL/h"],
        fluids: [{ direction: "IN", route: "IV", volumeMl: 500, note: null }, { direction: "OUT", route: "URINE", volumeMl: 60, note: null }],
        note: "Settled",
      }),
    );
    expect(entry).toMatchObject({
      meanArterialPressure: 87,
      cvpCmH2o: 8,
      gcs: { eye: 3, verbal: "T", motor: 5, total: 9, intubated: true, text: "9T" },
      pupils: { leftMm: 3, leftReaction: "BRISK", rightMm: 4, rightReaction: "SLUGGISH" },
      rass: -2,
      vent: { mode: null, fio2: 40 },
      glucoseMgDl: 142,
      infusions: ["Noradrenaline 6 mL/h"],
      note: "Settled",
      status: "ACTIVE",
      score: { calculated: true, recorded: 7 },
    });
    expect(entry.fluids.map((f) => [f.direction, f.volumeMl])).toEqual([["IN", 500], ["OUT", 60]]);
    // One vitals store: the observation is in the ward's list with its score, the lines in the intake and output.
    const obs = await x.icuA.nurse.browser.get(`${IP}/admissions/${admission.id}/observations`);
    expect(obs.body.observations.map((o) => o.id)).toContain(entry.id);
    const [db] = await rows("SELECT i.mean_arterial_pressure AS map, i.gcs_total AS gcs, i.gcs_verbal_t AS t, o.icu_entry, (SELECT count(*)::int FROM ip_fluid_entry f WHERE f.admission_id = o.admission_id AND f.observed_at = o.observed_at) AS fluids FROM ip_observation o JOIN ip_icu_observation i ON i.id = o.id WHERE o.id = $1", [entry.id]);
    expect(db).toMatchObject({ map: 87, gcs: 9, t: true, icu_entry: true, fluids: 2 });
  });

  it("takes an entry with ICU measures or intake and output only (no vitals), and refuses one with nothing", async () => {
    const { admission } = await x.icuPatient();
    const onlyIcu = await okPost(x.icuA.nurse, admission.id, { observedAt: ago(5), rass: 0, glucoseMgDl: 110 });
    expect(onlyIcu).toMatchObject({ respiratoryRate: null, meanArterialPressure: null, rass: 0, score: { calculated: false, recorded: 0 } });
    const onlyFluid = await okPost(x.icuA.nurse, admission.id, { observedAt: ago(4), fluids: [{ direction: "IN", route: "ORAL", volumeMl: 100, note: null }] });
    expect(onlyFluid.fluids).toHaveLength(1);
    expect((await post(x.icuA.nurse, admission.id, { observedAt: ago(3) })).status).toBe(422);
  });

  it("refuses a typed MAP or GCS total, GCS given in part, a setting without its mode, and a diastolic above the systolic (422)", async () => {
    const { admission } = await x.icuPatient();
    expect((await post(x.icuA.nurse, admission.id, entryBody(5, { meanArterialPressure: 80 }))).status).toBe(422);
    expect((await post(x.icuA.nurse, admission.id, entryBody(5, { gcsTotal: 9 }))).status).toBe(422);
    expect((await post(x.icuA.nurse, admission.id, entryBody(5, { gcsEye: 3, gcsMotor: 5 }))).status).toBe(422);
    expect((await post(x.icuA.nurse, admission.id, entryBody(5, { peep: 5 }))).status).toBe(422);
    expect((await post(x.icuA.nurse, admission.id, entryBody(5, { systolicBp: 100, diastolicBp: 100 }))).status).toBe(422);
    expect((await post(x.icuA.nurse, admission.id, entryBody(5, { gcsEye: 5, gcsVerbal: 3, gcsMotor: 5 }))).status).toBe(422);
  });

  it("refuses an entry for a patient on a ward bed (409 icu_chart_not_icu_bed), in the API and in the database", async () => {
    const { admission } = await x.ward();
    const wardNurse = x.w.nurseA; // holds inpatient.icu.chart.record for ward A
    const res = await post(wardNurse, admission.id, entryBody(5));
    expect([res.status, res.body.code]).toEqual([409, "icu_chart_not_icu_bed"]);
    // The database: an ordinary observation flagged as an ICU entry plus its ICU row is refused by HIS31 on a ward bed.
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [wardNurse.user.id]);
      const [{ scale }] = (await app.query("SELECT id AS scale FROM ews_scale_version ORDER BY version DESC LIMIT 1")).rows;
      const [{ staff }] = (await app.query("SELECT staff_id AS staff FROM app_user WHERE id = $1", [wardNurse.user.id])).rows;
      const [a] = (await app.query("SELECT encounter_id, patient_id FROM admission WHERE id = $1", [admission.id])).rows;
      const o = await app.query(
        "INSERT INTO ip_observation (admission_id, encounter_id, patient_id, observed_at, recorded_by_staff_id, pulse, scale_version_id, score_calculated, icu_entry) VALUES ($1, $2, $3, now() - interval '5 minutes', $4, 80, $5, false, true) RETURNING id",
        [admission.id, a.encounter_id, a.patient_id, staff, scale],
      );
      let code = null;
      await app.query("SAVEPOINT s");
      try {
        await app.query("INSERT INTO ip_icu_observation (id, admission_id, patient_id, observed_at, rass) SELECT id, admission_id, patient_id, observed_at, 0 FROM ip_observation WHERE id = $1", [o.rows[0].id]);
      } catch (e) {
        code = e.code;
      }
      expect(code).toBe("HIS31");
    } finally {
      await app.query("ROLLBACK").catch(() => {});
    }
  });

  it("needs a ventilator in place for an invasive mode (409 no_ventilator_episode); NIV and FiO2 alone do not", async () => {
    const { admission } = await x.icuPatient();
    const noVent = await post(x.icuA.nurse, admission.id, entryBody(10, { ventMode: "SIMV", fio2: 50, peep: 5, setRate: 12, tidalVolumeMl: 450, peakPressure: 24 }));
    expect([noVent.status, noVent.body.code]).toEqual([409, "no_ventilator_episode"]);
    expect((await post(x.icuA.nurse, admission.id, entryBody(10, { ventMode: "NIV", fio2: 50, peep: 5 }))).status).toBe(201);
    expect((await post(x.icuA.nurse, admission.id, entryBody(9, { fio2: 35 }))).status).toBe(201);
    expect((await device(x.icuA.nurse, admission.id)).status).toBe(201);
    const withVent = await okPost(x.icuA.nurse, admission.id, entryBody(5, { ventMode: "SIMV", fio2: 50, peep: 5, setRate: 12, tidalVolumeMl: 450, peakPressure: 24 }));
    expect(withVent.vent).toEqual({ mode: "SIMV", fio2: 50, peep: 5, setRate: 12, tidalVolumeMl: 450, peakPressure: 24 });
  });

  it("applies the 2-hour back-entry rule of observations (422), the future and the time before arrival", async () => {
    const { admission } = await x.icuPatient();
    const old = await post(x.icuA.nurse, admission.id, entryBody(125));
    expect([old.status, old.body.code]).toEqual([422, "observation_too_old"]);
    const future = await post(x.icuA.nurse, admission.id, entryBody(-10));
    expect([future.status, future.body.code]).toEqual([422, "observation_in_future"]);
    expect((await post(x.icuA.nurse, admission.id, entryBody(119))).status).toBe(201);
  });

  it("replays the same Idempotency-Key without a second entry", async () => {
    const { admission } = await x.icuPatient();
    const k = key();
    const body = entryBody(5, { fluids: [{ direction: "IN", route: "IV", volumeMl: 250, note: null }] });
    const first = await post(x.icuA.nurse, admission.id, body, k);
    const again = await post(x.icuA.nurse, admission.id, body, k);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.entry.id).toBe(first.body.entry.id);
    expect((await rows("SELECT count(*)::int AS n FROM ip_icu_observation WHERE admission_id = $1", [admission.id]))[0].n).toBe(1);
    expect((await rows("SELECT count(*)::int AS n FROM ip_fluid_entry WHERE admission_id = $1", [admission.id]))[0].n).toBe(1);
  });
});

describe("who may chart", () => {
  it("lets the ICU doctor of the unit chart (an entry by the doctor), and keeps out another unit, a ward unit, the department doctor and the desk", async () => {
    const { admission } = await x.icuPatient();
    const entry = await okPost(x.icuA.doctor, admission.id, entryBody(5));
    expect(entry.recordedBy.staffId).toBe(x.icuA.doctor.staffId);
    expect((await post(x.icuB.nurse, admission.id, entryBody(5))).status).toBe(404);
    expect((await post(x.wardC.nurse, admission.id, entryBody(5))).status).toBe(404);
    expect((await post(x.w.doctor, admission.id, entryBody(5))).status).toBe(403);
    expect((await post(x.w.desk, admission.id, entryBody(5))).status).toBe(403);
    expect((await flowsheet(x.icuB.nurse, admission.id)).status).toBe(404);
  });

  it("refuses a chart entry after the patient leaves the ICU, but keeps the history readable", async () => {
    const { admission } = await x.icuPatient();
    const entry = await okPost(x.icuA.nurse, admission.id, entryBody(10));
    await x.moveTo(admission, x.wardC, x.wardC.beds[0], x.wardC.nurse, "GENERAL");
    const res = await post(x.wardC.nurse, admission.id, entryBody(5));
    expect([res.status, res.body.code]).toEqual([409, "icu_chart_not_icu_bed"]);
    expect((await post(x.icuA.doctor, admission.id, entryBody(5))).status).toBe(404); // out of the ICU doctor's scope at once
    const sheet = await flowsheet(x.wardC.nurse, admission.id);
    expect(sheet.status).toBe(200);
    expect(sheet.body).toMatchObject({ inIcuBed: false, hasEntries: true, unit: null, youCan: { record: false } });
    expect(sheet.body.entries.map((e) => e.id)).toEqual([entry.id]);
  });
});

describe("entered in error", () => {
  it("marks the observation, the ICU row and the intake and output lines together, once", async () => {
    const { admission } = await x.icuPatient();
    const entry = await okPost(x.icuA.nurse, admission.id, entryBody(10, { rass: 1, fluids: [{ direction: "IN", route: "IV", volumeMl: 500, note: null }, { direction: "OUT", route: "URINE", volumeMl: 80, note: null }] }));
    const stale = await x.icuA.nurse.browser.post(`${IP}/icu-entries/${entry.id}/entered-in-error`, { version: entry.version + 3, reason: "Wrong patient charted" });
    expect(stale.status).toBe(409);
    const res = await x.icuA.nurse.browser.post(`${IP}/icu-entries/${entry.id}/entered-in-error`, { version: entry.version, reason: "Wrong patient charted" });
    expect(res.status).toBe(200);
    expect(res.body.entry).toMatchObject({ status: "ENTERED_IN_ERROR", enteredInError: { reason: "Wrong patient charted" } });
    expect(res.body.entry.fluids.map((f) => f.status)).toEqual(["ENTERED_IN_ERROR", "ENTERED_IN_ERROR"]);
    const [db] = await rows("SELECT o.status AS obs, i.status AS icu, (SELECT count(*)::int FROM ip_fluid_entry f WHERE f.admission_id = o.admission_id AND f.status = 'ACTIVE') AS active_fluids FROM ip_observation o JOIN ip_icu_observation i ON i.id = o.id WHERE o.id = $1", [entry.id]);
    expect(db).toEqual({ obs: "ENTERED_IN_ERROR", icu: "ENTERED_IN_ERROR", active_fluids: 0 });
    const again = await x.icuA.nurse.browser.post(`${IP}/icu-entries/${entry.id}/entered-in-error`, { version: res.body.entry.version, reason: "Wrong patient charted" });
    expect([again.status, again.body.code]).toEqual([409, "entry_in_error"]);
  });

  it("refuses another unit's nurse and an ordinary observation's id (404), and the database refuses an ICU row left active", async () => {
    const { admission } = await x.icuPatient();
    const entry = await okPost(x.icuA.nurse, admission.id, entryBody(10));
    expect((await x.icuB.nurse.browser.post(`${IP}/icu-entries/${entry.id}/entered-in-error`, { version: entry.version, reason: "Not mine to change" })).status).toBe(404);
    const plain = await x.icuA.nurse.browser.post(`${IP}/admissions/${admission.id}/observations`, { observedAt: ago(8), pulse: 80, ...{} }, key());
    expect(plain.status).toBe(201);
    expect((await x.icuA.nurse.browser.post(`${IP}/icu-entries/${plain.body.observation.id}/entered-in-error`, { version: 0, reason: "Wrong kind of entry" })).status).toBe(404);
    // Only the observation marked: the commit is refused (the ICU row would stay active).
    await app.query("BEGIN");
    let code = null;
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [x.icuA.nurse.user.id]);
      await app.query("UPDATE ip_observation SET status = 'ENTERED_IN_ERROR', error_reason = 'half done', version = version + 1 WHERE id = $1", [entry.id]);
      await app.query("SET CONSTRAINTS ALL IMMEDIATE");
    } catch (e) {
      code = e.code;
    } finally {
      await app.query("ROLLBACK").catch(() => {});
    }
    expect(code).toBe("HIS31");
  });
});

describe("the flowsheet and the hourly rule", () => {
  it("lists the last 24 hours, says whether earlier entries exist, and moves the window with `to`", async () => {
    const { admission } = await x.icuPatient({ hours: 30 });
    const recent = await okPost(x.icuA.nurse, admission.id, entryBody(30));
    await ownerExec("SELECT 1");
    // An entry from 26 hours ago, planted as the owner (the back-entry rule forbids it through the API).
    const [o] = await rows("SELECT * FROM ip_observation WHERE id = $1", [recent.id]);
    await ownerExec("ALTER TABLE ip_observation DISABLE TRIGGER ip_observation_guard");
    await ownerExec("ALTER TABLE ip_observation DISABLE TRIGGER ip_observation_icu_pair");
    await ownerExec("ALTER TABLE ip_icu_observation DISABLE TRIGGER ip_icu_observation_guard");
    try {
      const old = await rows(
        "INSERT INTO ip_observation (admission_id, encounter_id, patient_id, observed_at, recorded_by_staff_id, pulse, scale_version_id, score_calculated, icu_entry, created_by_id) VALUES ($1,$2,$3, now() - interval '26 hours', $4, 90, $5, false, true, $6) RETURNING id",
        [admission.id, o.encounter_id, o.patient_id, o.recorded_by_staff_id, o.scale_version_id, o.created_by_id],
      );
      await ownerExec("INSERT INTO ip_icu_observation (id, admission_id, patient_id, observed_at, rass, created_by_id) SELECT $1, $2, $3, observed_at, 0, $4 FROM ip_observation WHERE id = $1", [old[0].id, admission.id, o.patient_id, o.created_by_id]);
      const sheet = await flowsheet(x.icuA.nurse, admission.id);
      expect(sheet.status).toBe(200);
      expect(sheet.body.entries.map((e) => e.id)).toEqual([recent.id]);
      expect(sheet.body).toMatchObject({ inIcuBed: true, hasEntries: true, hasEarlier: true, unit: { name: x.icuA.unit.name ?? sheet.body.unit.name } });
      expect(sheet.body.scale).toMatchObject({ provisional: true });
      expect(sheet.body.youCan).toEqual({ record: true });
      const before = await flowsheet(x.icuA.nurse, admission.id, `?to=${encodeURIComponent(sheet.body.from)}`);
      expect(before.body.entries.map((e) => e.id)).toEqual([old[0].id]);
      expect(before.body.hasEarlier).toBe(false);
    } finally {
      await ownerExec("ALTER TABLE ip_icu_observation ENABLE TRIGGER ip_icu_observation_guard");
      await ownerExec("ALTER TABLE ip_observation ENABLE TRIGGER ip_observation_icu_pair");
      await ownerExec("ALTER TABLE ip_observation ENABLE TRIGGER ip_observation_guard");
    }
  });

  it("is overdue at 75 minutes since the last entry (60 plus 15 grace) and not at 70, measured from the arrival in the unit when there is no entry", async () => {
    const { admission } = await x.icuPatient({ hours: 5 }); // arrived in the unit 5 hours ago
    const none = await flowsheet(x.icuA.nurse, admission.id);
    expect(none.body.hourly).toMatchObject({ overdue: true, lastEntryAt: null });
    const a = await okPost(x.icuA.nurse, admission.id, entryBody(100)); // 100 minutes ago: due 40 minutes ago
    const late = await flowsheet(x.icuA.nurse, admission.id);
    expect(late.body.hourly.overdue).toBe(true);
    expect(new Date(late.body.hourly.overdueSince).getTime()).toBe(new Date(a.observedAt).getTime() + 60 * 60_000);
    await okPost(x.icuA.nurse, admission.id, entryBody(70)); // 70 minutes ago: inside the grace
    expect((await flowsheet(x.icuA.nurse, admission.id)).body.hourly).toMatchObject({ overdue: false, overdueSince: null });
    await okPost(x.icuA.nurse, admission.id, entryBody(2));
    expect((await flowsheet(x.icuA.nurse, admission.id)).body.hourly.overdue).toBe(false);
  });

  it("writes an ACCESS row when the flowsheet is opened", async () => {
    const { admission } = await x.icuPatient();
    const before = (await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [admission.id]))[0].n;
    await flowsheet(x.icuA.nurse, admission.id);
    const after = (await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [admission.id]))[0].n;
    expect(after).toBe(before + 1);
    expect((await flowsheet(x.icuA.nurse, admission.id, "?to=2020-01-01T00:00:00Z")).status).toBe(422); // not further back than 14 days
  });
});

describe("the database refuses what the API refuses (HIS31)", () => {
  it("refuses a wrong MAP or GCS total, and a ventilator mode with no ventilator, in raw SQL as his_app", async () => {
    const { admission } = await x.icuPatient();
    const [a] = await rows("SELECT encounter_id::text AS encounter_id, patient_id::text AS patient_id FROM admission WHERE id = $1", [admission.id]);
    const [{ scale }] = await rows("SELECT id::text AS scale FROM ews_scale_version ORDER BY version DESC LIMIT 1");
    const staff = x.icuA.nurse.staffId;
    const attempt = async (icuColumns, icuValues) => {
      await app.query("BEGIN");
      try {
        await app.query("SELECT set_config('app.user_id', $1, true)", [x.icuA.nurse.user.id]);
        const o = (
          await app.query(
            "INSERT INTO ip_observation (admission_id, encounter_id, patient_id, observed_at, recorded_by_staff_id, systolic_bp, diastolic_bp, scale_version_id, score_calculated, icu_entry) VALUES ($1,$2,$3, now() - interval '5 minutes', $4, 120, 70, $5, false, true) RETURNING id",
            [admission.id, a.encounter_id, a.patient_id, staff, scale],
          )
        ).rows[0];
        await app.query(`INSERT INTO ip_icu_observation (id, admission_id, patient_id, observed_at, ${icuColumns}) SELECT id, admission_id, patient_id, observed_at, ${icuValues} FROM ip_observation WHERE id = $1`, [o.id]);
        await app.query("SET CONSTRAINTS ALL IMMEDIATE");
        return null;
      } catch (e) {
        return `${e.code} ${e.message}`;
      } finally {
        await app.query("ROLLBACK").catch(() => {});
      }
    };
    expect(await attempt("mean_arterial_pressure, rass", "99, 0")).toMatch(/^HIS31 the mean/); // MAP is 87
    expect(await attempt("mean_arterial_pressure, gcs_eye, gcs_verbal, gcs_motor, gcs_total", "87, 3, 3, 5, 12")).toMatch(/^HIS31 the Glasgow/); // the total is 11
    expect(await attempt("mean_arterial_pressure, vent_mode", "87, 'VC'")).toMatch(/^HIS31 a ventilator/);
    expect(await attempt("mean_arterial_pressure, gcs_eye, gcs_verbal, gcs_motor, gcs_total", "87, 3, 3, 5, 11")).toBeNull(); // the same row, right
    expect(await attempt("mean_arterial_pressure, gcs_eye", "87, 3")).toMatch(/^23514/); // GCS in part: a CHECK
  });
});

describe("hasEarlier stops at the 14-day limit (F2)", () => {
  it("is true while the window before still lies inside 14 days, and false when the button would lead to a 422", async () => {
    const { admission } = await x.icuPatient();
    const entry = await okPost(x.icuA.nurse, admission.id, entryBody(10));
    // The entry is moved 15 days back as the owner, both rows together, with their guards off (the API never allows it).
    const old = new Date(Date.now() - 15 * 24 * 3_600_000).toISOString();
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await c.query("ALTER TABLE ip_observation DISABLE TRIGGER ip_observation_guard");
      await c.query("ALTER TABLE ip_icu_observation DISABLE TRIGGER ip_icu_observation_guard");
      await c.query("UPDATE ip_observation SET observed_at = $2 WHERE id = $1", [entry.id, old]);
      await c.query("UPDATE ip_icu_observation SET observed_at = $2 WHERE id = $1", [entry.id, old]);
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
      await c.query("ALTER TABLE ip_icu_observation ENABLE TRIGGER ip_icu_observation_guard");
      await c.query("ALTER TABLE ip_observation ENABLE TRIGGER ip_observation_guard");
      await c.query("COMMIT");
    } finally {
      await c.end();
    }
    const at = (daysAgo) => `?to=${encodeURIComponent(new Date(Date.now() - daysAgo * 24 * 3_600_000).toISOString())}`;
    const near = await flowsheet(x.icuA.nurse, admission.id, at(10)); // the window ends 10 days ago: the one before ends 11 days ago, allowed
    expect([near.status, near.body.hasEarlier]).toEqual([200, true]);
    const far = await flowsheet(x.icuA.nurse, admission.id, at(13.5)); // the window before would end 14.5 days ago: past the limit
    expect([far.status, far.body.hasEarlier]).toEqual([200, false]);
  });
});
