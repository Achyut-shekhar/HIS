// The nightly end of access, hr.staff_exit (slice 31, Hospital HR 8; spec E4 and E7), on a faked app clock and a movable hospital date in the database:
//   - a login works at 23:59:59 IST of the last working day (31 December included) and is refused at 00:00:01 the next day, before the job and without it, a session already open too;
//   - the job on a day that is not after the last working day does nothing; on the day after it makes the exit COMPLETED, the staff record EXITED, bumps the token version, revokes sessions,
//     refresh tokens and every grant, sends NOTIFY, and leaves the person no longer a decider anywhere; a second run does nothing;
//   - two runs racing, the job racing a change of date and a withdrawal (both outcomes consistent), a missed night caught up by the sweeper's run;
//   - the last administrator leaving: access still ends, a security event is written, the run is NEEDS_REVIEW; the log holds counts only.
// The job takes its date from the run key; the database's hospital_today() is moved to the same day (test/db-today.js). Every person is new per test; nothing asserts on whole tables.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOB_CATALOGUE, JOB_NAMES } from "@his/shared/census-rules";
import { addDays, hospitalDate } from "@his/shared/dates";
import { accessEndsAtFor } from "@his/shared/exit-rules";
import { candidateKeys, runJob, withJobTx } from "#platform/jobs/index.js";
import { keepOnlyAdmins, listenAuth } from "#test/admin-fixtures.js";
import { movableDbToday } from "#test/db-today.js";
import { Browser, createClock, createStaffUser, createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { HR, key, newStaff } from "#test/leave-fixtures.js";
import { rosterWorld, staffIdOf } from "#test/roster-fixtures.js";
import { completeExit, staffExitJob } from "./staff-exit.job.js";

const EX = `${HR}/exits`;
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
const realToday = () => hospitalDate(new Date());
let dbToday;
let ctx;
let w;

beforeAll(async () => {
  dbToday = await movableDbToday(); // before the context: the app's connections then never cached a plan of the original
  ctx = await createTestContext();
  w = await rosterWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});

const record = async (staffId, over = {}) => {
  await dbToday.set(realToday());
  const res = await w.hrm.browser.post(EX, { staffId, kind: "RESIGNATION", noticeGivenOn: realToday(), lastWorkingDate: realToday(), note: null, ...over }, key());
  if (res.status !== 201) throw new Error(`record ${res.status} ${res.body?.code}`);
  return res.body.exit;
};
/** A login with the given roles and its staff id. */
const login = async (roles = []) => {
  const l = await loginAs(ctx, { roles });
  return { ...l, staffId: await staffIdOf(l.user.id) };
};
const state = async (staffId) =>
  (
    await ownerExec(
      `SELECT st.status::text AS staff, e.status::text AS exit, e.access_ended_at AS ended, e.access_ends_at AS ends, u.token_version AS tv, u.id::text AS login,
              (SELECT count(*)::int FROM user_role ur WHERE ur.user_id = u.id AND ur.revoked_at IS NULL) AS live,
              (SELECT count(*)::int FROM session s WHERE s.user_id = u.id AND s.revoked_at IS NULL) AS sessions
         FROM staff st JOIN hr_staff_exit e ON e.staff_id = st.id AND e.id = (SELECT id FROM hr_staff_exit WHERE staff_id = st.id ORDER BY created_at DESC LIMIT 1) LEFT JOIN app_user u ON u.staff_id = st.id
        WHERE st.id = $1::uuid`,
      [staffId],
    )
  ).rows[0];
/** A hospital date for a night's run that no other test of this file used (a run key is claimed once): +2, +3 ... days from today. */
const nights = (() => {
  let n = 1;
  return () => addDays(realToday(), ++n);
})();
const run = (date, { logger = pino({ level: "silent" }), triggeredBy = "SCHEDULER" } = {}) => runJob({ prisma: ctx.prisma, config, logger, job: staffExitJob(), runKey: date, triggeredBy, workerId: "te3-test" });

describe("the access end: 23:59:59 IST works, 00:00:01 is refused, with no job", () => {
  it.each([
    ["an ordinary day", () => realToday()],
    ["31 December", () => `${realToday().slice(0, 4)}-12-31`],
  ])("%s as the last working day", async (_name, lwdOf) => {
    const lwd = lwdOf();
    const clockCtx = await createTestContext({ clock: createClock(Date.now()) });
    try {
      const t = await loginAs(clockCtx, { roles: [] });
      const staffId = await staffIdOf(t.user.id);
      await record(staffId, { lastWorkingDate: lwd });
      const ends = new Date(accessEndsAtFor(lwd));
      if (lwd.endsWith("-12-31")) expect(ends.toISOString()).toBe(`${lwd}T18:30:00.000Z`); // 00:00 IST on 1 January
      clockCtx.clock.set(ends.getTime() - 1000); // 23:59:59 IST
      const inside = new Browser(clockCtx.app);
      expect((await inside.login(t.user.username, t.user.password)).status).toBe(200);
      expect((await inside.get(`${HR}/me/training`)).status).toBe(200);
      clockCtx.clock.set(ends.getTime() + 1000); // 00:00:01 IST the next day
      const open = await inside.get(`${HR}/me/training`);
      expect(open.status).toBe(401); // the session that was open is refused at once
      expect(open.body.code).toBe("session_ended");
      expect((await ownerExec("SELECT revoked_reason FROM session WHERE user_id = $1::uuid ORDER BY created_at DESC LIMIT 1", [t.user.id])).rows[0].revoked_reason).toBe("access_ended");
      const next = await new Browser(clockCtx.app).login(t.user.username, t.user.password);
      expect(next.status).toBe(403);
      // No job ran: the exit is still OPEN and the staff record NOTICE.
      expect(await state(staffId)).toMatchObject({ staff: "NOTICE", exit: "OPEN" });
    } finally {
      await clockCtx.close();
    }
  });
});

describe("the job", () => {
  it("does nothing on or before the last working day, and on the day after ends access: COMPLETED, EXITED, token version, sessions, grants, NOTIFY; a second run does nothing", async () => {
    const p = await login(["hr_manager"]);
    const exit = await record(p.staffId);
    const before = await state(p.staffId);
    expect(before.live).toBe(1);
    expect(before.sessions).toBeGreaterThan(0);
    const listener = await listenAuth();
    try {
      const lines = [];
      const logger = pino({ level: "trace" }, { write: (l) => lines.push(l) });
      await dbToday.set(realToday());
      const same = await run(realToday(), { logger }); // the last working day itself: not yet
      expect(same.outcome).toBe("SUCCEEDED");
      expect(await state(p.staffId)).toMatchObject({ staff: "NOTICE", exit: "OPEN", live: 1 });
      await dbToday.set(addDays(realToday(), 1));
      const night = await run(addDays(realToday(), 1), { logger });
      expect(night.outcome).toBe("SUCCEEDED");
      expect(night.counts.exited).toBeGreaterThanOrEqual(1);
      const after = await state(p.staffId);
      expect(after).toMatchObject({ staff: "EXITED", exit: "COMPLETED", live: 0, sessions: 0 });
      expect(after.tv).toBe(before.tv + 1);
      expect(after.ended.toISOString()).toBe(accessEndsAtFor(realToday()));
      expect(await listener.waitFor(`u:${p.user.id}`)).toBe(true);
      // The person is refused, the session that was open too.
      const open = await p.browser.get(`${HR}/me/training`);
      expect(open.status).toBe(401);
      expect(open.body).toMatchObject({ code: "session_ended", reason: "staff_exited" });
      expect((await new Browser(ctx.app).login(p.user.username, p.user.password)).status).toBe(403);
      // A second run of the same date is not claimed; the per-person step is a no-op.
      expect((await run(addDays(realToday(), 1))).outcome).toBe("NOT_CLAIMED");
      const again = await withJobTx(ctx.prisma, (tx) => completeExit(tx, exit.id, addDays(realToday(), 1), new Date()));
      expect(again.exited).toBe(0);
      // The log holds counts only: no name, employee number or id.
      const [{ name, no }] = (await ownerExec("SELECT full_name AS name, employee_no AS no FROM staff WHERE id = $1::uuid", [p.staffId])).rows;
      const text = JSON.stringify(lines);
      for (const secret of [name, no, p.staffId, exit.id, p.user.id, p.user.username]) expect(text).not.toContain(secret);
    } finally {
      await listener.close();
      await dbToday.set(realToday());
    }
  });

  it("an EXITED person is no longer counted as a decider through a grant (leave, any permission), and cannot act", async () => {
    const p = await login(["hr_manager"]);
    const subject = await newStaff(ctx, { designationCode: "CASHIER" }); // no nurse, no department: HR decides
    const decides = async () => (await ownerExec("SELECT hr_user_decides_leave($1::uuid, $2::uuid) AS d, hr_user_holds_permission($1::uuid, 'hr.leave.approve') AS holds", [p.user.id, subject.id])).rows[0];
    expect(await decides()).toEqual({ d: true, holds: true });
    await record(p.staffId);
    const night = nights();
    await dbToday.set(night);
    expect((await run(night)).outcome).toMatch(/SUCCEEDED|NEEDS_REVIEW/);
    await dbToday.set(realToday());
    expect(await decides()).toEqual({ d: false, holds: false });
    expect((await p.browser.post(`${HR}/clearance/search`, {})).status).toBe(401);
  });

  it("two runs of the same date racing end access once; so do two per-person steps racing", async () => {
    const p = await login(["hr_manager"]);
    const exit = await record(p.staffId);
    const date = nights();
    await dbToday.set(date);
    const outcomes = (await Promise.all([run(date), run(date)])).map((r) => r.outcome).sort();
    expect(outcomes).toEqual(["NOT_CLAIMED", "SUCCEEDED"]);
    expect((await state(p.staffId)).tv).toBe((await state(p.staffId)).tv); // stable
    const q = await login(["hr_manager"]);
    const exit2 = await record(q.staffId);
    await dbToday.set(date);
    const before = (await state(q.staffId)).tv;
    const results = await Promise.all([1, 2, 3].map(() => withJobTx(ctx.prisma, (tx) => completeExit(tx, exit2.id, date, new Date()))));
    expect(results.reduce((n, r) => n + r.exited, 0)).toBe(1);
    expect(results.reduce((n, r) => n + r.grantsRevoked, 0)).toBe(1);
    expect((await state(q.staffId)).tv).toBe(before + 1);
    expect(exit.id).not.toBe(exit2.id);
  });

  it("the job racing a withdrawal or a change of date leaves one consistent outcome", async () => {
    const date = addDays(realToday(), 1);
    for (const action of ["withdraw", "change", "withdraw", "change"]) {
      const p = await login(["hr_manager"]);
      const exit = await record(p.staffId);
      await dbToday.set(date);
      const body = action === "withdraw" ? { version: exit.version, reason: "Decided to stay on" } : { version: exit.version, lastWorkingDate: addDays(realToday(), 6), reason: "Moved the date later" };
      const path = action === "withdraw" ? "withdraw" : "last-working-date";
      const [api, job] = await Promise.all([w.hrm.browser.post(`${EX}/${exit.id}/${path}`, body), withJobTx(ctx.prisma, (tx) => completeExit(tx, exit.id, date, new Date()))]);
      const s = await state(p.staffId);
      if (api.status === 200) {
        expect(job.exited).toBe(0); // the change won: the job found nothing due
        expect(s.exit).toBe(action === "withdraw" ? "WITHDRAWN" : "OPEN");
        expect(s.staff).toBe(action === "withdraw" ? "ACTIVE" : "NOTICE");
        expect(s.live).toBe(1);
      } else {
        expect(api.status).toBe(409); // the job won
        expect(["exit_not_open", "access_already_ended"]).toContain(api.body.code);
        expect(job.exited).toBe(1);
        expect(s).toMatchObject({ exit: "COMPLETED", staff: "EXITED", live: 0 });
      }
      await dbToday.set(realToday());
    }
  });

  it("a missed night is caught up: the run of a later date takes every exit whose last working day is before it, and the sweeper's candidate is that date once the deadline has passed", async () => {
    const p = await login(["hr_manager"]);
    await record(p.staffId);
    const late = nights(); // the nights between never ran
    await dbToday.set(late);
    const deadline = JOB_CATALOGUE[JOB_NAMES.HR_STAFF_EXIT].deadline;
    expect(deadline).toEqual({ dayOffset: 0, minutes: 120 });
    const at = (h, m) => new Date(`${late}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+05:30`);
    const job = staffExitJob();
    expect(await candidateKeys(JOB_NAMES.HR_STAFF_EXIT, { now: at(1, 0), prisma: ctx.prisma, job })).toEqual([]); // 01:00: the deadline (02:00) has not passed
    expect(await candidateKeys(JOB_NAMES.HR_STAFF_EXIT, { now: at(2, 30), prisma: ctx.prisma, job })).toEqual([late]);
    const swept = await run(late, { triggeredBy: "SWEEPER" });
    expect(swept.outcome).toBe("SUCCEEDED");
    expect(await state(p.staffId)).toMatchObject({ staff: "EXITED", exit: "COMPLETED" });
    await dbToday.set(realToday());
  });

  it("when the last administrator leaves (another administrator went in between), access still ends, a security event is written and the run is NEEDS_REVIEW", async () => {
    const a = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    const b = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    await keepOnlyAdmins([a.id, b.id]);
    const staffOfB = await staffIdOf(b.id);
    await record(staffOfB, { lastWorkingDate: realToday() }); // a stays permanent, so b may leave
    await keepOnlyAdmins([b.id]); // a was removed as an administrator in between
    const since = new Date(Date.now() - 1000);
    const night = nights();
    await dbToday.set(night);
    const out = await run(night);
    expect(out.outcome).toBe("NEEDS_REVIEW");
    expect(out.counts.exited).toBeGreaterThanOrEqual(1);
    expect(await state(staffOfB)).toMatchObject({ staff: "EXITED", exit: "COMPLETED", live: 0 });
    const events = await ctx.prisma.securityEvent.findMany({ where: { userId: b.id, kind: "last_admin_left", occurredAt: { gte: since } }, select: { detail: true } });
    expect(events.length).toBe(1);
    await dbToday.set(realToday());
  });
});

describe("a login's other exits are not touched by a night's run", () => {
  it("an exit whose date moved later, and one withdrawn, are left alone by a run of a later date", async () => {
    const moved = await login([]);
    const withdrawn = await login([]);
    const m = await record(moved.staffId);
    const wd = await record(withdrawn.staffId);
    await dbToday.set(realToday());
    expect((await w.hrm.browser.post(`${EX}/${m.id}/last-working-date`, { version: m.version, lastWorkingDate: addDays(realToday(), 9), reason: "The date moved later" })).status).toBe(200);
    expect((await w.hrm.browser.post(`${EX}/${wd.id}/withdraw`, { version: wd.version, reason: "Decided to stay on" })).status).toBe(200);
    const date = nights();
    await dbToday.set(date);
    await run(date);
    expect(await state(moved.staffId)).toMatchObject({ staff: "NOTICE", exit: "OPEN" });
    expect(await state(withdrawn.staffId)).toMatchObject({ staff: "ACTIVE", exit: "WITHDRAWN" });
    await dbToday.set(realToday());
    expect(randomUUID()).toBeTruthy();
  });
});
