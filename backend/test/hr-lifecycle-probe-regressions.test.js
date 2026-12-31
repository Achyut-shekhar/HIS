// Regressions of the slice 31 backend probes and alignment findings (Hospital HR 6 to 8). Each describe names its findings:
//   TE-M1       a login made after an exit is recorded (or after End access now) ends with the exit, without the 00:01 job
//   TE-M2/P1/A4 the DEPARTMENT clearance item is listed to and cleared by the head of the leaver's own department only (service, list and database guard)
//   TE-M3/P2    D3: an IT administrator whose access is set to end never counts as the one that remains (two exits; a suspension)
//   TE-M4/A3    an expired registration report renewed before it was acknowledged still counts as waiting, as the list shows it
//   TE-M5       moving a session later is refused when a booked person leaves before the new date
//   TE-P3       the nursing superintendent does not change the mandatory list of a job title outside nursing
//   TE-A1       training lookups (job titles, departments) need only hr.training.read
// Every date is relative to now; every person, department, designation and course is made here with unique codes.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { accessEndsAtFor } from "@his/shared/exit-rules";
import { Browser, addVerifiedRegistration, asSystem, createClock, createStaffUser, createTestContext, loginAs, ownerExec, testDb } from "#test/helpers.js";
import { HR, key, newStaff } from "#test/leave-fixtures.js";
import { rosterWorld } from "#test/roster-fixtures.js";
import * as renewalsRepo from "#modules/hr/features/renewals/renewals.repo.js";

const EX = `${HR}/exits`;
const R = `${HR}/renewals`;
const today = () => hospitalDate(new Date());
const rnd = () => randomUUID().slice(0, 6).toUpperCase();

describe("slice 31 backend probes", () => {
  let ctx;
  let w; // { ns, hod1, hod2, hrm, ms, dept1, dept2 }
  let it_;

  beforeAll(async () => {
    ctx = await createTestContext({ clock: createClock(Date.now()) });
    w = await rosterWorld(ctx);
    it_ = await loginAs(ctx, { roles: ["it_admin"] });
  }, 120_000);
  afterAll(async () => {
    await ctx?.close();
  });

  const accessEndOfLogin = async (userId) => (await ownerExec("SELECT access_ends_at FROM app_user WHERE id = $1::uuid", [userId])).rows[0].access_ends_at;
  const makeLogin = async (staffId) => {
    const res = await it_.browser.post("/api/v1/admin/users", { staffId, username: `leaver.${randomUUID().slice(0, 8)}` }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body;
  };

  describe("TE-M1: a login made after the exit was recorded", () => {
    it("ends at 00:00 IST after the last working day, without the job", async () => {
      ctx.clock.set(Date.now());
      const staff = await newStaff(ctx); // no login yet
      const lwd = today();
      const rec = await w.hrm.browser.post(EX, { staffId: staff.id, kind: "RESIGNATION", noticeGivenOn: lwd, lastWorkingDate: lwd, note: null }, key());
      expect(rec.status).toBe(201);
      const made = await makeLogin(staff.id);
      const ends = accessEndsAtFor(lwd);
      expect((await accessEndOfLogin(made.user.id))?.toISOString() ?? null).toBe(ends);
      ctx.clock.set(new Date(ends).getTime() + 1000); // 00:00:01 IST the next day; no job has run
      const res = await new Browser(ctx.app).login(made.user.username, made.oneTimePassword);
      expect(res.status).toBe(403);
      ctx.clock.set(Date.now());
    });

    it("after End access now, a login made for the person is refused at once", async () => {
      ctx.clock.set(Date.now());
      const staff = await newStaff(ctx);
      const rec = await w.hrm.browser.post(EX, { staffId: staff.id, kind: "TERMINATION", noticeGivenOn: today(), lastWorkingDate: addDays(today(), 5), note: null }, key());
      expect(rec.status).toBe(201);
      ctx.clock.set(Date.now());
      const end = await w.hrm.browser.post(`${EX}/${rec.body.exit.id}/end-access`, { version: rec.body.exit.version, reason: "Terminated for cause today" });
      expect(end.status).toBe(200);
      const made = await makeLogin(staff.id);
      ctx.clock.set(Date.now());
      const res = await new Browser(ctx.app).login(made.user.username, made.oneTimePassword);
      expect(res.status).toBe(403);
    });
  });

  describe("TE-M2/P1/A4: the department clearance item", () => {
    async function clearanceOf(who, body = {}) {
      const items = [];
      let cursor;
      do {
        const res = await who.browser.post(`${HR}/clearance/search`, { ...body, ...(cursor ? { cursor } : {}) });
        expect(res.status).toBe(200);
        items.push(...res.body.items);
        cursor = res.body.nextCursor ?? undefined;
      } while (cursor);
      return items;
    }
    /** Runs fn as `userId` (his_app) in a transaction that is always rolled back: the SQLSTATE of the failure, or null. */
    async function asApp(userId, fn) {
      const app = new pg.Client({ connectionString: testDb().appUrl });
      await app.connect();
      try {
        await app.query("BEGIN");
        await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
        await fn(app);
        return null;
      } catch (e) {
        return e.code ?? String(e);
      } finally {
        await app.query("ROLLBACK").catch(() => {});
        await app.end();
      }
    }

    it("is listed to and cleared by the head of the leaver's own department only", async () => {
      const doctor = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: w.dept1.id });
      const res = await w.hrm.browser.post(EX, { staffId: doctor.id, kind: "RESIGNATION", noticeGivenOn: today(), lastWorkingDate: addDays(today(), 10), note: null }, key());
      expect(res.status).toBe(201);
      const exit = res.body.exit;
      const item = exit.clearance.find((c) => c.item === "DEPARTMENT");

      expect((await clearanceOf(w.hod2)).some((i) => i.exitId === exit.id)).toBe(false);
      const sqlstate = await asApp(w.hod2.user.id, (c) =>
        c.query("UPDATE hr_exit_clearance SET cleared_at = now(), cleared_by_id = $2::uuid, outcome = 'CLEAR' WHERE id = $1::uuid", [item.id, w.hod2.user.id]),
      );
      expect(sqlstate).toBe("HIS40");
      const other = await w.hod2.browser.post(`${EX}/${exit.id}/clearance/${item.id}/clear`, { outcome: "CLEAR", note: null });
      expect(other.status).toBe(403);
      expect(other.body.code).toBe("clearance_not_yours");
      expect((await ownerExec("SELECT cleared_at FROM hr_exit_clearance WHERE id = $1::uuid", [item.id])).rows[0].cleared_at).toBeNull();
      // The other head's view of the record does not offer to clear it either.
      const seen = await w.hod2.browser.get(`${EX}/${exit.id}`);
      if (seen.status === 200) expect(seen.body.exit.clearance.find((c) => c.item === "DEPARTMENT").youCanClear).toBe(false);

      expect((await clearanceOf(w.hod1)).some((i) => i.exitId === exit.id && i.item === "DEPARTMENT")).toBe(true);
      expect((await w.hod1.browser.post(`${EX}/${exit.id}/clearance/${item.id}/clear`, { outcome: "CLEAR", note: null })).status).toBe(200);
    });
  });

  describe("TE-M4/A3: an expired registration report renewed before it was acknowledged", () => {
    it("still counts as waiting for acknowledgement, as the list shows it", async () => {
      const nurse = await newStaff(ctx, { name: `Renewed ${rnd()}` });
      const { registrationId } = await addVerifiedRegistration(ctx.prisma, nurse.id, "NURSING", { validUntil: today() });
      const tomorrow = addDays(today(), 1);
      await asSystem(ctx.prisma, (tx) => renewalsRepo.raise(tx, { kind: "REGISTRATION", subjectId: registrationId, staffId: nurse.id, threshold: "EXPIRED", validUntil: today(), today: tomorrow }));
      const before = (await w.ms.browser.get(`${R}/expired-count`)).body.waiting;
      await addVerifiedRegistration(ctx.prisma, nurse.id, "NURSING", { validUntil: addDays(today(), 5 * 365) });
      await asSystem(ctx.prisma, (tx) => renewalsRepo.resolveRenewed(tx, tomorrow));
      const list = await w.ms.browser.post(`${R}/alerts/search`, { kind: "REGISTRATION", threshold: "EXPIRED", acknowledgement: "WAITING", openOnly: false });
      expect(list.status).toBe(200);
      const ours = list.body.alerts.find((a) => a.subjectId === registrationId);
      expect(ours).toMatchObject({ acknowledgement: null, needsAcknowledgement: true, youCan: { acknowledge: true } });
      expect(ours.resolvedOn).toBe(tomorrow);
      expect((await w.ms.browser.get(`${R}/expired-count`)).body.waiting).toBe(before);
      expect(list.body.waiting).toBe(before);
    });
  });

  describe("TE-M5: moving a session later", () => {
    it("is refused (409 training_not_bookable) when a booked person leaves before the new date", async () => {
      ctx.clock.set(Date.now());
      const leaver = await newStaff(ctx);
      const exit = await w.hrm.browser.post(EX, { staffId: leaver.id, kind: "RESIGNATION", noticeGivenOn: today(), lastWorkingDate: addDays(today(), 3), note: null }, key());
      expect(exit.status).toBe(201);
      const course = (await ownerExec("SELECT id::text AS id FROM hr_training_course WHERE code = 'FIRE'")).rows[0].id;
      const start = new Date(`${addDays(today(), 2)}T10:00:00+05:30`);
      const made = await w.hrm.browser.post(
        `${HR}/training/sessions`,
        { courseId: course, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3_600_000).toISOString(), place: "Training hall", trainer: "Fire officer", capacity: 5 },
        key(),
      );
      expect(made.status).toBe(201);
      const session = made.body.session;
      expect((await w.hrm.browser.post(`${HR}/training/sessions/${session.id}/attendees`, { staffIds: [leaver.id] }, key())).status).toBe(200);
      const later = new Date(`${addDays(today(), 10)}T10:00:00+05:30`);
      const moved = await w.hrm.browser.patch(`${HR}/training/sessions/${session.id}`, { version: session.version, startsAt: later.toISOString(), endsAt: new Date(later.getTime() + 3_600_000).toISOString() });
      expect(moved.status).toBe(409);
      expect(moved.body.code).toBe("training_not_bookable");
      expect((await ownerExec("SELECT hospital_date(starts_at)::text AS starts FROM hr_training_session WHERE id = $1::uuid", [session.id])).rows[0].starts).toBe(addDays(today(), 2));
      // The database guard refuses the same move made directly.
      const sqlstate = await ownerExecAs(session.id, later);
      expect(sqlstate).toBe("HIS40");
    });

    async function ownerExecAs(sessionId, later) {
      const app = new pg.Client({ connectionString: testDb().appUrl });
      await app.connect();
      try {
        await app.query("BEGIN");
        await app.query("SELECT set_config('app.user_id', $1, true)", [w.hrm.user.id]);
        await app.query("UPDATE hr_training_session SET starts_at = $2::timestamptz, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1::uuid", [sessionId, later.toISOString()]);
        return null;
      } catch (e) {
        return e.code ?? String(e);
      } finally {
        await app.query("ROLLBACK").catch(() => {});
        await app.end();
      }
    }
  });

  describe("TE-P3 and TE-A1: the nursing superintendent's training scope", () => {
    it("does not make a course mandatory for a job title outside nursing, nor take one off it", async () => {
      const code = `TP${rnd()}`;
      const desig = await asSystem(ctx.prisma, (tx) => tx.designation.create({ data: { code, name: `Probe ${code}` }, select: { id: true, code: true } }));
      const course = await w.hrm.browser.post(`${HR}/training/courses`, { code: `TP${rnd()}`, name: `Probe course ${rnd()}`, validityMonths: 12 }, key());
      expect(course.status).toBe(201);
      const person = await newStaff(ctx, { designationCode: desig.code });
      expect((await w.ns.browser.get(`${HR}/staff/${person.id}/training`)).status).toBe(404);
      const add = await w.ns.browser.post(`${HR}/training/requirements`, { courseId: course.body.course.id, designationId: desig.id }, key());
      expect([403, 404]).toContain(add.status);
      const all = await w.ns.browser.post(`${HR}/training/requirements`, { courseId: course.body.course.id, designationId: null }, key());
      expect([403, 404]).toContain(all.status);
      const made = await w.hrm.browser.post(`${HR}/training/requirements`, { courseId: course.body.course.id, designationId: desig.id }, key());
      expect(made.status).toBe(201);
      const removed = await w.ns.browser.post(`${HR}/training/requirements/${made.body.requirement.id}/remove`, {});
      expect([403, 404]).toContain(removed.status);
    });

    it("TE-A1: the lookups answer with hr.training.read only; the superintendent sees nursing job titles, HR sees all", async () => {
      const res = await w.ns.browser.get(`${HR}/training/lookups`);
      expect(res.status).toBe(200);
      const hr = await w.hrm.browser.get(`${HR}/training/lookups`);
      expect(hr.status).toBe(200);
      expect(res.body.designations.length).toBeGreaterThan(0);
      expect(res.body.designations.length).toBeLessThan(hr.body.designations.length);
      const nursingNames = new Set(res.body.designations.map((d) => d.id));
      for (const id of nursingNames) expect(hr.body.designations.some((d) => d.id === id)).toBe(true);
      expect(res.body.departments.length).toBeGreaterThan(0);
    });
  });
});

// TE-M3/P2 run on their own copy of the test template, because D3 counts every administrator of the hospital.
describe("TE-M3/P2: D3 with two IT administrators leaving", () => {
  const DB = `${process.env.HIS_TEST_DB_NAME || "his_test"}_d3exit`;
  const TEMPLATE = `${process.env.HIS_TEST_DB_NAME || "his_test"}_tpl`;
  const urlFor = (base, db) => {
    const u = new URL(base);
    u.pathname = `/${db}`;
    return u.toString();
  };
  let admin;
  let owner;
  let ctx;
  let hrm;

  beforeAll(async () => {
    if (!/^his_test[a-z0-9_]*$/.test(DB)) throw new Error("not a test database name");
    const { appUrl, ownerUrl } = testDb();
    admin = new pg.Client({ connectionString: urlFor(ownerUrl, "postgres") });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB} TEMPLATE ${TEMPLATE} OWNER his_owner`);
    await admin.query(`REVOKE ALL ON DATABASE ${DB} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${DB} TO his_app, his_report, his_maint`);
    await admin.query(`ALTER DATABASE ${DB} SET TimeZone TO 'UTC'`);
    owner = new pg.Client({ connectionString: urlFor(ownerUrl, DB) });
    await owner.connect();
    ctx = await createTestContext({ config: { DATABASE_URL: urlFor(appUrl, DB) } });
    hrm = await loginAs(ctx, { roles: ["hr_manager"] });
  }, 120_000);
  afterAll(async () => {
    await ctx?.close();
    await owner?.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
      await admin.end();
    }
  });

  const staffOf = async (userId) => (await owner.query("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [userId])).rows[0].id;
  async function onlyAdmins(ids) {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await owner.query(
      `UPDATE user_role ur SET revoked_at = now() FROM role r WHERE r.id = ur.role_id AND r.code = 'it_admin' AND ur.revoked_at IS NULL AND NOT (ur.user_id = ANY($1::uuid[]))`,
      [ids],
    );
    await owner.query("COMMIT");
  }
  const record = async (userId, lwd) => hrm.browser.post(EX, { staffId: await staffOf(userId), kind: "RESIGNATION", noticeGivenOn: today(), lastWorkingDate: lwd, note: null }, key());

  it("the second exit is refused (409 last_admin) when the only other administrator is leaving too, even later", async () => {
    const a = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    const b = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    await onlyAdmins([a.id, b.id]);
    expect((await record(a.id, addDays(today(), 10))).status).toBe(201);
    const second = await record(b.id, addDays(today(), 5));
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("last_admin");
    expect((await owner.query("SELECT count(*)::int AS n FROM hr_staff_exit WHERE staff_id = $1::uuid", [await staffOf(b.id)])).rows[0].n).toBe(0);
  });

  it("an administrator serving notice is not the one that remains when HR suspends the only other", async () => {
    const a = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    const b = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    await onlyAdmins([a.id, b.id]);
    expect((await record(a.id, addDays(today(), 5))).status).toBe(201);
    const bStaff = await staffOf(b.id);
    const [{ version }] = (await owner.query("SELECT version FROM staff WHERE id = $1::uuid", [bStaff])).rows;
    const res = await hrm.browser.patch(`${HR}/staff/${bStaff}`, { version, status: "SUSPENDED" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("last_admin");
    expect((await owner.query("SELECT status::text AS s FROM staff WHERE id = $1::uuid", [bStaff])).rows[0].s).toBe("ACTIVE");
  });
});

describe("TE-V1/V2: waiting view and end-only session edits", () => {
  let ctx;
  let w;
  beforeAll(async () => {
    ctx = await createTestContext({ clock: createClock(Date.now()) });
    w = await rosterWorld(ctx);
  }, 120_000);
  afterAll(async () => {
    await ctx?.close();
  });

  /** Every page of what ExpiredRegistrationsPage sends for its default view (openOnly false for every view). */
  async function waitingView(who) {
    const alerts = [];
    let waiting;
    let cursor;
    do {
      const res = await who.browser.post(`${R}/alerts/search`, { kind: "REGISTRATION", threshold: "EXPIRED", acknowledgement: "WAITING", openOnly: false, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      if (waiting === undefined) waiting = res.body.waiting;
      alerts.push(...res.body.alerts);
      cursor = res.body.nextCursor ?? undefined;
    } while (cursor);
    return { waiting, alerts };
  }

  it("TE-V1: a report renewed before it was acknowledged is counted and listed in the Waiting view", async () => {
    const nurse = await newStaff(ctx, { name: `Renewed ${rnd()}` });
    const { registrationId } = await addVerifiedRegistration(ctx.prisma, nurse.id, "NURSING", { validUntil: today() });
    const tomorrow = addDays(today(), 1);
    await asSystem(ctx.prisma, (tx) => renewalsRepo.raise(tx, { kind: "REGISTRATION", subjectId: registrationId, staffId: nurse.id, threshold: "EXPIRED", validUntil: today(), today: tomorrow }));
    const before = await waitingView(w.ms);
    expect(before.alerts.some((a) => a.subjectId === registrationId)).toBe(true);
    await addVerifiedRegistration(ctx.prisma, nurse.id, "NURSING", { validUntil: addDays(today(), 5 * 365) });
    await asSystem(ctx.prisma, (tx) => renewalsRepo.resolveRenewed(tx, tomorrow));
    const after = await waitingView(w.ms);
    expect({ counted: after.waiting - before.waiting, listed: after.alerts.length - before.alerts.length }).toEqual({ counted: 0, listed: 0 });
    expect(after.alerts.some((a) => a.subjectId === registrationId)).toBe(true);
  });

  it("TE-V2: changing only the end is accepted while a leaver is booked", async () => {
    ctx.clock.set(Date.now());
    const leaver = await newStaff(ctx);
    const course = (await ownerExec("SELECT id::text AS id FROM hr_training_course WHERE code = 'FIRE'")).rows[0].id;
    const start = new Date(`${addDays(today(), 6)}T10:00:00+05:30`);
    const made = await w.hrm.browser.post(
      `${HR}/training/sessions`,
      { courseId: course, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3_600_000).toISOString(), place: "Training hall", trainer: "Fire officer", capacity: 5 },
      key(),
    );
    expect(made.status).toBe(201);
    expect((await w.hrm.browser.post(`${HR}/training/sessions/${made.body.session.id}/attendees`, { staffIds: [leaver.id] }, key())).status).toBe(200);
    const exit = await w.hrm.browser.post(EX, { staffId: leaver.id, kind: "RESIGNATION", noticeGivenOn: today(), lastWorkingDate: addDays(today(), 3), note: null }, key());
    expect(exit.status).toBe(201);
    const s = (await w.hrm.browser.get(`${HR}/training/sessions/${made.body.session.id}`)).body.session;
    const longerEnd = new Date(start.getTime() + 2 * 3_600_000).toISOString();
    const longer = await w.hrm.browser.patch(`${HR}/training/sessions/${s.id}`, { version: s.version, startsAt: s.startsAt, endsAt: longerEnd });
    expect(longer.status, JSON.stringify(longer.body)).toBe(200);
  });
});
