// The database's own guarantees for leave and shift swaps (migration workforce_leave_swaps, SQLSTATE HIS39), tried directly in SQL as the app role (his_app): who may ask for leave,
// who decides it (never the person; the nursing superintendent, the head of the person's department or the HR manager), no overlapping leave, shifts made ON_LEAVE and covers added
// only under an approved leave, a swap agreed only by the other person, nothing deleted and no reason for reports. Each statement runs in a transaction that is rolled back.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { createDepartment, createTestContext, ownerClient, testDb } from "#test/helpers.js";
import { key, monday, nurseLogin, personLogin, publishedRoster } from "#test/leave-fixtures.js";
import { rosterWorld } from "#test/roster-fixtures.js";

let ctx;
let w;
let owner;
let app;
let nurse; // a nurse with a WAITING leave
let doctor; // a doctor of dept1 with a WAITING leave
let leaveOf; // staff id -> WAITING leave id
let entry; // the nurse's published MORNING shift (day 1 of next week): { id, rosterId }
let other; // a second nurse (the swap partner)
let third; // a third nurse
let swapId;
const SECRET = `private-reason-${Math.random().toString(36).slice(2, 10)}`;
const farFrom = () => addDays(monday(1), 28);

beforeAll(async () => {
  ctx = await createTestContext();
  w = await rosterWorld(ctx);
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  [nurse, other, third] = [await nurseLogin(ctx), await nurseLogin(ctx), await nurseLogin(ctx)];
  doctor = await personLogin(ctx, { departmentId: w.dept1.id });
  leaveOf = new Map();
  for (const [who, from] of [[nurse, farFrom()], [doctor, farFrom()]]) {
    const res = await who.browser.post("/api/v1/hr/me/leave", { type: "CASUAL", from, to: from, reason: who === nurse ? SECRET : null, covers: [] }, key());
    if (res.status !== 201) throw new Error(`leave: ${res.status} ${res.body?.code}`);
    leaveOf.set(who.staffId, res.body.leave.id);
  }
  const { roster } = await publishedRoster(ctx, w.ns, [
    { staffId: nurse.staffId, day: 1, shift: "MORNING" },
    { staffId: other.staffId, day: 2, shift: "MORNING" },
  ]);
  entry = { id: roster.entries.find((e) => e.staff.id === nurse.staffId).id, rosterId: roster.id };
  const sw = await nurse.browser.post("/api/v1/hr/swaps", { entryId: entry.id, partnerStaffId: other.staffId, partnerEntryId: roster.entries.find((e) => e.staff.id === other.staffId).id }, key());
  if (sw.status !== 201) throw new Error(`swap: ${sw.status} ${sw.body?.code}`);
  swapId = sw.body.swap.id;
}, 180_000);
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
const decideSql = (id, uid, status = "APPROVED") => (c) =>
  c.query("UPDATE hr_leave SET status = $2::hr_leave_status, decided_by_id = $3::uuid, decided_at = now() WHERE id = $1::uuid", [id, status, uid]);
const insertLeave = (staffId, from, to) => (c) =>
  c.query("INSERT INTO hr_leave (staff_id, type, from_date, to_date) VALUES ($1::uuid, 'CASUAL', $2::date, $3::date)", [staffId, from, to]);

describe("who decides a leave (WF14)", () => {
  it("is the nursing superintendent for a nurse, the head of the person's department for a doctor, else the HR manager", async () => {
    const dept = await createDepartment(ctx.prisma);
    const lone = await personLogin(ctx, { departmentId: dept.id }); // a department with no head of department
    const q = async (id) => (await owner.query("SELECT hr_leave_decider($1::uuid) AS d", [id])).rows[0].d;
    expect(await q(nurse.staffId)).toBe("NS");
    expect(await q(doctor.staffId)).toBe("HOD");
    expect(await q(lone.staffId)).toBe("HR");
  });

  it("decides a nurse's leave: the nursing superintendent only, not a head of department or the HR manager", async () => {
    const id = leaveOf.get(nurse.staffId);
    expect(await as(w.ns.user.id, decideSql(id, w.ns.user.id))).toBeNull();
    expect(await as(w.hod1.user.id, decideSql(id, w.hod1.user.id))).toBe("HIS39");
    expect(await as(w.hrm.user.id, decideSql(id, w.hrm.user.id))).toBe("HIS39");
  });

  it("decides a doctor's leave: the head of the doctor's own department, never another department's head, nor the nursing superintendent", async () => {
    const id = leaveOf.get(doctor.staffId);
    expect(await as(w.hod1.user.id, decideSql(id, w.hod1.user.id))).toBeNull();
    expect(await as(w.hod2.user.id, decideSql(id, w.hod2.user.id))).toBe("HIS39");
    expect(await as(w.ns.user.id, decideSql(id, w.ns.user.id))).toBe("HIS39");
  });

  it("is never the person themself, even when they hold the deciding role (the HR manager's own leave)", async () => {
    const res = await w.hrm.browser.post("/api/v1/hr/me/leave", { type: "CASUAL", from: farFrom(), to: farFrom(), reason: null, covers: [] }, key());
    expect(res.status).toBe(201);
    const mine = res.body.leave.id;
    expect(await as(w.hrm.user.id, decideSql(mine, w.hrm.user.id))).toBe("HIS39");
    // the decision must also stamp the decider: another person's name is refused
    expect(await as(w.ns.user.id, decideSql(leaveOf.get(nurse.staffId), w.hrm.user.id))).toBe("HIS39");
  });
});

describe("a leave's insert", () => {
  it("is made by the person or a holder of hr.leave.record, as WAITING, for people who work here", async () => {
    const from = addDays(farFrom(), 10);
    expect(await as(nurse.user.id, insertLeave(nurse.staffId, from, from))).toBeNull();
    expect(await as(w.hrm.user.id, insertLeave(nurse.staffId, from, from))).toBeNull(); // HR records for someone
    expect(await as(third.user.id, insertLeave(nurse.staffId, from, from))).toBe("HIS39"); // someone else's
    expect(await as(null, insertLeave(nurse.staffId, from, from))).not.toBeNull();
  });

  it("refuses overlapping leave of one person while it waits or is approved (exclusion constraint)", async () => {
    const from = farFrom();
    expect(await as(nurse.user.id, insertLeave(nurse.staffId, from, from))).toBe("23P01");
    expect(await as(nurse.user.id, insertLeave(nurse.staffId, addDays(from, -1), from))).toBe("23P01");
    expect(await as(nurse.user.id, insertLeave(nurse.staffId, addDays(from, 1), addDays(from, 2)))).toBeNull();
  });

  it("cannot be deleted by the app role", async () => {
    expect(await as(nurse.user.id, (c) => c.query("DELETE FROM hr_leave WHERE id = $1::uuid", [leaveOf.get(nurse.staffId)]))).toBe("42501");
    expect(await as(nurse.user.id, (c) => c.query("DELETE FROM hr_shift_swap WHERE id = $1::uuid", [swapId]))).toBe("42501");
    expect(await as(nurse.user.id, (c) => c.query("DELETE FROM hr_leave_cover"))).toBe("42501");
  });
});

describe("shifts on leave", () => {
  it("becomes ON_LEAVE only under an approved leave that holds the date, and a cover is added only for an approved leave", async () => {
    const waiting = leaveOf.get(nurse.staffId);
    const toLeave = (id) => (c) => c.query("UPDATE hr_roster_entry SET status = 'ON_LEAVE', leave_id = $2::uuid WHERE id = $1::uuid", [entry.id, id]);
    expect(await as(w.ns.user.id, toLeave(waiting))).toBe("HIS39"); // still waiting
    expect(
      await as(w.ns.user.id, async (c) => {
        await decideSql(waiting, w.ns.user.id)(c);
        await toLeave(waiting)(c); // approved for another date: the shift's date is not held
      }),
    ).toBe("HIS39");
    expect(
      await as(w.ns.user.id, (c) =>
        c.query(
          `INSERT INTO hr_roster_entry (roster_id, staff_id, date, shift, starts_at, ends_at, status, source, leave_id)
           SELECT roster_id, $2::uuid, date, shift, starts_at, ends_at, 'ON_DUTY', 'COVER', $3::uuid FROM hr_roster_entry WHERE id = $1::uuid`,
          [entry.id, third.staffId, waiting],
        ),
      ),
    ).toBe("HIS39");
  });

  it("tells the roster test (hr_staff_on_leave) true only for approved leave", async () => {
    const date = farFrom();
    const q = () => owner.query("SELECT hr_staff_on_leave($1::uuid, $2::date) AS on", [nurse.staffId, date]).then((r) => r.rows[0].on);
    expect(await q()).toBe(false); // waiting
    const id = leaveOf.get(nurse.staffId);
    await owner.query("BEGIN");
    try {
      await owner.query("SELECT set_config('app.user_id', $1, true)", [w.ns.user.id]);
      await owner.query("UPDATE hr_leave SET status = 'APPROVED', decided_by_id = $2::uuid, decided_at = now() WHERE id = $1::uuid", [id, w.ns.user.id]);
      expect(await q()).toBe(true);
      expect((await owner.query("SELECT hr_staff_on_leave($1::uuid, $2::date) AS on", [nurse.staffId, addDays(date, 1)])).rows[0].on).toBe(false);
    } finally {
      await owner.query("ROLLBACK");
    }
  });
});

describe("a shift swap", () => {
  const agree = (uid) => (c) => c.query("UPDATE hr_shift_swap SET status = 'AGREED', agreed_by_id = $2::uuid, agreed_at = now() WHERE id = $1::uuid", [swapId, uid]);

  it("is agreed or declined by the other person only: not the proposer, not a third person, not the keeper", async () => {
    expect(await as(other.user.id, agree(other.user.id))).toBeNull();
    expect(await as(nurse.user.id, agree(nurse.user.id))).toBe("HIS39");
    expect(await as(third.user.id, agree(third.user.id))).toBe("HIS39");
    expect(await as(w.ns.user.id, agree(w.ns.user.id))).toBe("HIS39");
    expect(await as(other.user.id, agree(third.user.id))).toBe("HIS39"); // stamped with someone else's name
    const decline = (uid) => (c) => c.query("UPDATE hr_shift_swap SET status = 'DECLINED' WHERE id = $1::uuid", [swapId]).then(() => uid);
    expect(await as(third.user.id, decline(third.user.id))).toBe("HIS39");
    expect(await as(other.user.id, decline(other.user.id))).toBeNull();
  });

  it("changes hands only under an agreed swap, and is approved only by the keeper who is neither person, with the shifts exchanged", async () => {
    const hand = (c) => c.query("UPDATE hr_roster_entry SET staff_id = $2::uuid, source = 'SWAP' WHERE id = $1::uuid", [entry.id, other.staffId]);
    expect(await as(w.ns.user.id, hand)).toBe("HIS39"); // PROPOSED, not agreed
    const swapUser = (c, uid) => c.query("SELECT set_config('app.user_id', $1, true)", [uid]);
    const approve = (uid) => async (c) => {
      await swapUser(c, other.user.id);
      await agree(other.user.id)(c);
      await swapUser(c, uid);
      await c.query("SET CONSTRAINTS hr_roster_entry_no_double_booking DEFERRED");
      await c.query("UPDATE hr_roster_entry SET staff_id = $2::uuid, source = 'SWAP' WHERE id = $1::uuid", [entry.id, other.staffId]);
      await c.query("UPDATE hr_roster_entry SET staff_id = $2::uuid, source = 'SWAP' WHERE id = (SELECT take_entry_id FROM hr_shift_swap WHERE id = $1::uuid)", [swapId, nurse.staffId]);
      await c.query("UPDATE hr_shift_swap SET status = 'APPROVED', decided_by_id = $2::uuid, decided_at = now() WHERE id = $1::uuid", [swapId, uid]);
    };
    expect(await as(w.ns.user.id, approve(w.ns.user.id))).toBeNull(); // the keeper approves an exchange
    expect(await as(other.user.id, approve(other.user.id))).toBe("HIS39"); // a person in the swap cannot approve it
    expect(await as(third.user.id, approve(third.user.id))).toBe("HIS39");
  });
});

describe("what reports and the audit trail hold", () => {
  it("his_report reads no reason or cancel reason, and no cover list beyond ids", async () => {
    const { rows } = await owner.query(
      `SELECT has_column_privilege('his_report', 'hr_leave', 'reason', 'SELECT') AS reason, has_column_privilege('his_report', 'hr_leave', 'cancel_reason', 'SELECT') AS cancel,
              has_column_privilege('his_report', 'hr_leave', 'from_date', 'SELECT') AS dates, has_column_privilege('his_report', 'hr_shift_swap', 'decline_note', 'SELECT') AS note`,
    );
    expect(rows[0]).toEqual({ reason: false, cancel: false, dates: true, note: false });
  });

  it("keeps the reason out of the audit trail (field names, not values)", async () => {
    const { rows } = await owner.query("SELECT count(*)::int AS n FROM audit_event a WHERE a::text LIKE '%' || $1 || '%'", [SECRET]);
    expect(rows[0].n).toBe(0);
  });
});
