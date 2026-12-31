// Regression tests for the slice 23 (ICU) probe findings, each failing before its fix:
//   ICU-1  a doctor of another department could insert, remove or enter in error a device episode in raw SQL (HIS31 now)
//   ICU-2  a bed move inside the same ICU unit reset the hourly clock and the days in the unit
//   ICU-3  "Mark as entered in error" on the ward's observation list for an ICU entry's observation was a 500 (a 404 now; the view says icuEntry)
//   ICU-4  a ventilator mode is checked against the ventilator in place AT the entry's time, not now
//   ICU-5  an icu_doctor grant on a ward unit (the database refuses it; the API side is in platform/admin/icu-doctor-unit.test.js)
//   ICU-6  two ventilator episodes (or catheters) overlapping in time
//   ICU-7  the default device-days report dropped an ICU unit deactivated after the month
// Each test uses its own patients; nothing here depends on what other files leave in the shared database.
import { readFileSync } from "node:fs";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { withJobTx } from "#platform/jobs/index.js";
import { setSetting, SETTING_KEYS } from "#platform/settings/index.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { deviceOp, icuPatientSince, newIcuUnit, plant, T } from "#test/icu-census-fixtures.js";
import { IP, icuWorld, key } from "#test/icu-chart-fixtures.js";
import { takeCensus } from "#modules/inpatient/features/census/census.engine.js";

let ctx;
let x;
let app;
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
const ago = (minutesAgo) => {
  ctx.clock.set(new Date());
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
};
const VITALS = { respiratoryRate: 18, spo2: 96, onOxygen: true, systolicBp: 120, diastolicBp: 70, pulse: 88, temperatureTenths: 371, consciousness: "ALERT" };
const entryBody = (minutesAgo, over = {}) => ({ observedAt: ago(minutesAgo), ...VITALS, ...over });
const postEntry = (who, admissionId, body) => who.browser.post(`${IP}/admissions/${admissionId}/icu-entries`, body, key());
const okPost = async (who, admissionId, body) => {
  const res = await postEntry(who, admissionId, body);
  if (res.status !== 201) throw new Error(`icu entry -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.entry;
};
const device = (who, admissionId, over = {}) =>
  who.browser.post(`${IP}/admissions/${admissionId}/devices`, { kind: "VENTILATOR", detail: "ENDOTRACHEAL_TUBE", side: null, insertedAt: ago(30), insertedWhere: "THIS_UNIT", insertedByStaffId: x.icuA.nurse.staffId, note: null, ...over }, key());
async function rawAs(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn();
    return "accepted";
  } catch (e) {
    return `${e.code} ${e.message}`;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}

describe("ICU-1: devices in raw SQL", () => {
  it("a doctor of ANOTHER department cannot insert or remove a device episode of this admission as his_app (HIS31)", async () => {
    const { admission } = await x.ward();
    const stranger = x.w.stranger;
    const cath = { kind: "URINARY_CATHETER", detail: "URETHRAL", insertedWhere: "WARD", insertedByStaffId: stranger.staffId };
    expect((await device(stranger, admission.id, cath)).status).toBe(404);
    const [a] = await rows("SELECT patient_id::text AS p FROM admission WHERE id = $1", [admission.id]);
    const insert = await rawAs(stranger.userId, () =>
      app.query(
        "INSERT INTO ip_device_episode (admission_id, patient_id, kind, detail, inserted_at, inserted_where, inserted_by_staff_id, recorded_by_staff_id) VALUES ($1, $2, 'URINARY_CATHETER', 'URETHRAL', now() - interval '1 hour', 'WARD', $3, $3)",
        [admission.id, a.p, stranger.staffId],
      ),
    );
    expect(insert).toMatch(/^HIS31/);
    const mine = await device(x.w.nurseA, admission.id, { ...cath, insertedByStaffId: x.icuA.nurse.staffId });
    expect(mine.status).toBe(201);
    const removal = await rawAs(stranger.userId, () =>
      app.query("UPDATE ip_device_episode SET status = 'REMOVED', removed_at = now(), removal_reason = 'NO_LONGER_NEEDED', removed_by_staff_id = $2, version = version + 1 WHERE id = $1", [mine.body.device.id, stranger.staffId]),
    );
    expect(removal).toMatch(/^HIS31/);
    const entered = await rawAs(stranger.userId, () =>
      app.query("UPDATE ip_device_episode SET status = 'ENTERED_IN_ERROR', error_reason = 'Wrong', version = version + 1 WHERE id = $1", [mine.body.device.id]),
    );
    expect(entered).toMatch(/^HIS31/);
  });
});

describe("ICU-2: the hourly clock and a bed move inside the unit", () => {
  it("moving the patient to another bed of the SAME ICU unit does not reset the hourly due time or the days in the unit", async () => {
    const { admission } = await x.icuPatient({ hours: 5 });
    await okPost(x.icuA.nurse, admission.id, { observedAt: ago(100), ...VITALS });
    const before = await x.icuA.nurse.browser.get(`${IP}/icu/board?unitId=${x.icuA.unit.id}`);
    const b0 = before.body.beds.find((b) => b.patient?.admissionId === admission.id).patient;
    expect(b0.hourly.overdue).toBe(true);
    ago(0);
    await x.moveTo(admission, x.icuA, x.icuA.beds[29], x.icuA.nurse, "ICU");
    const after = await x.icuA.nurse.browser.get(`${IP}/icu/board?unitId=${x.icuA.unit.id}`);
    const b1 = after.body.beds.find((b) => b.patient?.admissionId === admission.id).patient;
    expect(b1.hourly.overdue).toBe(true);
    expect(b1.daysInUnit).toBe(b0.daysInUnit);
    const sheet = await x.icuA.nurse.browser.get(`${IP}/admissions/${admission.id}/icu`);
    expect(sheet.body.hourly.overdue).toBe(true);
  });
});

describe("ICU-3: entered in error through the ward's observation list", () => {
  it("an ICU entry's observation is refused there (404), never a 500, and the ICU tab's action still marks all of it", async () => {
    const { admission } = await x.icuPatient();
    const entry = await okPost(x.icuA.nurse, admission.id, entryBody(10, { rass: 0, fluids: [{ direction: "IN", route: "IV", volumeMl: 100, note: null }] }));
    const res = await x.icuA.nurse.browser.post(`${IP}/observations/${entry.id}/entered-in-error`, { version: entry.version, reason: "Wrong patient" });
    expect(res.status).toBe(404);
    const [s] = await rows("SELECT o.status AS obs, i.status AS icu FROM ip_observation o JOIN ip_icu_observation i ON i.id = o.id WHERE o.id = $1", [entry.id]);
    expect(s).toEqual({ obs: "ACTIVE", icu: "ACTIVE" });
    const list = await x.icuA.nurse.browser.get(`${IP}/admissions/${admission.id}/observations`);
    expect(list.body.observations.find((o) => o.id === entry.id).icuEntry).toBe(true);
    const ok = await x.icuA.nurse.browser.post(`${IP}/icu-entries/${entry.id}/entered-in-error`, { version: entry.version, reason: "Wrong patient" });
    expect(ok.status).toBe(200);
  });
});

describe("ICU-4: a ventilator mode needs a ventilator AT the entry's time", () => {
  it("refuses an entry charting volume control at a time before the ventilator was put in", async () => {
    const { admission } = await x.icuPatient({ hours: 5 });
    expect((await device(x.icuA.nurse, admission.id, { insertedAt: ago(20) })).status).toBe(201);
    const res = await postEntry(x.icuA.nurse, admission.id, entryBody(90, { ventMode: "VC", fio2: 50, peep: 5 }));
    expect([res.status, res.body.code]).toEqual([409, "no_ventilator_episode"]);
  });

  it("accepts a late entry charting volume control for an hour when the ventilator was in place, after it was removed", async () => {
    const { admission } = await x.icuPatient({ hours: 5 });
    const d = await device(x.icuA.nurse, admission.id, { insertedAt: ago(180) });
    expect(d.status).toBe(201);
    const rm = await x.icuA.nurse.browser.post(`${IP}/devices/${d.body.device.id}/remove`, { version: d.body.device.version, removedAt: ago(20), reason: "NO_LONGER_NEEDED", reasonNote: null });
    expect(rm.status).toBe(200);
    expect((await postEntry(x.icuA.nurse, admission.id, entryBody(60, { ventMode: "VC", fio2: 50, peep: 5 }))).status).toBe(201);
  });
});

describe("ICU-5: an icu_doctor grant on a ward unit", () => {
  it("cannot be made at all (the user_role trigger, HIS31), so it opens nothing", async () => {
    await expect(loginAs(ctx, { roles: ["icu_doctor"], unitId: x.w.wardA.id, departmentId: x.w.otherDepartment.id })).rejects.toThrow();
  });
});

describe("ICU-6: two devices of one kind at once over time", () => {
  it("refuses a back-entered ventilator whose time overlaps another ventilator episode of the admission", async () => {
    const { admission } = await x.icuPatient({ hours: 30 });
    const first = await device(x.icuA.nurse, admission.id, { insertedAt: ago(20 * 60) });
    expect(first.status).toBe(201);
    const rm = await x.icuA.nurse.browser.post(`${IP}/devices/${first.body.device.id}/remove`, { version: first.body.device.version, removedAt: ago(60), reason: "NO_LONGER_NEEDED", reasonNote: null });
    expect(rm.status).toBe(200);
    const second = await device(x.icuA.nurse, admission.id, { insertedAt: ago(10 * 60) });
    expect([second.status, second.body.code]).toEqual([409, "device_already_active"]);
    // After the removal it is fine (no overlap).
    expect((await device(x.icuA.nurse, admission.id, { insertedAt: ago(30) })).status).toBe(201);
  });
});

describe("ICU-7: device days of an ICU unit closed later", () => {
  it("the default (ICU units) report of a month still lists an ICU unit that had census days that month and was deactivated afterwards", async () => {
    await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, "2026-01-01"));
    const u = await newIcuUnit(ctx, x.w, { beds: 2 });
    const p = await icuPatientSince(ctx, x, u, T("2026-08-18"));
    await plant([deviceOp(p.admission, u.nurse, "VENTILATOR", { insertedAt: T("2026-08-19") })]);
    await takeCensus({ date: "2026-08-20", triggeredBy: "SCHEDULER", runTx: (fn, opts) => withJobTx(ctx.prisma, fn, opts), log: pino({ level: "silent" }) });
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await c.query("ALTER TABLE unit DISABLE TRIGGER unit_setup_guard");
      await c.query("UPDATE unit SET active = false WHERE id = $1", [u.unit.id]);
      await c.query("ALTER TABLE unit ENABLE TRIGGER unit_setup_guard");
      await c.query("COMMIT");
    } finally {
      await c.end();
    }
    const su = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const all = await su.browser.get(`${IP}/device-days?month=2026-08&scope=ALL`);
    expect(all.body.units.find((r) => r.unit.id === u.unit.id)?.totals).toMatchObject({ patientDays: 1, ventilatorDays: 1 });
    const icu = await su.browser.get(`${IP}/device-days?month=2026-08`);
    expect(icu.body.units.find((r) => r.unit.id === u.unit.id)?.totals).toMatchObject({ patientDays: 1, ventilatorDays: 1 });
  });
});

// ---- Verifier findings V1-V4
const HIGH_SCORE = { respiratoryRate: 30, spo2: 88, onOxygen: true, systolicBp: 85, diastolicBp: 50, pulse: 135, temperatureTenths: 395, consciousness: "VOICE" };
const catheter = (who, admissionId, over = {}) => device(who, admissionId, { kind: "URINARY_CATHETER", detail: "URETHRAL", ...over });

describe("V1: the doctor's review of a Medium or High score charted in an ICU entry", () => {
  const icuHigh = async () => {
    const { admission } = await x.icuPatient();
    const res = await x.icuA.nurse.browser.post(`${IP}/admissions/${admission.id}/icu-entries`, { observedAt: ago(10), ...HIGH_SCORE }, key());
    expect(res.status).toBe(201);
    return { admission, entry: res.body.entry };
  };
  it("the department doctor sees Review and records it", async () => {
    const { admission, entry } = await icuHigh();
    const list = await x.w.doctor.browser.get(`${IP}/admissions/${admission.id}/observations`);
    const o = list.body.observations.find((r) => r.id === entry.id);
    expect(o.score.band).toBe("HIGH");
    expect(o.canReview).toBe(true);
    expect((await x.w.doctor.browser.post(`${IP}/observations/${entry.id}/review`, { note: "Seen, fluids started" })).status).toBe(201);
  });
  it("the ICU doctor of the unit records it", async () => {
    const { entry } = await icuHigh();
    expect((await x.icuA.doctor.browser.post(`${IP}/observations/${entry.id}/review`, { note: "Seen, fluids started" })).status).toBe(201);
  });
});

describe("V2: a late record of an earlier catheter that ended before a later recorded one began", () => {
  it("is accepted, and its removal recorded; a removal covering the later one's start is refused", async () => {
    const { admission } = await x.icuPatient({ hours: 30 });
    const later = await catheter(x.icuA.nurse, admission.id, { insertedAt: ago(20 * 60) });
    expect(later.status).toBe(201);
    const rm = await x.icuA.nurse.browser.post(`${IP}/devices/${later.body.device.id}/remove`, { version: later.body.device.version, removedAt: ago(10 * 60), reason: "NO_LONGER_NEEDED", reasonNote: null });
    expect(rm.status).toBe(200);
    const earlier = await catheter(x.icuA.nurse, admission.id, { insertedAt: ago(28 * 60) });
    expect([earlier.status, earlier.body.code]).toEqual([201, undefined]);
    const tooLate = await x.icuA.nurse.browser.post(`${IP}/devices/${earlier.body.device.id}/remove`, { version: earlier.body.device.version, removedAt: ago(15 * 60), reason: "NO_LONGER_NEEDED", reasonNote: null });
    expect([tooLate.status, tooLate.body.code]).toEqual([409, "device_already_active"]);
    const out = await x.icuA.nurse.browser.post(`${IP}/devices/${earlier.body.device.id}/remove`, { version: earlier.body.device.version, removedAt: ago(24 * 60), reason: "NO_LONGER_NEEDED", reasonNote: null });
    expect(out.status).toBe(200);
  });
});

describe("V3: a doctor of another department who is also the medical superintendent", () => {
  it("is refused a device on this department's admission with a 404, not a 500, and is not offered Record", async () => {
    const { admission } = await x.ward();
    const msDoctor = await loginAs(ctx, { roles: ["doctor", "medical_superintendent"], departmentId: x.w.otherDepartment.id });
    const panel = await msDoctor.browser.get(`${IP}/admissions/${admission.id}/devices`);
    const res = await device(msDoctor, admission.id, { insertedWhere: "WARD" });
    expect(res.status).toBe(404);
    expect(panel.body.youCan.record).toBe(false);
  });
});

describe("V4: the unit reader's lookups by primary key", () => {
  it("compare uuid to uuid, so no sequential scan of encounter, clinical_order_item or rad_booking per read", async () => {
    const sources = ["src/modules/lab/features/reports/reports.routes.js", "src/modules/radiology/features/reporting/reporting.routes.js"].map((p) => readFileSync(p, "utf8"));
    const queries = sources.flatMap((src) => [...src.matchAll(/encounterOf: async \(db, params\) => \(await db\.\$queryRaw`([^`]+)`/g)].map((m) => m[1]));
    expect(queries).toHaveLength(4);
    const c = await ownerClient();
    try {
      await c.query("SET enable_seqscan = off");
      for (const q of queries) {
        const sql = q.replace(/\$\{[^}]*\}/g, "'00000000-0000-4000-8000-000000000000'");
        const plan = (await c.query(`EXPLAIN ${sql}`)).rows.map((r) => r["QUERY PLAN"]).join("\n");
        expect(plan, sql).not.toMatch(/Seq Scan/);
      }
    } finally {
      await c.end();
    }
  });
});
