// The database's own guarantees for attendance (migration attendance_punches, SQLSTATE HIS39), tried directly in SQL as the app role (his_app): a manual punch never for the person
// who makes it, never by someone who may not mark, never after the last working date; a punch never changed or deleted; a file punch unique; the shapes; nothing private for reports;
// and the SQL twins of the shared attendance rules (hr_attendance_status, hr_attendance_left_early) giving exactly what attendanceOf gives at the edges (15 and 30 minutes, a
// NIGHT shift over midnight and the GENERAL shift). Each statement runs in a transaction that is rolled back.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attendanceOf } from "@his/shared/attendance-rules";
import { ROSTER_SHIFTS, rosterShiftBounds } from "@his/shared/roster-rules";
import { createTestContext, loginAs, ownerClient, testDb } from "#test/helpers.js";
import { newStaff, rosterWorld, staffIdOf } from "#test/roster-fixtures.js";

let ctx;
let w;
let owner;
let app;
let target; // a staff nurse
let nurse;

beforeAll(async () => {
  ctx = await createTestContext();
  w = await rosterWorld(ctx);
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  target = await newStaff(ctx);
  nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: (await owner.query("SELECT id FROM unit LIMIT 1")).rows[0].id });
}, 120_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await ctx?.close();
});

/** Runs fn in a transaction as `userId`; the SQLSTATE of the failure, or null. Always rolled back. */
async function as(userId, fn) {
  await app.query("BEGIN");
  try {
    if (userId) await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}
const manual = (db, staffId, userId, { reason = "Marked by hand today", at = "now() - interval '1 hour'" } = {}) =>
  db.query(`INSERT INTO hr_attendance_punch (staff_id, punched_at, source, reason, recorded_by_id) VALUES ($1::uuid, ${at}, 'MANUAL', $2, $3::uuid)`, [staffId, reason, userId]);
const imported = async (db) => {
  const { rows } = await db.query("INSERT INTO hr_attendance_import (file_name, added, already_there, refused) VALUES ('f.csv', 0, 0, 0) RETURNING id::text AS id");
  return rows[0].id;
};
const filePunch = (db, staffId, importId, at = "now() - interval '2 hours'", device = "D1") =>
  db.query(`INSERT INTO hr_attendance_punch (staff_id, punched_at, source, device_code, import_id) VALUES ($1::uuid, ${at}, 'DEVICE_FILE', $2, $3::uuid)`, [staffId, device, importId]);

describe("a manual punch", () => {
  it("is made by someone who may mark attendance, and never for their own staff record", async () => {
    const HR = w.hrm.user.id;
    expect(await as(HR, (db) => manual(db, target.id, HR))).toBeNull();
    expect(await as(HR, (db) => manual(db, null, HR))).toBe("23502"); // not null: a staff id is needed
    const own = await staffIdOf(HR);
    expect(await as(HR, (db) => manual(db, own, HR))).toBe("HIS39");
    const nsOwn = await staffIdOf(w.ns.user.id);
    expect(await as(w.ns.user.id, (db) => manual(db, nsOwn, w.ns.user.id))).toBe("HIS39");
    // Someone without the permission, nobody acting, and a punch recorded in another user's name.
    expect(await as(nurse.user.id, (db) => manual(db, target.id, nurse.user.id))).toBe("HIS39");
    expect(await as(HR, (db) => manual(db, target.id, w.ns.user.id))).toBe("HIS39");
  });

  it("needs a reason of at least 5 clean characters and no file or device", async () => {
    const HR = w.hrm.user.id;
    expect(await as(HR, (db) => manual(db, target.id, HR, { reason: "abcd" }))).toBe("23514");
    expect(await as(HR, (db) => manual(db, target.id, HR, { reason: `ab\u0000cde` }))).not.toBeNull();
    expect(await as(HR, async (db) => db.query("INSERT INTO hr_attendance_punch (staff_id, punched_at, source, recorded_by_id) VALUES ($1::uuid, now(), 'MANUAL', $2::uuid)", [target.id, HR]))).toBe("23514");
    expect(await as(HR, async (db) => db.query("INSERT INTO hr_attendance_punch (staff_id, punched_at, source, device_code, reason, recorded_by_id) VALUES ($1::uuid, now(), 'MANUAL', 'D1', 'with a device', $2::uuid)", [target.id, HR]))).toBe("23514");
  });
});

describe("a punch file and its punches", () => {
  it("is imported by someone who may import; a file punch is unique on staff, instant and device", async () => {
    const HR = w.hrm.user.id;
    expect(await as(HR, async (db) => filePunch(db, target.id, await imported(db)))).toBeNull();
    expect(await as(nurse.user.id, (db) => imported(db))).toBe("HIS39");
    expect(
      await as(HR, async (db) => {
        const id = await imported(db);
        await filePunch(db, target.id, id);
        await filePunch(db, target.id, id);
      }),
    ).toBe("23505");
    expect(
      await as(HR, async (db) => {
        const id = await imported(db);
        await filePunch(db, target.id, id, "timestamptz '2030-01-01 04:00+00'", "D1");
        await filePunch(db, target.id, id, "timestamptz '2030-01-01 04:00+00'", "D2"); // another device: another punch
      }),
    ).toBeNull();
    // A file punch names its import and nothing else.
    expect(await as(HR, (db) => db.query("INSERT INTO hr_attendance_punch (staff_id, punched_at, source) VALUES ($1::uuid, now(), 'DEVICE_FILE')", [target.id]))).toBe("23514");
    expect(await as(HR, async (db) => db.query("INSERT INTO hr_attendance_punch (staff_id, punched_at, source, device_code, import_id, reason) VALUES ($1::uuid, now(), 'DEVICE_FILE', 'D1', $2::uuid, 'no reason here')", [target.id, await imported(db)]))).toBe("23514");
    expect(await as(HR, async (db) => db.query("INSERT INTO hr_attendance_punch (staff_id, punched_at, source, device_code, import_id) VALUES ($1::uuid, now(), 'DEVICE_FILE', 'bad code', $2::uuid)", [target.id, await imported(db)]))).toBe("23514");
  });

  it("is never for a person after the end of the day after their last working date (12:00 IST, the NIGHT shift's out-punch), file or manual", async () => {
    const HR = w.hrm.user.id;
    const gone = await newStaff(ctx, { lastWorkingDate: "2030-03-10" });
    // A punch is accepted up to 12:00 IST on the day after the last working date (the out-punch of the NIGHT shift of the last day, lastPunchTime in the shared rules).
    // 2030-03-11 06:31 UTC is 12:01 on the 11th in the hospital: after it. 2030-03-10 20:00 UTC is 01:30 on the 11th and 2030-03-11 06:30 UTC is 12:00: within it.
    expect(await as(HR, (db) => manual(db, gone.id, HR, { at: "timestamptz '2030-03-11 06:31+00'" }))).toBe("HIS39");
    expect(await as(HR, (db) => manual(db, gone.id, HR, { at: "timestamptz '2030-03-11 06:30+00'" }))).toBeNull();
    expect(await as(HR, (db) => manual(db, gone.id, HR, { at: "timestamptz '2030-03-10 20:00+00'" }))).toBeNull();
    expect(await as(HR, async (db) => filePunch(db, gone.id, await imported(db), "timestamptz '2030-03-11 06:31+00'"))).toBe("HIS39");
  });

  it("is never changed or deleted by the app, and reports see times but never a reason", async () => {
    const HR = w.hrm.user.id;
    expect(await as(HR, async (db) => { await manual(db, target.id, HR); await db.query("UPDATE hr_attendance_punch SET reason = 'changed it later' WHERE staff_id = $1::uuid", [target.id]); })).toBe("42501");
    expect(await as(HR, async (db) => { await db.query("DELETE FROM hr_attendance_punch"); })).toBe("42501");
    expect(await as(HR, async (db) => { await db.query("DELETE FROM hr_attendance_import"); })).toBe("42501");
    // The trigger refuses a change by any path that does hold the privilege (the owner).
    const trigger = await owner.query("SELECT tgname FROM pg_trigger WHERE tgrelid = 'hr_attendance_punch'::regclass AND NOT tgisinternal ORDER BY 1");
    expect(trigger.rows.map((r) => r.tgname)).toContain("hr_attendance_punch_guard");
    const { rows } = await owner.query(
      "SELECT has_column_privilege('his_report', 'hr_attendance_punch', 'reason', 'SELECT') AS reason, has_column_privilege('his_report', 'hr_attendance_punch', 'punched_at', 'SELECT') AS at, has_column_privilege('his_report', 'hr_attendance_import', 'refused_rows', 'SELECT') AS rows, has_column_privilege('his_report', 'hr_attendance_import', 'file_name', 'SELECT') AS name",
    );
    expect(rows[0]).toEqual({ reason: false, at: true, rows: false, name: false });
  });
});

describe("the SQL twins of the shared attendance rules", () => {
  const MIN = 60_000;
  const q = async (sql, params) => (await owner.query(sql, params)).rows[0];
  const cases = [];
  for (const shift of ROSTER_SHIFTS) {
    const b = rosterShiftBounds({ date: "2030-06-03", shift });
    const s = Date.parse(b.start);
    const e = Date.parse(b.end);
    // The first punch against the start, and "now" against the start (exactly 15 and 30 minutes are the edges).
    for (const first of [null, -180 * MIN, 0, 14 * MIN + 59_000, 15 * MIN, 15 * MIN + 1000, 90 * MIN]) {
      for (const now of [-60 * MIN, 29 * MIN + 59_000, 30 * MIN, 30 * MIN + 1000, 600 * MIN]) cases.push({ shift, s, e, first: first === null ? null : s + first, now: s + now, status: "ON_DUTY" });
    }
    cases.push({ shift, s, e, first: s + 60 * MIN, now: s, status: "ON_LEAVE" });
  }
  it("give hr_attendance_status exactly what attendanceOf gives, across every shift (a NIGHT shift over midnight, the GENERAL shift) and both edges", async () => {
    for (const c of cases) {
      const entry = { id: "x", staffId: "s", startsAt: new Date(c.s).toISOString(), endsAt: new Date(c.e).toISOString(), status: c.status };
      const want = attendanceOf(entry, c.first === null ? [] : [new Date(c.first).toISOString()], new Date(c.now).toISOString()).status;
      const got = await q("SELECT hr_attendance_status($1::hr_roster_entry_status, $2::timestamptz, $3::timestamptz, $4::timestamptz) AS s", [c.status, new Date(c.s).toISOString(), c.first === null ? null : new Date(c.first).toISOString(), new Date(c.now).toISOString()]);
      expect(got.s, JSON.stringify(c)).toBe(want);
    }
  });
  it("give hr_attendance_left_early exactly what attendanceOf gives at 15 minutes before the end and a second either side", async () => {
    for (const shift of ROSTER_SHIFTS) {
      const b = rosterShiftBounds({ date: "2030-06-03", shift });
      const s = Date.parse(b.start);
      const e = Date.parse(b.end);
      for (const before of [10 * MIN, 15 * MIN - 1000, 15 * MIN, 15 * MIN + 1000, 60 * MIN]) {
        const out = new Date(e - before).toISOString();
        const entry = { id: "x", staffId: "s", startsAt: b.start, endsAt: b.end, status: "ON_DUTY" };
        const want = attendanceOf(entry, [new Date(s).toISOString(), out], new Date(e + 60 * MIN).toISOString()).leftEarly;
        const got = await q("SELECT hr_attendance_left_early($1::timestamptz, $2::timestamptz, 2) AS l, hr_attendance_left_early($1::timestamptz, $2::timestamptz, 1) AS one", [b.end, out]);
        expect(got.l, `${shift} ${before}`).toBe(want);
        expect(got.one).toBe(false); // a single punch has no out
      }
    }
  });
});
