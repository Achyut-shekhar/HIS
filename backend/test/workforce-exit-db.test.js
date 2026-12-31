// The database's own guarantees for exits and clearance (migration staff_exit, SQLSTATE HIS40), tried directly in SQL as the app role (his_app): an exit is recorded by a holder of
// hr.exit.manage and never about oneself, for a person who works here, with the access end the rule gives; only an OPEN exit changes (its date, its withdrawal, End access now) and only the
// system user (the nightly job) completes it, after its last working day; the staff record becomes EXITED only in the transaction that completed the exit, and never comes back; the last working
// date and the login's access end follow an exit only; a clearance item is cleared by a holder of one of its roles and never the leaver, and reopened by a holder of hr.exit.manage; nothing is
// deleted and the note is not readable by reports. The SQL rules (the access end, the clearance roles) are compared with shared/src/exit-rules.js. Each statement group runs in a transaction that
// is rolled back; fixtures are made as the owner acting as the system user.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { CLEARANCE_ITEMS, accessEndsAtFor, clearanceRoles } from "@his/shared/exit-rules";
import { createStaffUser, createTestContext, loginAs, ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { createDepartment } from "#test/helpers.js";
import { newStaff } from "#test/leave-fixtures.js";
import { staffIdOf } from "#test/roster-fixtures.js";

const SYSTEM = "4e6f11f8-7568-4f99-a722-9781243261c1";
const today = () => hospitalDate(new Date());
let ctx;
let owner;
let app;
let hr; // hr_manager: holds hr.exit.manage and hr.exit.clear
let hrStaff;
let ms; // medical superintendent: reads exits, holds neither manage nor clear
let storeKeeper;
let nurseSup;

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  [hr, ms, storeKeeper, nurseSup] = await Promise.all([
    loginAs(ctx, { roles: ["hr_manager"] }),
    loginAs(ctx, { roles: ["medical_superintendent"] }),
    loginAs(ctx, { roles: ["store_keeper"] }),
    loginAs(ctx, { roles: ["nursing_superintendent"] }),
  ]);
  hrStaff = await staffIdOf(hr.user.id);
}, 180_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await ctx?.close();
});

/** Runs fn in a transaction as `userId` on his_app; the SQLSTATE of the failure, or null. Always rolled back. */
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
/** Runs sql as the owner acting as the system user (a fixture): the rows of the last statement. */
async function plant(statements) {
  await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM]);
    let rows = [];
    for (const [sql, params] of statements) rows = (await owner.query(sql, params)).rows;
    await owner.query("COMMIT");
    return rows;
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  }
}
const ENDS = (lwd) => accessEndsAtFor(lwd);
const insertExit = (staffId, { lwd = addDays(today(), 7), notice = today(), ends = ENDS(lwd), status = "OPEN" } = {}) => (c) =>
  c.query("INSERT INTO hr_staff_exit (staff_id, kind, notice_given_on, last_working_date, access_ends_at, status) VALUES ($1::uuid, 'RESIGNATION', $2::date, $3::date, $4::timestamptz, $5::hr_exit_status)", [
    staffId,
    notice,
    lwd,
    ends,
    status,
  ]);
/** An OPEN exit with its five clearance items, planted as the system user: { id, lwd }. */
async function plantExit(staffId, { lwd = addDays(today(), 7) } = {}) {
  const [{ id }] = await plant([
    ["INSERT INTO hr_staff_exit (staff_id, kind, notice_given_on, last_working_date, access_ends_at) VALUES ($1::uuid, 'RESIGNATION', $2::date, $3::date, $4::timestamptz) RETURNING id::text AS id", [staffId, addDays(today(), -3), lwd, ENDS(lwd)]],
  ]);
  for (const item of CLEARANCE_ITEMS) await plant([["INSERT INTO hr_exit_clearance (exit_id, item) VALUES ($1::uuid, $2::hr_clearance_item)", [id, item]]]);
  return { id, lwd };
}
/** A new HR manager with a staff record of their own: { user, staffId } (an exit planted for one person stays, so each test takes its own). */
const freshHr = async () => {
  const l = await loginAs(ctx, { roles: ["hr_manager"] });
  return { user: l.user, staffId: await staffIdOf(l.user.id) };
};
const itemId = async (exitId, item) => (await ownerExec("SELECT id::text AS id FROM hr_exit_clearance WHERE exit_id = $1::uuid AND item = $2::hr_clearance_item", [exitId, item])).rows[0].id;

describe("the rules in SQL and in JS agree", () => {
  it.each(["2026-12-22", "2026-12-31", "2027-12-31", "2028-02-29", "2027-02-28", "2031-12-31"])("the access end after the last working day %s", async (lwd) => {
    const [{ ends }] = (await owner.query("SELECT to_char(hr_exit_access_end($1::date) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS ends", [lwd])).rows;
    expect(ends).toBe(accessEndsAtFor(lwd));
  });

  it("the clearance roles of every item for a nurse, a doctor with a head of department, and a doctor of a department with none", async () => {
    const withHead = await createDepartment(ctx.prisma);
    await loginAs(ctx, { roles: ["head_of_department"], departmentId: withHead.id });
    const without = await createDepartment(ctx.prisma);
    const people = [
      { who: await newStaff(ctx, { departmentId: withHead.id }), facts: { nursing: true, hasHead: true } },
      { who: await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: withHead.id }), facts: { nursing: false, hasHead: true } },
      { who: await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: without.id }), facts: { nursing: false, hasHead: false } },
      { who: await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: null }), facts: { nursing: false, hasHead: false } },
    ];
    for (const { who, facts } of people) {
      const got = (await owner.query("SELECT hr_staff_is_nursing($1::uuid) AS nursing, hr_staff_has_head($1::uuid) AS \"hasHead\"", [who.id])).rows[0];
      expect(got).toEqual(facts);
      for (const item of CLEARANCE_ITEMS) {
        const sql = (await owner.query("SELECT hr_clearance_roles($2, $1::uuid) AS roles", [who.id, item])).rows[0].roles;
        expect([...sql].sort(), item).toEqual([...clearanceRoles(item, facts)].sort());
      }
    }
  });
});

describe("recording an exit", () => {
  it("only by a holder of hr.exit.manage, never about oneself, for a person who works here, with the access end of the rule, as OPEN and today or later (the system user may plant the past)", async () => {
    const p = await newStaff(ctx);
    expect(await as(hr.user.id, insertExit(p.id))).toBeNull();
    expect(await as(ms.user.id, insertExit(p.id))).toBe("HIS40");
    expect(await as(storeKeeper.user.id, insertExit(p.id))).toBe("HIS40");
    expect(await as(hr.user.id, insertExit(hrStaff))).toBe("HIS40"); // oneself
    expect(await as(SYSTEM, insertExit(hrStaff))).toBeNull(); // the system user is nobody's own record
    const left = await newStaff(ctx, { status: "EXITED" });
    expect(await as(hr.user.id, insertExit(left.id))).toBe("HIS40");
    expect(await as(hr.user.id, insertExit(p.id, { lwd: addDays(today(), -1), notice: addDays(today(), -4) }))).toBe("HIS40");
    expect(await as(SYSTEM, insertExit(p.id, { lwd: addDays(today(), -1), notice: addDays(today(), -4) }))).toBeNull();
    expect(await as(hr.user.id, insertExit(p.id, { ends: ENDS(addDays(today(), 8)) }))).toBe("HIS40"); // not the rule's instant
    expect(await as(hr.user.id, insertExit(p.id, { status: "COMPLETED" }))).toBe("HIS40");
    expect(await as(hr.user.id, insertExit(p.id, { notice: addDays(today(), 1), lwd: addDays(today(), 7) }))).toBe("HIS40"); // a notice cannot be dated in the future
    expect(await as(SYSTEM, insertExit(p.id, { lwd: addDays(today(), 2), notice: addDays(today(), 3) }))).toBe("23514"); // before the notice
  });

  it("one OPEN exit per person (23505); the date of the rule at the turn of a year", async () => {
    const p = await newStaff(ctx);
    expect(
      await as(hr.user.id, async (c) => {
        await insertExit(p.id)(c);
        await insertExit(p.id, { lwd: addDays(today(), 9) })(c);
      }),
    ).toBe("23505");
    const lwd = `${today().slice(0, 4)}-12-31`;
    expect(await as(hr.user.id, insertExit(p.id, { lwd }))).toBeNull();
  });
});

describe("changing an exit", () => {
  it("the last working day moves by a holder of hr.exit.manage (never about oneself) to today or later with the rule's access end and a reason; no other column of the exit changes", async () => {
    const p = await newStaff(ctx);
    const me = await freshHr();
    const own = await plantExit(me.staffId);
    const e = await plantExit(p.id);
    const move = (id, lwd, { ends = ENDS(lwd), reason = "Moved by agreement" } = {}) => (c) =>
      c.query("UPDATE hr_staff_exit SET last_working_date = $2::date, access_ends_at = $3::timestamptz, change_reason = $4, version = version + 1 WHERE id = $1::uuid", [id, lwd, ends, reason]);
    expect(await as(hr.user.id, move(e.id, addDays(today(), 12)))).toBeNull();
    expect(await as(ms.user.id, move(e.id, addDays(today(), 12)))).toBe("HIS40");
    expect(await as(me.user.id, move(own.id, addDays(today(), 12)))).toBe("HIS40"); // oneself
    expect(await as(hr.user.id, move(e.id, addDays(today(), -1)))).toBe("HIS40");
    expect(await as(hr.user.id, move(e.id, addDays(today(), 12), { ends: ENDS(addDays(today(), 13)) }))).toBe("HIS40");
    expect(await as(hr.user.id, move(e.id, addDays(today(), 12), { reason: "short" }))).toBe("23514");
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_staff_exit SET change_reason = 'Only a reason here', version = version + 1 WHERE id = $1::uuid", [e.id]))).toBe("HIS40");
    for (const column of ["kind = 'OTHER'", "note = 'x'", "notice_given_on = now()::date", "staff_id = gen_random_uuid()", "created_by_id = gen_random_uuid()"]) {
      expect(await as(hr.user.id, (c) => c.query(`UPDATE hr_staff_exit SET ${column} WHERE id = $1::uuid`, [e.id])), column).toBe("42501");
    }
    expect(await as(SYSTEM, (c) => c.query("DELETE FROM hr_staff_exit WHERE id = $1::uuid", [e.id]))).toBe("42501");
  });

  it("an exit is withdrawn by a holder of hr.exit.manage (stamped, with its reason, before access ends) and is final afterwards", async () => {
    const p = await newStaff(ctx);
    const e = await plantExit(p.id);
    const withdraw = (by = hr.user.id, reason = "Decided to stay on") => (c) =>
      c.query("UPDATE hr_staff_exit SET status = 'WITHDRAWN', withdraw_reason = $3, withdrawn_at = now(), withdrawn_by_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [e.id, by, reason]);
    expect(await as(ms.user.id, withdraw(ms.user.id))).toBe("HIS40");
    expect(await as(hr.user.id, withdraw(randomUUID()))).toBe("HIS40"); // not stamped with the caller
    expect(await as(hr.user.id, withdraw(hr.user.id, "short"))).toBe("23514");
    expect(await as(hr.user.id, withdraw())).toBeNull();
    expect(
      await as(hr.user.id, async (c) => {
        await withdraw()(c);
        await c.query("UPDATE hr_staff_exit SET last_working_date = $2::date, access_ends_at = $3::timestamptz, change_reason = 'Too late to change' WHERE id = $1::uuid", [e.id, addDays(today(), 9), ENDS(addDays(today(), 9))]);
      }),
    ).toBe("HIS40");
    // A person whose access has ended (End access now, or past the access end) cannot have the exit withdrawn.
    const q = await newStaff(ctx);
    const past = await plantExit(q.id, { lwd: addDays(today(), -1) });
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_staff_exit SET status = 'WITHDRAWN', withdraw_reason = 'Too late to withdraw', withdrawn_at = now(), withdrawn_by_id = $2::uuid WHERE id = $1::uuid", [past.id, hr.user.id]))).toBe("HIS40");
  });

  it("End access now: the access end and the end instant are now, the last working day is no later than today, with a reason", async () => {
    const p = await newStaff(ctx);
    const e = await plantExit(p.id);
    const endNow = (extra = "access_ends_at = now()", lwd = today(), reason = "Terminated for cause") => (c) =>
      c.query(`UPDATE hr_staff_exit SET ended_now_reason = $3, access_ended_at = now(), ${extra}, last_working_date = $2::date WHERE id = $1::uuid`, [e.id, lwd, reason]);
    expect(await as(ms.user.id, endNow())).toBe("HIS40");
    expect(await as(hr.user.id, endNow("access_ends_at = now() + interval '1 day'"))).toBe("HIS40");
    expect(await as(hr.user.id, endNow("access_ends_at = now()", addDays(today(), 3)))).toBe("HIS40"); // the last working day becomes today
    expect(await as(hr.user.id, endNow("access_ends_at = now()", today(), "short"))).toBe("23514");
    expect(await as(hr.user.id, endNow())).toBeNull();
  });

  it("only the system user completes an exit, and only after its last working day, with the instant access ended", async () => {
    const p = await newStaff(ctx);
    const due = await plantExit(p.id, { lwd: addDays(today(), -2) });
    const notDue = await plantExit((await newStaff(ctx)).id);
    const complete = (id) => (c) => c.query("UPDATE hr_staff_exit SET status = 'COMPLETED', access_ended_at = access_ends_at WHERE id = $1::uuid", [id]);
    expect(await as(hr.user.id, complete(due.id))).toBe("HIS40");
    expect(await as(SYSTEM, complete(notDue.id))).toBe("HIS40"); // the last working day is not past
    expect(await as(SYSTEM, complete(due.id))).toBeNull();
    expect(await as(SYSTEM, (c) => c.query("UPDATE hr_staff_exit SET status = 'COMPLETED' WHERE id = $1::uuid", [due.id]))).toBe("HIS40"); // no instant access ended
  });
});

describe("the staff record", () => {
  const exited = (id) => (c) => c.query("UPDATE staff SET status = 'EXITED' WHERE id = $1::uuid", [id]);

  it("becomes EXITED only for the system user in the transaction that completed the exit after its last working day; never otherwise, and never comes back", async () => {
    const p = await newStaff(ctx);
    const due = await plantExit(p.id, { lwd: addDays(today(), -2) });
    expect(await as(SYSTEM, exited(p.id))).toBe("HIS40"); // no exit completed in this transaction
    expect(await as(hr.user.id, exited(p.id))).toBe("HIS40");
    expect(
      await as(hr.user.id, async (c) => {
        await c.query("UPDATE staff SET status = 'EXITED' WHERE id = $1::uuid", [randomUUID()]); // an unknown row: nothing
        await exited(p.id)(c);
      }),
    ).toBe("HIS40");
    expect(
      await as(SYSTEM, async (c) => {
        await c.query("UPDATE hr_staff_exit SET status = 'COMPLETED', access_ended_at = access_ends_at WHERE id = $1::uuid", [due.id]);
        await exited(p.id)(c);
      }),
    ).toBeNull();
    // Not due yet: the exit cannot be completed, so the record cannot be EXITED.
    const q = await newStaff(ctx);
    await plantExit(q.id);
    expect(await as(SYSTEM, async (c) => {
      await c.query("UPDATE hr_staff_exit SET status = 'COMPLETED', access_ended_at = access_ends_at WHERE staff_id = $1::uuid", [q.id]);
    })).toBe("HIS40");
    // A person who has left does not come back (the owner makes the fixture).
    const r = await newStaff(ctx, { status: "EXITED" });
    expect(await as(SYSTEM, (c) => c.query("UPDATE staff SET status = 'ACTIVE' WHERE id = $1::uuid", [r.id]))).toBe("HIS40");
    expect(await as(SYSTEM, (c) => c.query("UPDATE staff SET status = 'EXITED' WHERE id = $1::uuid", [r.id]))).toBeNull(); // unchanged
  });

  it("the last working date is set only with an open exit of that date, cleared only when none is open, by a holder of hr.exit.manage, never one's own", async () => {
    const p = await newStaff(ctx);
    const lwd = addDays(today(), 6);
    const setLwd = (id, d) => (c) => c.query("UPDATE staff SET last_working_date = $2::date WHERE id = $1::uuid", [id, d]);
    expect(await as(hr.user.id, setLwd(p.id, lwd))).toBe("HIS40"); // no exit
    expect(await as(SYSTEM, setLwd(p.id, lwd))).toBe("HIS40");
    expect(
      await as(hr.user.id, async (c) => {
        await insertExit(p.id, { lwd })(c);
        await setLwd(p.id, lwd)(c);
      }),
    ).toBeNull();
    expect(
      await as(hr.user.id, async (c) => {
        await insertExit(p.id, { lwd })(c);
        await setLwd(p.id, addDays(lwd, 1))(c); // not the exit's date
      }),
    ).toBe("HIS40");
    expect(
      await as(ms.user.id, async (c) => {
        await c.query("SET LOCAL ROLE his_app");
        await setLwd(p.id, lwd)(c);
      }),
    ).toBe("HIS40");
    // Cleared while an exit is open: refused.
    await plantExit(p.id, { lwd });
    await plant([["UPDATE staff SET last_working_date = $2::date WHERE id = $1::uuid", [p.id, lwd]]]); // the owner is not held to the guard
    expect(await as(hr.user.id, (c) => c.query("UPDATE staff SET last_working_date = NULL WHERE id = $1::uuid", [p.id]))).toBe("HIS40");
    // One's own date: refused.
    const me = await freshHr();
    await plantExit(me.staffId, { lwd });
    expect(await as(me.user.id, setLwd(me.staffId, lwd))).toBe("HIS40");
  });
});

describe("the login's access end", () => {
  it("changes only along with an open exit of that person (to its access end), by a holder of hr.exit.manage, never one's own; cleared only by a withdrawal in the same transaction", async () => {
    const t = await loginAs(ctx, { roles: [] });
    const tStaff = await staffIdOf(t.user.id);
    const lwd = addDays(today(), 5);
    const setEnds = (userId, ends) => (c) => c.query("UPDATE app_user SET access_ends_at = $2::timestamptz WHERE id = $1::uuid", [userId, ends]);
    expect(await as(hr.user.id, setEnds(t.user.id, ENDS(lwd)))).toBe("HIS40"); // no exit
    expect(await as(SYSTEM, setEnds(t.user.id, ENDS(lwd)))).toBe("HIS40");
    expect(
      await as(hr.user.id, async (c) => {
        await insertExit(tStaff, { lwd })(c);
        await setEnds(t.user.id, ENDS(lwd))(c);
      }),
    ).toBeNull();
    expect(
      await as(hr.user.id, async (c) => {
        await insertExit(tStaff, { lwd })(c);
        await setEnds(t.user.id, ENDS(addDays(lwd, 1)))(c);
      }),
    ).toBe("HIS40");
    expect(
      await as(ms.user.id, async (c) => {
        await setEnds(t.user.id, ENDS(lwd))(c);
      }),
    ).toBe("HIS40");
    // One's own access end (an HR manager whose own exit is open): refused.
    const me = await freshHr();
    await plantExit(me.staffId, { lwd });
    expect(await as(me.user.id, setEnds(me.user.id, ENDS(lwd)))).toBe("HIS40");
    // Cleared by a withdrawal in the same transaction.
    const e = await plantExit(tStaff, { lwd });
    await owner.query("BEGIN");
    try {
      await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM]);
      await owner.query("UPDATE app_user SET access_ends_at = $2::timestamptz WHERE id = $1::uuid", [t.user.id, ENDS(lwd)]);
      await owner.query("COMMIT");
    } catch (error) {
      await owner.query("ROLLBACK");
      throw error;
    }
    expect(await as(hr.user.id, setEnds(t.user.id, null))).toBe("HIS40"); // the exit is still open
    expect(
      await as(hr.user.id, async (c) => {
        await c.query("UPDATE hr_staff_exit SET status = 'WITHDRAWN', withdraw_reason = 'Decided to stay on', withdrawn_at = now(), withdrawn_by_id = $2::uuid WHERE id = $1::uuid", [e.id, hr.user.id]);
        await setEnds(t.user.id, null)(c);
      }),
    ).toBeNull();
  });
});

describe("clearance items", () => {
  const clear = (id, by, { outcome = "CLEAR", note = null, at = "now()" } = {}) => (c) =>
    c.query(`UPDATE hr_exit_clearance SET cleared_at = ${at}, cleared_by_id = $2::uuid, outcome = $3::hr_clearance_outcome, note = $4 WHERE id = $1::uuid`, [id, by, outcome, note]);

  it("an item is cleared by a holder of hr.exit.clear who holds one of its roles, never the leaver, stamped, with a note for dues; the system user may plant", async () => {
    const nurse = await newStaff(ctx, { departmentId: null });
    const e = await plantExit(nurse.id);
    const store = await itemId(e.id, "STORES");
    const dept = await itemId(e.id, "DEPARTMENT");
    const accounts = await itemId(e.id, "ACCOUNTS");
    expect(await as(storeKeeper.user.id, clear(store, storeKeeper.user.id))).toBeNull();
    expect(await as(hr.user.id, clear(store, hr.user.id))).toBe("HIS40"); // another function
    expect(await as(ms.user.id, clear(store, ms.user.id))).toBe("HIS40"); // no hr.exit.clear at all
    expect(await as(storeKeeper.user.id, clear(store, hr.user.id))).toBe("HIS40"); // not stamped with the caller
    expect(await as(storeKeeper.user.id, clear(store, storeKeeper.user.id, { at: "now() - interval '1 day'" }))).toBe("HIS40");
    expect(await as(nurseSup.user.id, clear(dept, nurseSup.user.id))).toBeNull(); // a nurse's department: the nursing superintendent
    expect(await as(hr.user.id, clear(dept, hr.user.id))).toBe("HIS40");
    expect(await as(SYSTEM, clear(accounts, SYSTEM))).toBeNull();
    expect(await as(SYSTEM, clear(accounts, SYSTEM, { outcome: "DUES_NOTED" }))).toBe("23514"); // dues need a note
    expect(await as(SYSTEM, clear(accounts, SYSTEM, { outcome: "DUES_NOTED", note: "Uniform deposit due" }))).toBeNull();
    // Twice: the second try is refused (a cleared item is cleared once).
    expect(
      await as(storeKeeper.user.id, async (c) => {
        await clear(store, storeKeeper.user.id)(c);
        await clear(store, storeKeeper.user.id)(c);
      }),
    ).toBe("HIS40");
  });

  it("the leaver never clears or reopens an item of their own exit, even one that is theirs by function", async () => {
    const me = await freshHr();
    const own = await plantExit(me.staffId);
    const hrItem = await itemId(own.id, "HR");
    expect(await as(me.user.id, clear(hrItem, me.user.id))).toBe("HIS40");
    await plant([["UPDATE hr_exit_clearance SET cleared_at = now(), cleared_by_id = $2::uuid, outcome = 'CLEAR' WHERE id = $1::uuid", [hrItem, SYSTEM]]]);
    expect(
      await as(me.user.id, (c) =>
        c.query("UPDATE hr_exit_clearance SET cleared_at = NULL, cleared_by_id = NULL, outcome = NULL, reopen_reason = 'Reopening my own item', reopened_at = now(), reopened_by_id = $2::uuid WHERE id = $1::uuid", [hrItem, me.user.id]),
      ),
    ).toBe("HIS40");
  });

  it("an item is reopened by a holder of hr.exit.manage (stamped, with a reason); a withdrawn exit's items are not changed; nothing is deleted and reports cannot read the note", async () => {
    const p = await newStaff(ctx);
    const e = await plantExit(p.id);
    const store = await itemId(e.id, "STORES");
    await plant([["UPDATE hr_exit_clearance SET cleared_at = now(), cleared_by_id = $2::uuid, outcome = 'CLEAR' WHERE id = $1::uuid", [store, SYSTEM]]]);
    const reopen = (by, reason = "Keys not returned yet") => (c) =>
      c.query("UPDATE hr_exit_clearance SET cleared_at = NULL, cleared_by_id = NULL, outcome = NULL, note = NULL, reopen_reason = $3, reopened_at = now(), reopened_by_id = $2::uuid WHERE id = $1::uuid", [store, by, reason]);
    expect(await as(storeKeeper.user.id, reopen(storeKeeper.user.id))).toBe("HIS40"); // clears, does not reopen
    expect(await as(hr.user.id, reopen(hr.user.id))).toBeNull();
    expect(await as(hr.user.id, reopen(randomUUID()))).toBe("HIS40");
    expect(await as(hr.user.id, reopen(hr.user.id, "short"))).toBe("23514");
    expect(
      await as(hr.user.id, async (c) => {
        await c.query("UPDATE hr_staff_exit SET status = 'WITHDRAWN', withdraw_reason = 'Decided to stay on', withdrawn_at = now(), withdrawn_by_id = $2::uuid WHERE id = $1::uuid", [e.id, hr.user.id]);
        await reopen(hr.user.id)(c);
      }),
    ).toBe("HIS40");
    expect(await as(SYSTEM, (c) => c.query("DELETE FROM hr_exit_clearance WHERE id = $1::uuid", [store]))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("UPDATE hr_exit_clearance SET item = 'IT' WHERE id = $1::uuid", [store]))).toBe("42501");
    const priv = (
      await owner.query(
        `SELECT has_column_privilege('his_report', 'hr_staff_exit', 'note', 'SELECT') AS note, has_column_privilege('his_report', 'hr_staff_exit', 'ended_now_reason', 'SELECT') AS reason,
                has_column_privilege('his_report', 'hr_staff_exit', 'withdraw_reason', 'SELECT') AS withdraw, has_column_privilege('his_report', 'hr_staff_exit', 'last_working_date', 'SELECT') AS lwd,
                has_column_privilege('his_report', 'hr_exit_clearance', 'note', 'SELECT') AS clearance_note, has_column_privilege('his_report', 'hr_exit_clearance', 'item', 'SELECT') AS item`,
      )
    ).rows[0];
    expect(priv).toEqual({ note: false, reason: false, withdraw: false, lwd: true, clearance_note: false, item: true });
  });

  it("a person is not their own administrator by another door: createStaffUser's it_admin login keeps working (the control for the guards above)", async () => {
    const u = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    expect(u.id).toBeTruthy();
  });
});
