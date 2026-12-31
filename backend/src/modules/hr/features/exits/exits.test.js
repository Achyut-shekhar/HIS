// Exits and clearance through the API (slice 31, Hospital HR 8; spec E4): recording an exit (the staff record, the last working date, the login's access end from the shared rule, the clearance
// items, the warnings, NOTIFY), the refusals (oneself, a person who has left, an open exit, a past date, no permission, re-authentication), changing the date, withdrawing, ending access now
// (the session refused at once), clearance by the function of each item and never the leaver, reopening, the privacy of the exit's note, and the last IT administrator (D3). Dates are relative to
// the real clock; every person is new per test; the D3 describe runs last because it revokes the other administrators' grants (as last-admin.test.js does).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { accessEndsAtFor } from "@his/shared/exit-rules";
import { createLogger } from "../../../../logger.js";
import { keepOnlyAdmins, listenAuth, reauth } from "#test/admin-fixtures.js";
import { Browser, createClock, createDepartment, createStaffUser, createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { HR, key, newStaff, nurseLogin, publishedRoster } from "#test/leave-fixtures.js";
import { rosterWorld, staffIdOf } from "#test/roster-fixtures.js";

let ctx;
let w; // { ns, hod1, hod2, hrm, ms, dept1, dept2 }
let storeKeeper;
let billing;
const EX = `${HR}/exits`;
const today = () => hospitalDate(new Date());
/** The test app's clock stands still; the database's now() does not: bring the app clock up to date before an instant that both read (End access now). */
const sync = () => ctx.clock.set(Date.now());
const rnd = () => randomUUID().slice(0, 6).toUpperCase();
const NOTE = "Private note about the leaving: family matters";

beforeAll(async () => {
  ctx = await createTestContext();
  w = await rosterWorld(ctx);
  [storeKeeper, billing] = await Promise.all([loginAs(ctx, { roles: ["store_keeper"] }), loginAs(ctx, { roles: ["billing_head"] })]);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

const record = (who, staffId, over = {}) =>
  who.browser.post(EX, { staffId, kind: "RESIGNATION", noticeGivenOn: today(), lastWorkingDate: addDays(today(), 10), note: NOTE, ...over }, key());
const recorded = async (who, staffId, over) => {
  const res = await record(who, staffId, over);
  if (res.status !== 201) throw new Error(`record ${res.status} ${res.body?.code}`);
  return res.body.exit;
};
const dbRow = async (staffId) =>
  (
    await ownerExec(
      `SELECT st.status::text AS status, st.last_working_date::text AS lwd, u.access_ends_at AS ends, u.token_version AS tv, u.id::text AS login
         FROM staff st LEFT JOIN app_user u ON u.staff_id = st.id WHERE st.id = $1::uuid`,
      [staffId],
    )
  ).rows[0];
/** A person with a login and no role: { user, browser, staffId }. */
const person = async () => {
  const l = await loginAs(ctx, { roles: [] });
  return { ...l, staffId: await staffIdOf(l.user.id) };
};

describe("record an exit", () => {
  it("makes the exit, moves the staff record to NOTICE with the last working date, sets the login's access end by the shared rule, makes five clearance items and sends NOTIFY", async () => {
    const t = await person();
    const listener = await listenAuth();
    try {
      const lwd = addDays(today(), 10);
      const k = key();
      const body = { staffId: t.staffId, kind: "RETIREMENT", noticeGivenOn: today(), lastWorkingDate: lwd, note: NOTE };
      const res = await w.hrm.browser.post(EX, body, k);
      expect(res.status).toBe(201);
      const exit = res.body.exit;
      expect(exit).toMatchObject({ status: "OPEN", kind: "RETIREMENT", lastWorkingDate: lwd, daysLeft: 10, accessEndsAt: accessEndsAtFor(lwd), accessEndedAt: null, note: NOTE, clearanceCleared: 0, clearanceTotal: 5 });
      expect(exit.clearance.map((c) => [c.item, c.state])).toEqual([
        ["DEPARTMENT", "WAITING"],
        ["IT", "WAITING"],
        ["STORES", "WAITING"],
        ["ACCOUNTS", "WAITING"],
        ["HR", "WAITING"],
      ]);
      expect(exit.youCan).toEqual({ changeDate: true, withdraw: true, endAccess: true });
      const row = await dbRow(t.staffId);
      expect(row).toMatchObject({ status: "NOTICE", lwd });
      expect(row.ends.toISOString()).toBe(accessEndsAtFor(lwd));
      expect(await listener.waitFor(`u:${t.user.id}`)).toBe(true);
      // The same key answers the same exit; no second exit.
      const again = await w.hrm.browser.post(EX, body, k);
      expect(again.status).toBe(201);
      expect(again.body.exit.id).toBe(exit.id);
      expect((await ownerExec("SELECT count(*)::int AS n FROM hr_staff_exit WHERE staff_id = $1::uuid", [t.staffId])).rows[0].n).toBe(1);
      // The person still works until the access end.
      expect((await t.browser.get(`${HR}/me/training`)).status).toBe(200);
    } finally {
      await listener.close();
    }
  });

  it("an ACTIVE person becomes NOTICE and a SUSPENDED one stays SUSPENDED", async () => {
    const suspended = await newStaff(ctx, { status: "SUSPENDED" });
    const exit = await recorded(w.hrm, suspended.id);
    expect(exit.status).toBe("OPEN");
    expect((await dbRow(suspended.id)).status).toBe("SUSPENDED");
  });

  it("warns, with counts only, of rostered shifts, booked training and waiting leave after the last working day", async () => {
    const nurse = await nurseLogin(ctx);
    const { roster } = await publishedRoster(ctx, w.ns, [
      { staffId: nurse.staffId, day: 1, shift: "MORNING" },
      { staffId: nurse.staffId, day: 2, shift: "MORNING" },
    ]);
    expect(roster.entries.length).toBe(2);
    const leave = await nurse.browser.post(`${HR}/me/leave`, { type: "CASUAL", from: addDays(today(), 20), to: addDays(today(), 21), reason: null, covers: [] }, key());
    expect(leave.status).toBe(201);
    const course = (await ownerExec("SELECT id::text AS id FROM hr_training_course WHERE code = 'FIRE'")).rows[0].id;
    const start = new Date(Date.now() + 48 * 3_600_000);
    const session = await w.hrm.browser.post(
      `${HR}/training/sessions`,
      { courseId: course, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3_600_000).toISOString(), place: "Hall", trainer: "Outside", capacity: 5 },
      key(),
    );
    expect(session.status).toBe(201);
    expect((await w.hrm.browser.post(`${HR}/training/sessions/${session.body.session.id}/attendees`, { staffIds: [nurse.staffId] }, key())).status).toBe(200);
    const exit = await recorded(w.hrm, nurse.staffId, { lastWorkingDate: today() });
    const kinds = Object.fromEntries(exit.warnings.map((x) => [x.kind, x]));
    expect(kinds.ROSTERED_AFTER.count).toBe(2);
    expect(kinds.TRAINING_AFTER).toMatchObject({ count: 1, firstDate: hospitalDate(start) });
    expect(kinds.LEAVE_AFTER).toMatchObject({ count: 1 });
    for (const x of exit.warnings) expect(Object.keys(x).sort()).toEqual(["count", "firstDate", "kind"]);
  });

  it("refuses: oneself (403 own_record), a person who has left, a second open exit (with its id), a past date, an unknown person and a caller without the permission", async () => {
    const self = await person();
    const hrSelf = await loginAs(ctx, { roles: ["hr_manager"] });
    const hrSelfStaff = await staffIdOf(hrSelf.user.id);
    const own = await record(hrSelf, hrSelfStaff);
    expect(own.status).toBe(403);
    expect(own.body.code).toBe("own_record");
    expect((await ownerExec("SELECT count(*)::int AS n FROM hr_staff_exit WHERE staff_id = $1::uuid", [hrSelfStaff])).rows[0].n).toBe(0);

    const left = await newStaff(ctx, { status: "EXITED" });
    const gone = await record(w.hrm, left.id);
    expect(gone.status).toBe(409);
    expect(gone.body).toMatchObject({ code: "exit_not_allowed", reason: "STAFF_EXITED" });

    const exit = await recorded(w.hrm, self.staffId);
    const second = await record(w.hrm, self.staffId);
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ code: "exit_open", exitId: exit.id });

    const staff = await newStaff(ctx);
    const past = await record(w.hrm, staff.id, { noticeGivenOn: addDays(today(), -5), lastWorkingDate: addDays(today(), -1) });
    expect(past.status).toBe(422);
    expect(past.body).toMatchObject({ code: "last_working_date_not_allowed", reason: "BEFORE_TODAY" });
    expect((await record(w.hrm, staff.id, { lastWorkingDate: addDays(today(), -1) })).status).toBe(422); // before the notice date
    expect((await record(w.hrm, randomUUID())).status).toBe(404);
    expect((await record(w.ns, staff.id)).status).toBe(403);
    expect((await record(w.ms, staff.id)).status).toBe(403); // reads, never records
    const noKey = await w.hrm.browser.post(EX, { staffId: staff.id, kind: "OTHER", noticeGivenOn: today(), lastWorkingDate: today(), note: null });
    expect(noKey.status).toBe(400);
    expect((await dbRow(staff.id)).status).toBe("ACTIVE"); // nothing of the refusals stuck
  });
});

describe("change the last working day, withdraw, end access now", () => {
  it("moves the date earlier or later with a reason; the access end and the staff record follow; a stale version, a past date and the same date are refused", async () => {
    const t = await person();
    const exit = await recorded(w.hrm, t.staffId);
    const listener = await listenAuth();
    try {
      const later = addDays(today(), 20);
      const res = await w.hrm.browser.post(`${EX}/${exit.id}/last-working-date`, { version: exit.version, lastWorkingDate: later, reason: "Handover takes longer" });
      expect(res.status).toBe(200);
      expect(res.body.exit).toMatchObject({ lastWorkingDate: later, accessEndsAt: accessEndsAtFor(later), version: exit.version + 1 });
      const row = await dbRow(t.staffId);
      expect(row.lwd).toBe(later);
      expect(row.ends.toISOString()).toBe(accessEndsAtFor(later));
      expect(await listener.waitFor(`u:${t.user.id}`)).toBe(true);
      const v = res.body.exit.version;
      expect((await w.hrm.browser.post(`${EX}/${exit.id}/last-working-date`, { version: exit.version, lastWorkingDate: addDays(today(), 5), reason: "Moved earlier now" })).status).toBe(409);
      const past = await w.hrm.browser.post(`${EX}/${exit.id}/last-working-date`, { version: v, lastWorkingDate: addDays(today(), -1), reason: "Moved into the past" });
      expect(past.status).toBe(422);
      expect(past.body.code).toBe("last_working_date_not_allowed");
      expect((await w.hrm.browser.post(`${EX}/${exit.id}/last-working-date`, { version: v, lastWorkingDate: later, reason: "The same day again" })).status).toBe(422);
      const earlier = await w.hrm.browser.post(`${EX}/${exit.id}/last-working-date`, { version: v, lastWorkingDate: addDays(today(), 3), reason: "Leaves sooner than planned" });
      expect(earlier.status).toBe(200);
      expect((await dbRow(t.staffId)).ends.toISOString()).toBe(accessEndsAtFor(addDays(today(), 3)));
      // A short reason is a 422 (the reason is at least 10 characters).
      expect((await w.hrm.browser.post(`${EX}/${exit.id}/last-working-date`, { version: earlier.body.exit.version, lastWorkingDate: later, reason: "short" })).status).toBe(422);
    } finally {
      await listener.close();
    }
  });

  it("withdraws before access ends: WITHDRAWN, the date and access end cleared, a NOTICE person ACTIVE again, a second withdrawal is 409, and a new exit can then be recorded", async () => {
    const t = await person();
    const exit = await recorded(w.hrm, t.staffId);
    const res = await w.hrm.browser.post(`${EX}/${exit.id}/withdraw`, { version: exit.version, reason: "Decided to stay on" });
    expect(res.status).toBe(200);
    expect(res.body.exit).toMatchObject({ status: "WITHDRAWN", accessEndsAt: null, daysLeft: null });
    expect(res.body.exit.youCan).toEqual({ changeDate: false, withdraw: false, endAccess: false });
    expect(await dbRow(t.staffId)).toMatchObject({ status: "ACTIVE", lwd: null, ends: null });
    const again = await w.hrm.browser.post(`${EX}/${exit.id}/withdraw`, { version: res.body.exit.version, reason: "Decided to stay on" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("exit_not_open");
    expect((await w.hrm.browser.post(`${EX}/${exit.id}/last-working-date`, { version: 99, lastWorkingDate: today(), reason: "A withdrawn exit" })).body.code).toBe("exit_not_open");
    expect((await record(w.hrm, t.staffId)).status).toBe(201);
    // Nobody changes their own exit: an HR manager's exit cannot be withdrawn by that manager.
    const hrLeaver = await loginAs(ctx, { roles: ["hr_manager"] });
    const hrExit = await recorded(w.hrm, await staffIdOf(hrLeaver.user.id));
    const mine = await hrLeaver.browser.post(`${EX}/${hrExit.id}/withdraw`, { version: hrExit.version, reason: "Withdrawing my own exit" });
    expect(mine.status).toBe(403);
    expect(mine.body.code).toBe("own_record");
  });

  it("End access now: the login is refused at once (a cached session too), every session and refresh token is revoked, the token version moves, the last working day becomes today, and a second call is 409", async () => {
    const t = await person();
    const exit = await recorded(w.hrm, t.staffId);
    expect((await t.browser.get(`${HR}/me/training`)).status).toBe(200); // cached
    sync();
    const before = await dbRow(t.staffId);
    const listener = await listenAuth();
    try {
      const res = await w.hrm.browser.post(`${EX}/${exit.id}/end-access`, { version: exit.version, reason: "Terminated for cause today" });
      expect(res.status).toBe(200);
      expect(res.body.exit).toMatchObject({ status: "OPEN", lastWorkingDate: today(), endedNowReason: "Terminated for cause today" });
      expect(res.body.exit.accessEndedAt).not.toBeNull();
      expect(res.body.exit.youCan.endAccess).toBe(false);
      expect(await listener.waitFor(`u:${t.user.id}`)).toBe(true);
    } finally {
      await listener.close();
    }
    sync();
    // The leaver's open page is told why, not just "logged out" (the sessions are revoked, yet the access reason wins).
    const open = await t.browser.get(`${HR}/me/training`);
    expect(open.status).toBe(401);
    expect(open.body).toMatchObject({ code: "session_ended", reason: "access_ended" });
    const after = await dbRow(t.staffId);
    expect(after.tv).toBe(before.tv + 1);
    expect(after.lwd).toBe(today());
    expect(after.status).toBe("NOTICE"); // the job makes it EXITED
    expect((await ownerExec("SELECT count(*)::int AS n FROM session WHERE user_id = $1::uuid AND revoked_at IS NULL", [t.user.id])).rows[0].n).toBe(0);
    expect(
      (await ownerExec("SELECT count(*)::int AS n FROM refresh_token rt JOIN session s ON s.id = rt.session_id WHERE s.user_id = $1::uuid AND rt.revoked_at IS NULL AND rt.used_at IS NULL", [t.user.id])).rows[0].n,
    ).toBe(0);
    expect((await t.browser.get(`${HR}/me/training`)).status).toBe(401);
    const fresh = await w.hrm.browser.get(`${EX}/${exit.id}`);
    const again = await w.hrm.browser.post(`${EX}/${exit.id}/end-access`, { version: fresh.body.exit.version, reason: "Terminated for cause again" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("access_already_ended");
    const change = await w.hrm.browser.post(`${EX}/${exit.id}/last-working-date`, { version: fresh.body.exit.version, lastWorkingDate: addDays(today(), 4), reason: "Too late to change" });
    expect(change.body.code).toBe("access_already_ended");
    const withdraw = await w.hrm.browser.post(`${EX}/${exit.id}/withdraw`, { version: fresh.body.exit.version, reason: "Too late to withdraw" });
    expect(withdraw.body.code).toBe("access_already_ended");
    // A person whose access has ended cannot log in again.
    expect((await new Browser(ctx.app).login(t.user.username, t.user.password)).status).toBe(403);
  });

  it("nobody ends or moves their own exit: 403 own_record", async () => {
    const hrLeaver = await loginAs(ctx, { roles: ["hr_manager"] });
    const exit = await recorded(w.hrm, await staffIdOf(hrLeaver.user.id));
    const res = await hrLeaver.browser.post(`${EX}/${exit.id}/end-access`, { version: exit.version, reason: "Ending my own access" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("own_record");
    expect((await hrLeaver.browser.post(`${EX}/${exit.id}/last-working-date`, { version: exit.version, lastWorkingDate: today(), reason: "Changing my own date" })).body.code).toBe("own_record");
  });
});

describe("clearance", () => {
  const clear = (who, exit, item, body = { outcome: "CLEAR", note: null }) => who.browser.post(`${EX}/${exit.id}/clearance/${item.id}/clear`, body);
  const itemOf = (exit, name) => exit.clearance.find((c) => c.item === name);

  it("the function of each item clears it: a nurse's department by the nursing superintendent, a doctor's by a head of department, IT, stores, accounts and HR by theirs; the others are 403 clearance_not_yours", async () => {
    const itAdmin = await loginAs(ctx, { roles: ["it_admin"] });
    const nurse = await newStaff(ctx, { departmentId: w.dept1.id });
    const doctor = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: w.dept1.id });
    const nurseExit = await recorded(w.hrm, nurse.id);
    const doctorExit = await recorded(w.hrm, doctor.id);
    // Department: the nurse's by the nursing superintendent only.
    expect((await clear(w.hod1, nurseExit, itemOf(nurseExit, "DEPARTMENT"))).body.code).toBe("clearance_not_yours");
    expect((await clear(w.hrm, nurseExit, itemOf(nurseExit, "DEPARTMENT"))).body.code).toBe("clearance_not_yours");
    const cleared = await clear(w.ns, nurseExit, itemOf(nurseExit, "DEPARTMENT"));
    expect(cleared.status).toBe(200);
    expect(cleared.body.item).toMatchObject({ item: "DEPARTMENT", state: "CLEARED", outcome: "CLEAR" });
    // The doctor's by a head of department (the department has one), not the nursing superintendent or HR.
    expect((await clear(w.ns, doctorExit, itemOf(doctorExit, "DEPARTMENT"))).body.code).toBe("clearance_not_yours");
    expect((await clear(w.hrm, doctorExit, itemOf(doctorExit, "DEPARTMENT"))).body.code).toBe("clearance_not_yours");
    expect((await clear(w.hod1, doctorExit, itemOf(doctorExit, "DEPARTMENT"))).status).toBe(200);
    // IT, stores, accounts, HR.
    expect((await clear(w.hrm, nurseExit, itemOf(nurseExit, "IT"))).body.code).toBe("clearance_not_yours");
    expect((await clear(itAdmin, nurseExit, itemOf(nurseExit, "IT"))).status).toBe(200);
    expect((await clear(billing, nurseExit, itemOf(nurseExit, "STORES"))).body.code).toBe("clearance_not_yours");
    expect((await clear(storeKeeper, nurseExit, itemOf(nurseExit, "STORES"))).status).toBe(200);
    expect((await clear(storeKeeper, nurseExit, itemOf(nurseExit, "ACCOUNTS"))).body.code).toBe("clearance_not_yours");
    const dues = await clear(billing, nurseExit, itemOf(nurseExit, "ACCOUNTS"), { outcome: "DUES_NOTED", note: "Uniform deposit not returned" });
    expect(dues.body.item).toMatchObject({ outcome: "DUES_NOTED" });
    expect((await clear(billing, nurseExit, itemOf(nurseExit, "HR"))).body.code).toBe("clearance_not_yours");
    expect((await clear(w.hrm, nurseExit, itemOf(nurseExit, "HR"))).status).toBe(200);
    // Already cleared: 409. Dues noted needs a note: 422.
    expect((await clear(w.hrm, nurseExit, itemOf(nurseExit, "HR"))).status).toBe(409);
    expect((await clear(billing, doctorExit, itemOf(doctorExit, "ACCOUNTS"), { outcome: "DUES_NOTED", note: null })).status).toBe(422);
    const full = await w.hrm.browser.get(`${EX}/${nurseExit.id}`);
    expect(full.body.exit).toMatchObject({ clearanceComplete: true, clearanceCleared: 5 });
    // A guessed item id and an unknown exit are 404.
    expect((await w.hrm.browser.post(`${EX}/${nurseExit.id}/clearance/${randomUUID()}/clear`, { outcome: "CLEAR", note: null })).status).toBe(404);
    expect((await w.hrm.browser.post(`${EX}/${randomUUID()}/clearance/${randomUUID()}/clear`, { outcome: "CLEAR", note: null })).status).toBe(404);
  });

  it("a department with no head is cleared by HR; HR reopens a cleared item with a reason; the leaver never clears or reopens an item of their own exit", async () => {
    const bare = await createDepartment(ctx.prisma);
    const doctor = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: bare.id });
    const exit = await recorded(w.hrm, doctor.id);
    expect((await clear(w.hod1, exit, itemOf(exit, "DEPARTMENT"))).body.code).toBe("clearance_not_yours");
    expect((await clear(w.hrm, exit, itemOf(exit, "DEPARTMENT"))).status).toBe(200);
    expect((await w.hod1.browser.post(`${EX}/${exit.id}/clearance/${itemOf(exit, "DEPARTMENT").id}/reopen`, { reason: "Handover not complete yet" })).status).toBe(403);
    const reopened = await w.hrm.browser.post(`${EX}/${exit.id}/clearance/${itemOf(exit, "DEPARTMENT").id}/reopen`, { reason: "Handover not complete yet" });
    expect(reopened.status).toBe(200);
    expect(itemOf(reopened.body.exit, "DEPARTMENT")).toMatchObject({ state: "WAITING", outcome: null });
    expect((await w.hrm.browser.post(`${EX}/${exit.id}/clearance/${itemOf(exit, "IT").id}/reopen`, { reason: "It was never cleared" })).status).toBe(409);
    // The leaver (an HR manager; the HR item is HR's) never clears or reopens their own item.
    const hrLeaver = await loginAs(ctx, { roles: ["hr_manager"] });
    const own = await recorded(w.hrm, await staffIdOf(hrLeaver.user.id));
    const mine = await clear(hrLeaver, own, itemOf(own, "HR"));
    expect(mine.status).toBe(403);
    expect(mine.body.code).toBe("own_record");
    expect(itemOf((await hrLeaver.browser.get(`${EX}/${own.id}`)).body.exit, "HR").youCanClear).toBe(false);
    expect((await clear(w.hrm, own, itemOf(own, "HR"))).status).toBe(200); // another HR manager does
    const reopenOwn = await hrLeaver.browser.post(`${EX}/${own.id}/clearance/${itemOf(own, "HR").id}/reopen`, { reason: "Reopening my own item" });
    expect(reopenOwn.body.code).toBe("own_record");
  });

  it("the Clearance list shows a function only its items (no exit kind, no note), and never the person's own exit", async () => {
    const nurse = await newStaff(ctx, { departmentId: w.dept1.id });
    const exit = await recorded(w.hrm, nurse.id, { kind: "TERMINATION", note: "Secret reason for terminating" });
    const mineNs = await w.ns.browser.post(`${HR}/clearance/search`, {});
    expect(mineNs.status).toBe(200);
    const row = mineNs.body.items.find((i) => i.exitId === exit.id);
    expect(row).toMatchObject({ item: "DEPARTMENT", state: "WAITING", staff: { id: nurse.id }, lastWorkingDate: exit.lastWorkingDate, accessEnded: false });
    expect(mineNs.body.items.filter((i) => i.exitId === exit.id).map((i) => i.item)).toEqual(["DEPARTMENT"]);
    expect(Object.keys(row).sort()).toEqual(["accessEnded", "clearedAt", "clearedByName", "exitId", "id", "item", "lastWorkingDate", "outcome", "staff", "state"]);
    expect(JSON.stringify(mineNs.body)).not.toContain("Secret reason");
    const store = await storeKeeper.browser.post(`${HR}/clearance/search`, { item: "STORES" });
    expect(store.body.items.some((i) => i.exitId === exit.id && i.item === "STORES")).toBe(true);
    expect(store.body.items.every((i) => i.item === "STORES")).toBe(true);
    // Someone with no clearing function (the medical superintendent reads exits but does not clear) is refused by the permission.
    expect((await w.ms.browser.post(`${HR}/clearance/search`, {})).status).toBe(403);
    await clear(w.ns, exit, exit.clearance[0]);
    const done = await w.ns.browser.post(`${HR}/clearance/search`, { state: "CLEARED" });
    expect(done.body.items.find((i) => i.exitId === exit.id)).toMatchObject({ state: "CLEARED", outcome: "CLEAR" });
    expect((await w.ns.browser.post(`${HR}/clearance/search`, {})).body.items.some((i) => i.exitId === exit.id)).toBe(false);
  });
});

describe("the exit's note is private to the people who manage exits", () => {
  it("is in the answers HR gets, null for the medical superintendent and the IT administrator, never on a list or the clearance page, and never in a log line", async () => {
    const lines = [];
    const logCtx = await createTestContext({ logger: createLogger({ LOG_LEVEL: "trace" }, { write: (l) => lines.push(l) }) });
    try {
      const hr = await loginAs(logCtx, { roles: ["hr_manager"] });
      const ms = await loginAs(logCtx, { roles: ["medical_superintendent"] });
      const itAdmin = await loginAs(logCtx, { roles: ["it_admin"] });
      const secret = `Secret-${rnd()}-because-of-private-reasons`;
      const staff = await newStaff(logCtx);
      const made = await hr.browser.post(EX, { staffId: staff.id, kind: "TERMINATION", noticeGivenOn: today(), lastWorkingDate: addDays(today(), 3), note: secret }, key());
      expect(made.status).toBe(201);
      const id = made.body.exit.id;
      expect(made.body.exit.note).toBe(secret);
      expect((await hr.browser.get(`${EX}/${id}`)).body.exit.note).toBe(secret);
      const card = await hr.browser.get(`${HR}/staff/${staff.id}/exit`);
      expect(card.body.exit.note).toBe(secret);
      expect(card.body.youCan).toEqual({ record: false });
      for (const reader of [ms, itAdmin]) {
        const got = await reader.browser.get(`${EX}/${id}`);
        expect(got.status).toBe(200);
        expect(got.body.exit.note).toBeNull();
        expect(JSON.stringify(got.body)).not.toContain(secret);
        const staffCard = await reader.browser.get(`${HR}/staff/${staff.id}/exit`);
        expect(JSON.stringify(staffCard.body)).not.toContain(secret);
        expect(staffCard.body.youCan).toEqual({ record: false });
        expect(JSON.stringify((await reader.browser.post(`${EX}/search`, {})).body)).not.toContain(secret);
      }
      const list = await hr.browser.post(`${EX}/search`, {});
      expect(list.status).toBe(200);
      expect(JSON.stringify(list.body)).not.toContain(secret);
      expect(JSON.stringify((await itAdmin.browser.post(`${HR}/clearance/search`, {})).body)).not.toContain(secret);
      // A refused second exit carrying the same note, and a replay: still no note in the lines the app wrote.
      await hr.browser.post(EX, { staffId: staff.id, kind: "OTHER", noticeGivenOn: today(), lastWorkingDate: today(), note: secret }, key());
      expect(lines.length).toBeGreaterThan(0);
      expect(JSON.stringify(lines)).not.toContain(secret);
    } finally {
      await logCtx.close();
    }
  });
});

describe("the exit's rules reached through the API", () => {
  it("setting EXITED through the staff edit is refused", async () => {
    const t = await newStaff(ctx);
    const edit = await w.hrm.browser.patch(`${HR}/staff/${t.id}`, { version: 0, status: "EXITED" });
    expect(edit.status).toBe(422);
    expect((await dbRow(t.id)).status).toBe("ACTIVE");
  });
});

describe("re-authentication", () => {
  it("recording an exit and ending access now need a re-authentication within 5 minutes (403 reauth_required), then work", async () => {
    const clockCtx = await createTestContext({ clock: createClock(Date.now()) });
    try {
      const hr = await loginAs(clockCtx, { roles: ["hr_manager"] });
      const staff = await newStaff(clockCtx);
      clockCtx.clock.advance(6 * 60_000);
      const body = { staffId: staff.id, kind: "OTHER", noticeGivenOn: today(), lastWorkingDate: addDays(today(), 2), note: null };
      const stale = await hr.browser.post(EX, body, key());
      expect(stale.status).toBe(403);
      expect(stale.body.code).toBe("reauth_required");
      expect((await reauth(clockCtx, hr.browser, hr.user)).status).toBe(204);
      const ok = await hr.browser.post(EX, body, key());
      expect(ok.status).toBe(201);
      // Ending access now, a fresh login that then waits 6 minutes.
      const hr2 = await loginAs(clockCtx, { roles: ["hr_manager"] });
      const staff2 = await newStaff(clockCtx);
      const made2 = await hr2.browser.post(EX, { ...body, staffId: staff2.id }, key());
      expect(made2.status).toBe(201);
      clockCtx.clock.advance(6 * 60_000);
      const staleEnd = await hr2.browser.post(`${EX}/${made2.body.exit.id}/end-access`, { version: made2.body.exit.version, reason: "Ending access right now" });
      expect(staleEnd.body.code).toBe("reauth_required");
    } finally {
      await clockCtx.close();
    }
  });
});

describe("D3: the last IT administrator", () => {
  const admin = async () => {
    const u = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    return { ...u, staffId: (await ownerExec("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [u.id])).rows[0].id };
  };

  it("the only administrator's exit is refused (409 last_admin) and nothing changes; with a second administrator it is allowed", async () => {
    const only = await admin();
    await keepOnlyAdmins([only.id]);
    const res = await record(w.hrm, only.staffId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("last_admin");
    expect((await dbRow(only.staffId)).status).toBe("ACTIVE");
    expect((await ownerExec("SELECT count(*)::int AS n FROM hr_staff_exit WHERE staff_id = $1::uuid", [only.staffId])).rows[0].n).toBe(0);
    const second = await admin();
    await keepOnlyAdmins([only.id, second.id]);
    expect((await record(w.hrm, only.staffId)).status).toBe(201);
  });

  it("an administrator who is leaving is not the one that remains: the other administrator's exit is refused, and the first one may still end access now", async () => {
    const a = await admin();
    const b = await admin();
    await keepOnlyAdmins([a.id, b.id]);
    const bExit = await recorded(w.hrm, b.staffId, { lastWorkingDate: addDays(today(), 40) }); // a stays: allowed
    // b's access is set to end, so b never counts as the one that remains: a cannot be recorded as leaving.
    const aTry = await w.hrm.browser.post(EX, { staffId: a.staffId, kind: "RESIGNATION", noticeGivenOn: today(), lastWorkingDate: addDays(today(), 5), note: null }, key());
    expect(aTry.status).toBe(409);
    expect(aTry.body.code).toBe("last_admin");
    sync();
    const endB = await w.hrm.browser.post(`${EX}/${bExit.id}/end-access`, { version: bExit.version, reason: "Terminated for cause today" });
    expect(endB.status).toBe(200);
    sync();
    expect((await dbRow(b.staffId)).ends).not.toBeNull();
  });
});
