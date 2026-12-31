// Device episodes (slice 23, I3): ventilator, central line, urinary catheter. One active ventilator and catheter per admission (also under
// concurrent inserts), several central lines; the time rules at their edges; removal once, frozen after, entered in error; scope; the
// database refuses what the API refuses (HIS31); no DELETE.
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { IP, icuWorld, key } from "#test/icu-chart-fixtures.js";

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
const HOUR = 3_600_000;
/** The app's clock is frozen at the context's start: bring it to real time, then an instant `minutes` minutes before it. */
const ago = (minutes) => {
  ctx.clock.set(new Date());
  return new Date(Date.now() - minutes * 60_000).toISOString();
};
const VENT = { kind: "VENTILATOR", detail: "ENDOTRACHEAL_TUBE", side: null };
const LINE = { kind: "CENTRAL_LINE", detail: "INTERNAL_JUGULAR", side: "RIGHT" };
const CATH = { kind: "URINARY_CATHETER", detail: "URETHRAL", side: null };
const body = (shape, over = {}) => ({ ...shape, insertedAt: ago(30), insertedWhere: "THIS_UNIT", insertedByStaffId: x.icuA.nurse.staffId, note: null, ...over });
const insert = (who, admissionId, b, headers = key()) => who.browser.post(`${IP}/admissions/${admissionId}/devices`, b, headers);
const okInsert = async (who, admissionId, b) => {
  const res = await insert(who, admissionId, b);
  if (res.status !== 201) throw new Error(`device -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.device;
};
const remove = (who, d, over = {}) => who.browser.post(`${IP}/devices/${d.id}/remove`, { version: d.version, removedAt: ago(5), reason: "NO_LONGER_NEEDED", reasonNote: null, ...over });
const inError = (who, d, reason = "Put on the wrong patient") => who.browser.post(`${IP}/devices/${d.id}/entered-in-error`, { version: d.version, reason });
const list = (who, id) => who.browser.get(`${IP}/admissions/${id}/devices`);
async function rawAs(login, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [login.user.id]);
    await fn();
    return null;
  } catch (e) {
    return `${e.code} ${e.message}`;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}

describe("recording a device", () => {
  it("records each kind with its day number and label, and lists the ones in place first", async () => {
    const { admission } = await x.icuPatient();
    const vent = await okInsert(x.icuA.nurse, admission.id, body(VENT, { insertedAt: ago(26 * 60) , insertedWhere: "EMERGENCY", insertedByStaffId: null }));
    expect(vent).toMatchObject({ kind: "VENTILATOR", label: "Ventilator (endotracheal tube)", status: "IN_PLACE", lateRecord: false, removedAt: null, insertedBy: null, youCan: { remove: true, enteredInError: true } });
    expect(vent.dayNow).toBeGreaterThanOrEqual(1);
    const line = await okInsert(x.icuA.doctor, admission.id, body(LINE, { insertedByStaffId: x.icuA.doctor.staffId }));
    expect(line).toMatchObject({ label: "Central line (right internal jugular)", dayNow: 1, recordedBy: { staffId: x.icuA.doctor.staffId } });
    await okInsert(x.icuA.nurse, admission.id, body(CATH));
    const panel = await list(x.icuA.nurse, admission.id);
    expect(panel.status).toBe(200);
    expect(panel.body).toMatchObject({ admissionId: admission.id, youCan: { record: true }, unit: { id: x.icuA.unit.id } });
    expect(panel.body.devices.map((d) => d.kind).sort()).toEqual(["CENTRAL_LINE", "URINARY_CATHETER", "VENTILATOR"]);
  });

  it("takes a device on a ward patient (the ward nurse and the department doctor), and keeps others out (404, 403)", async () => {
    const { admission } = await x.ward();
    const staffOfUser = async (l) => (await rows("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [l.user?.id ?? l.userId]))[0].s;
    expect((await insert(x.w.nurseA, admission.id, body(CATH, { insertedByStaffId: await staffOfUser(x.w.nurseA) }))).status).toBe(201);
    const doctorStaff = await staffOfUser(x.w.doctor);
    expect((await insert(x.w.doctor, admission.id, body(LINE, { insertedByStaffId: doctorStaff }))).status).toBe(201);
    expect((await insert(x.w.nurseB, admission.id, body(LINE))).status).toBe(404); // another ward
    expect((await insert(x.w.stranger, admission.id, body(LINE))).status).toBe(404); // a doctor of another department
    expect((await insert(x.icuA.doctor, admission.id, body(LINE))).status).toBe(404); // the ICU doctor's patients are in an ICU bed only
    expect((await insert(x.w.desk, admission.id, body(LINE))).status).toBe(403);
    expect((await list(x.w.nurseB, admission.id)).status).toBe(404);
    // The department doctor's panel shows the devices and may record.
    const panel = await list(x.w.doctor, admission.id);
    expect(panel.body.devices).toHaveLength(2);
    expect(panel.body.youCan.record).toBe(true);
  });

  it("replays the same Idempotency-Key without a second episode", async () => {
    const { admission } = await x.icuPatient();
    const k = key();
    const b = body(CATH);
    const first = await insert(x.icuA.nurse, admission.id, b, k);
    const again = await insert(x.icuA.nurse, admission.id, b, k);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect((await rows("SELECT count(*)::int AS n FROM ip_device_episode WHERE admission_id = $1", [admission.id]))[0].n).toBe(1);
  });

  it("writes an ACCESS row when the devices panel is opened", async () => {
    const { admission } = await x.icuPatient();
    const count = async () => (await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [admission.id]))[0].n;
    const before = await count();
    await list(x.icuA.nurse, admission.id);
    expect(await count()).toBe(before + 1);
  });

  it("refuses what the contract refuses: a detail of another kind, a side on a catheter, no inserter in the unit (422)", async () => {
    const { admission } = await x.icuPatient();
    expect((await insert(x.icuA.nurse, admission.id, body({ kind: "VENTILATOR", detail: "FEMORAL", side: null }))).status).toBe(422);
    expect((await insert(x.icuA.nurse, admission.id, body({ ...CATH, side: "LEFT" }))).status).toBe(422);
    expect((await insert(x.icuA.nurse, admission.id, body(LINE, { side: null }))).status).toBe(422);
    expect((await insert(x.icuA.nurse, admission.id, body(LINE, { insertedByStaffId: null }))).status).toBe(422);
    expect((await insert(x.icuA.nurse, admission.id, { ...body(LINE), removedAt: ago(1) })).status).toBe(422); // strict
    expect((await insert(x.icuA.nurse, admission.id, body(LINE, { insertedByStaffId: "00000000-0000-4000-8000-000000000000" }))).status).toBe(422); // not a staff member
  });
});

describe("one ventilator and one catheter at a time", () => {
  it("refuses a second ventilator or catheter in place (409 device_already_active), allows several central lines, and a new one after removal", async () => {
    const { admission } = await x.icuPatient();
    const v = await okInsert(x.icuA.nurse, admission.id, body(VENT));
    const second = await insert(x.icuA.nurse, admission.id, body(VENT, { detail: "TRACHEOSTOMY" }));
    expect([second.status, second.body.code]).toEqual([409, "device_already_active"]);
    await okInsert(x.icuA.nurse, admission.id, body(CATH));
    expect((await insert(x.icuA.nurse, admission.id, body(CATH, { detail: "SUPRAPUBIC" }))).body.code).toBe("device_already_active");
    await okInsert(x.icuA.nurse, admission.id, body(LINE));
    await okInsert(x.icuA.nurse, admission.id, body(LINE, { detail: "FEMORAL", side: "LEFT" }));
    expect((await remove(x.icuA.nurse, v)).status).toBe(200);
    expect((await insert(x.icuA.nurse, admission.id, body(VENT, { detail: "TRACHEOSTOMY", insertedAt: ago(2) }))).status).toBe(201); // after the removal at 5 minutes ago
  });

  it("gives exactly one winner when two ventilators are inserted at once", async () => {
    const { admission } = await x.icuPatient();
    const results = await Promise.all([insert(x.icuA.nurse, admission.id, body(VENT)), insert(x.icuA.doctor, admission.id, body(VENT, { insertedByStaffId: x.icuA.doctor.staffId }))]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await rows("SELECT count(*)::int AS n FROM ip_device_episode WHERE admission_id = $1 AND status = 'IN_PLACE'", [admission.id]))[0].n).toBe(1);
  });

  it("is also held by the database: a second ventilator over the first is refused in raw SQL (the guard, HIS31; the unique index behind it)", async () => {
    const { admission } = await x.icuPatient();
    await okInsert(x.icuA.nurse, admission.id, body(VENT));
    const [a] = await rows("SELECT patient_id::text AS patient_id FROM admission WHERE id = $1", [admission.id]);
    const out = await rawAs(x.icuA.nurse, () =>
      app.query("INSERT INTO ip_device_episode (admission_id, patient_id, kind, detail, inserted_at, inserted_where, inserted_by_staff_id, recorded_by_staff_id) VALUES ($1,$2,'VENTILATOR','TRACHEOSTOMY', now() - interval '1 hour','THIS_UNIT',$3,$3)", [admission.id, a.patient_id, x.icuA.nurse.staffId]),
    );
    expect(out).toMatch(/^(HIS31|23505)/);
  });
});

describe("the time rules", () => {
  it("refuses an insertion in the future (more than a minute), and accepts one inside the minute", async () => {
    const { admission } = await x.icuPatient();
    const res = await insert(x.icuA.nurse, admission.id, body(CATH, { insertedAt: ago(-5) }));
    expect([res.status, res.body.code, res.body.reason]).toEqual([422, "device_time_invalid", "FUTURE"]);
    expect((await insert(x.icuA.nurse, admission.id, body(CATH, { insertedAt: ago(-0.5) }))).status).toBe(201);
  });

  it("refuses an insertion more than 48 hours before the admission unless outside the hospital or in the emergency", async () => {
    const { admission } = await x.icuPatient({ hours: 5 });
    const [{ started }] = await rows("SELECT started_at AS started FROM admission WHERE id = $1", [admission.id]);
    const at = (hoursBefore) => new Date(started.getTime() - hoursBefore * HOUR).toISOString();
    ctx.clock.set(new Date());
    const refused = await insert(x.icuA.nurse, admission.id, body(CATH, { insertedAt: at(49), note: "Recorded late" }));
    expect([refused.status, refused.body.reason]).toEqual([422, "BEFORE_ADMISSION"]);
    const outside = await insert(x.icuA.nurse, admission.id, body(CATH, { insertedAt: at(49), insertedWhere: "OUTSIDE_HOSPITAL", insertedByStaffId: null, note: "Put in at the referring hospital" }));
    expect(outside.status).toBe(201);
    expect(outside.body.device.lateRecord).toBe(true);
  });

  it("needs a note for a record made more than 48 hours after the insertion (422 device_late_note_required), not for one just inside", async () => {
    const { admission } = await x.icuPatient();
    const noNote = await insert(x.icuA.nurse, admission.id, body(LINE, { insertedAt: ago(49 * 60), insertedWhere: "OUTSIDE_HOSPITAL", insertedByStaffId: null }));
    expect([noNote.status, noNote.body.code]).toEqual([422, "device_late_note_required"]);
    const justInside = await insert(x.icuA.nurse, admission.id, body(LINE, { insertedAt: ago(47 * 60 + 59), insertedWhere: "OUTSIDE_HOSPITAL", insertedByStaffId: null }));
    expect([justInside.status, justInside.body.device.lateRecord]).toEqual([201, false]);
    const withNote = await insert(x.icuA.nurse, admission.id, body(LINE, { insertedAt: ago(49 * 60), insertedWhere: "OUTSIDE_HOSPITAL", insertedByStaffId: null, note: "Found on arrival, inserted two days ago" }));
    expect([withNote.status, withNote.body.device.lateRecord, withNote.body.device.note]).toEqual([201, true, "Found on arrival, inserted two days ago"]);
  });
});

describe("removal, frozen after, entered in error", () => {
  it("records the removal once, with its reason, and freezes the row (409 device_frozen)", async () => {
    const { admission } = await x.icuPatient();
    const d = await okInsert(x.icuA.nurse, admission.id, body(LINE, { insertedAt: ago(120) }));
    const res = await remove(x.icuA.nurse, d, { reason: "REPLACED" });
    expect(res.status).toBe(200);
    expect(res.body.device).toMatchObject({ status: "REMOVED", removalReason: "REPLACED", removedBy: { staffId: x.icuA.nurse.staffId }, dayNow: null, youCan: { remove: false, enteredInError: true } });
    const again = await remove(x.icuA.nurse, res.body.device);
    expect([again.status, again.body.code]).toEqual([409, "device_frozen"]);
    // Raw SQL: the removed row cannot change any other way (the guard), and nothing is deleted.
    const changed = await rawAs(x.icuA.nurse, () => app.query("UPDATE ip_device_episode SET removed_at = removed_at + interval '1 minute', version = version + 1 WHERE id = $1", [d.id]));
    expect(changed).toMatch(/^(HIS31|42501)/);
    expect(await rawAs(x.icuA.nurse, () => app.query("DELETE FROM ip_device_episode WHERE id = $1", [d.id]))).toMatch(/^42501/);
  });

  it("refuses a removal before the insertion, in the future, or more than 48 hours old (422 device_time_invalid), and an Other reason without a note", async () => {
    const { admission } = await x.icuPatient();
    const d = await okInsert(x.icuA.nurse, admission.id, body(LINE, { insertedAt: ago(100) }));
    const reason = async (over) => (await remove(x.icuA.nurse, d, over)).body.reason;
    expect(await reason({ removedAt: ago(101) })).toBe("BEFORE_INSERTION");
    expect(await reason({ removedAt: ago(-5) })).toBe("FUTURE");
    expect((await remove(x.icuA.nurse, d, { reason: "OTHER", reasonNote: null })).status).toBe(422);
    const old = await okInsert(x.icuA.nurse, admission.id, body(CATH, { insertedAt: ago(50 * 60), insertedWhere: "OUTSIDE_HOSPITAL", insertedByStaffId: null, note: "Brought in with it" }));
    expect(await (async () => (await remove(x.icuA.nurse, old, { removedAt: ago(49 * 60) })).body.reason)()).toBe("TOO_OLD");
    expect((await remove(x.icuA.nurse, old, { removedAt: ago(47 * 60) })).status).toBe(200);
    expect((await remove(x.icuA.nurse, d, { reason: "OTHER", reasonNote: "Pulled out by the patient" })).body.device.removalReasonNote).toBe("Pulled out by the patient");
  });

  it("enters an episode in error, also after removal, once; the row stays and a new one of the kind may then be put in", async () => {
    const { admission } = await x.icuPatient();
    const v = await okInsert(x.icuA.nurse, admission.id, body(VENT));
    const res = await inError(x.icuA.nurse, v);
    expect(res.status).toBe(200);
    expect(res.body.device).toMatchObject({ status: "ENTERED_IN_ERROR", enteredInError: { reason: "Put on the wrong patient", by: { staffId: x.icuA.nurse.staffId } }, dayNow: null, youCan: { remove: false, enteredInError: false } });
    const again = await inError(x.icuA.nurse, res.body.device);
    expect([again.status, again.body.code]).toEqual([409, "entry_in_error"]);
    const stale = await inError(x.icuA.nurse, { id: v.id, version: 0 });
    expect(stale.status).toBe(409);
    expect((await remove(x.icuA.nurse, res.body.device)).body.code).toBe("device_frozen");
    expect((await insert(x.icuA.nurse, admission.id, body(VENT))).status).toBe(201); // the one in error no longer holds the place
    const c = await okInsert(x.icuA.nurse, admission.id, body(CATH));
    const removed = (await remove(x.icuA.nurse, c)).body.device;
    expect((await inError(x.icuA.nurse, removed)).status).toBe(200);
    expect((await rows("SELECT count(*)::int AS n FROM ip_device_episode WHERE admission_id = $1", [admission.id]))[0].n).toBe(3);
  });

  it("keeps another unit's nurse and the desk out (404, 403), and the ICU doctor out once the patient has left the ICU", async () => {
    const { admission } = await x.icuPatient();
    const d = await okInsert(x.icuA.nurse, admission.id, body(CATH));
    expect((await remove(x.icuB.nurse, d)).status).toBe(404);
    expect((await inError(x.icuB.nurse, d)).status).toBe(404);
    expect((await remove(x.w.desk, d)).status).toBe(403);
    expect((await remove(x.icuA.doctor, d)).status).toBe(200);
    const e = await okInsert(x.icuA.nurse, admission.id, body(LINE));
    await x.moveTo(admission, x.wardC, x.wardC.beds[1], x.wardC.nurse, "GENERAL");
    expect((await remove(x.icuA.doctor, e)).status).toBe(404);
    expect((await list(x.icuA.doctor, admission.id)).status).toBe(404);
    expect((await list(x.wardC.nurse, admission.id)).body.devices).toHaveLength(2); // history stays readable on the ward
  });
});

describe("the database refuses what the API refuses (HIS31)", () => {
  it("refuses a device by someone who is not of the ward, a future insertion and a late record without a note, in raw SQL as his_app", async () => {
    const { admission } = await x.icuPatient();
    const [a] = await rows("SELECT patient_id::text AS patient_id FROM admission WHERE id = $1", [admission.id]);
    const insert1 = (login, staff, sql) => rawAs(login, () => app.query(`INSERT INTO ip_device_episode (admission_id, patient_id, kind, detail, side, inserted_at, inserted_where, inserted_by_staff_id, recorded_by_staff_id, note) VALUES ($1,$2,'CENTRAL_LINE','FEMORAL','LEFT', ${sql}, 'THIS_UNIT', $3, $3, $4)`, [admission.id, a.patient_id, staff, null]));
    expect(await insert1(x.icuB.nurse, x.icuA.nurse.staffId, "now() - interval '1 hour'")).toMatch(/^HIS31 devices are recorded by the nurse/);
    expect(await insert1(x.icuA.nurse, x.icuA.nurse.staffId, "now() + interval '10 minutes'")).toMatch(/^HIS31 a device cannot be put in in the future/);
    expect(await insert1(x.icuA.nurse, x.icuA.nurse.staffId, "now() - interval '49 hours'")).toMatch(/^HIS31 (a record made more than 48 hours|a device put in before the admission)/);
    expect(await insert1(x.icuA.nurse, x.icuA.nurse.staffId, "now() - interval '1 hour'")).toBeNull(); // the same row, right (rolled back)
  });
});

describe("the same kind overlapping in time (ICU-6) and who put it in (F3)", () => {
  it("refuses a back-entered catheter that overlaps a removed one, and accepts one that starts after its removal", async () => {
    const { admission } = await x.icuPatient({ hours: 30 });
    const first = await okInsert(x.icuA.nurse, admission.id, body(CATH, { insertedAt: ago(20 * 60) }));
    expect((await remove(x.icuA.nurse, first, { removedAt: ago(60) })).status).toBe(200);
    expect((await insert(x.icuA.nurse, admission.id, body(CATH, { insertedAt: ago(10 * 60) }))).body.code).toBe("device_already_active");
    expect((await insert(x.icuA.nurse, admission.id, body(CATH, { insertedAt: ago(30) }))).status).toBe(201);
  });

  it("lists who can be named as having put a device in: the unit's staff and the department's doctors, only for someone who may record", async () => {
    const { admission } = await x.icuPatient();
    const res = await list(x.icuA.nurse, admission.id);
    const ids = res.body.inserters.map((p) => p.staffId);
    expect(ids).toEqual(expect.arrayContaining([x.icuA.nurse.staffId, x.icuA.doctor.staffId]));
    expect(ids).not.toContain(x.icuB.nurse.staffId); // another unit's nurse
    expect(res.body.inserters.every((p) => typeof p.fullName === "string")).toBe(true);
    // A reader who may not record gets none.
    const reader = await list(x.w.nurseA, admission.id);
    expect(reader.status === 200 ? reader.body.inserters : []).toEqual([]);
  });
});
