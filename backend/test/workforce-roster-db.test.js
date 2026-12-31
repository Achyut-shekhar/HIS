// The database's own guarantees for staffing norms and rosters (migration workforce_rosters, SQLSTATE HIS39), tried directly in SQL as the app role (his_app): the shift bounds
// the same as the shared rule, the double-booking exclusion constraint across rosters, a roster that is a draft for a keeper in an allowed week, shifts only for people who can be
// rostered with the bounds of their shift, a published roster that changes only by an amendment, a leave or a swap, publishing with every shortfall acknowledged, norms never
// changed, nothing deleted, nothing for reports beyond counts. Each statement runs in a transaction that is rolled back.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rosterShiftBounds, ROSTER_SHIFTS } from "@his/shared/roster-rules";
import { addDays } from "@his/shared/dates";
import { createTestContext, ownerClient, testDb } from "#test/helpers.js";
import { addShifts, makeRoster, monday, newStaff, rosterWorld, setNorm, unitWithBeds } from "#test/roster-fixtures.js";

let ctx;
let w;
let owner;
let app;
let unit; // a ward with no beds
let draft; // an empty DRAFT roster of the unit for next week
let published; // a PUBLISHED roster of another unit with one shift: { roster, nurse, entryId }
let nurse;
const wk = monday(1);
const NO_ONE = null;

beforeAll(async () => {
  ctx = await createTestContext();
  w = await rosterWorld(ctx);
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  unit = await unitWithBeds(ctx, { beds: 0 });
  nurse = await newStaff(ctx);
  draft = await makeRoster(w.ns, { unitId: unit.id }, wk);
  const unit2 = await unitWithBeds(ctx, { beds: 0 });
  const pnurse = await newStaff(ctx);
  const r2 = await makeRoster(w.ns, { unitId: unit2.id }, wk);
  const filled = await addShifts(w.ns, r2, [{ staffId: pnurse.id, date: addDays(wk, 1), shift: "MORNING" }]);
  const pub = await w.ns.browser.post("/api/v1/hr/rosters/" + filled.id + "/publish", { version: filled.version, acknowledgements: [] }, { "Idempotency-Key": crypto.randomUUID() });
  published = { roster: pub.body.roster, nurse: pnurse, entryId: pub.body.roster.entries[0].id, unit: unit2 };
}, 120_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await ctx?.close();
});

/** Runs fn in a transaction as `userId` (null: nobody acting); the SQLSTATE of the failure, or null. Always rolled back. */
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
const NS = () => w.ns.user.id;
const HOD1 = () => w.hod1.user.id;

const insertEntry = (rosterId, staffId, date, shift, extra = {}) => (c) =>
  c.query(
    `INSERT INTO hr_roster_entry (roster_id, staff_id, date, shift, starts_at, ends_at, status, source, leave_id)
     VALUES ($1, $2, $3::date, $4::hr_roster_shift, ${extra.starts ?? "hr_shift_starts_at($3::date, $4::hr_roster_shift)"}, ${extra.ends ?? "hr_shift_ends_at($3::date, $4::hr_roster_shift)"},
             $5::hr_roster_entry_status, $6::hr_roster_entry_source, $7::uuid)`,
    [rosterId, staffId, date, shift, extra.status ?? "ON_DUTY", extra.source ?? "PLANNED", extra.leaveId ?? null],
  );

describe("the shift bounds", () => {
  it("are the same in SQL as in the shared rule: every shift on days around midnight IST and a week's change of month, the NIGHT shift across midnight and the GENERAL shift", async () => {
    const dates = ["2026-12-27", "2026-12-28", "2027-02-28", "2027-03-01", "2028-02-29", wk, addDays(wk, 6)];
    for (const date of dates) {
      for (const shift of ROSTER_SHIFTS) {
        const { rows } = await owner.query("SELECT hr_shift_starts_at($1::date, $2::hr_roster_shift) AS s, hr_shift_ends_at($1::date, $2::hr_roster_shift) AS e", [date, shift]);
        const b = rosterShiftBounds({ date, shift });
        expect([date, shift, rows[0].s.toISOString(), rows[0].e.toISOString()]).toEqual([date, shift, b.start, b.end]);
      }
    }
    const night = rosterShiftBounds({ date: "2026-12-27", shift: "NIGHT" });
    expect(night).toMatchObject({ start: "2026-12-27T14:30:00.000Z", end: "2026-12-28T02:30:00.000Z" }); // 20:00 IST to 08:00 IST the next day
    expect(rosterShiftBounds({ date: "2026-12-27", shift: "GENERAL" })).toMatchObject({ start: "2026-12-27T03:30:00.000Z", end: "2026-12-27T11:30:00.000Z" });
  });

  it("are kept in the table's columns: a shift with other bounds is refused", async () => {
    expect(await as(NS(), insertEntry(draft.id, nurse.id, addDays(wk, 1), "MORNING", { ends: "hr_shift_ends_at($3::date, $4::hr_roster_shift) + interval '1 hour'" }))).toBe("HIS39");
    expect(await as(NS(), insertEntry(draft.id, nurse.id, addDays(wk, 1), "MORNING"))).toBeNull();
  });
});

describe("the double-booking exclusion constraint", () => {
  it("exists, covers every roster, ignores shifts on leave and shifts taken off, and is deferrable", async () => {
    const { rows } = await owner.query(
      "SELECT pg_get_constraintdef(oid) AS def, condeferrable FROM pg_constraint WHERE conname = 'hr_roster_entry_no_double_booking' AND contype = 'x'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].def).toMatch(/staff_id WITH =/);
    expect(rows[0].def).toMatch(/tstzrange\(starts_at, ends_at, '\[\)'::text\) WITH &&/);
    expect(rows[0].def).toMatch(/status = 'ON_DUTY'::hr_roster_entry_status.*removed_at IS NULL/);
    expect(rows[0].condeferrable).toBe(true);
  });

  it("refuses one person on two overlapping shifts of two rosters (23P01), and lets back-to-back shifts stand", async () => {
    const staff = await newStaff(ctx, { departmentId: w.dept1.id });
    const dr = await makeRoster(w.hod1, { departmentId: w.dept1.id }, wk);
    const code = await as(NS(), async (c) => {
      await insertEntry(draft.id, staff.id, addDays(wk, 2), "MORNING")(c);
      await c.query("SELECT set_config('app.user_id', $1, true)", [HOD1()]);
      await insertEntry(dr.id, staff.id, addDays(wk, 2), "GENERAL")(c); // 09:00 to 17:00 overlaps 08:00 to 14:00
    });
    expect(code).toBe("23P01");
    const touching = await as(NS(), async (c) => {
      await insertEntry(draft.id, staff.id, addDays(wk, 2), "MORNING")(c);
      await c.query("SELECT set_config('app.user_id', $1, true)", [HOD1()]);
      await insertEntry(dr.id, staff.id, addDays(wk, 2), "EVENING")(c);
    });
    expect(touching).toBeNull();
  });

  it("refuses a change of hands without an agreed swap, deferred or not (the exchange itself, with its deferred constraint, is tried in workforce-leave-db.test.js)", async () => {
    const wk3 = monday(3);
    const a = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: w.dept1.id });
    const b = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: w.dept1.id });
    const r = await makeRoster(w.hod1, { departmentId: w.dept1.id }, wk3);
    const filled = await addShifts(w.hod1, r, [
      { staffId: a.id, date: addDays(wk3, 3), shift: "MORNING" }, // 08:00 to 14:00
      { staffId: b.id, date: addDays(wk3, 3), shift: "GENERAL" }, // 09:00 to 17:00: overlaps it, so mid-exchange one person holds both
    ]);
    const publish = await w.hod1.browser.post(`/api/v1/hr/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] }, { "Idempotency-Key": crypto.randomUUID() });
    expect(publish.status).toBe(200);
    const ea = filled.entries.find((e) => e.staff.id === a.id).id;
    const eb = filled.entries.find((e) => e.staff.id === b.id).id;
    const exchange = (deferred) => async (c) => {
      if (deferred) await c.query("SET CONSTRAINTS hr_roster_entry_no_double_booking DEFERRED");
      await c.query("UPDATE hr_roster_entry SET staff_id = $2::uuid, source = 'SWAP' WHERE id = $1::uuid", [ea, b.id]);
      await c.query("UPDATE hr_roster_entry SET staff_id = $2::uuid, source = 'SWAP' WHERE id = $1::uuid", [eb, a.id]);
      await c.query("SET CONSTRAINTS hr_roster_entry_no_double_booking IMMEDIATE");
    };
    expect(await as(HOD1(), exchange(false))).toBe("HIS39");
    expect(await as(HOD1(), exchange(true))).toBe("HIS39");
  });

  it("does not count a shift on leave or taken off the roster", async () => {
    const staff = await newStaff(ctx);
    const code = await as(NS(), async (c) => {
      await insertEntry(draft.id, staff.id, addDays(wk, 4), "EVENING")(c);
      await c.query("UPDATE hr_roster_entry SET removed_at = now(), removed_by_id = his_current_user_id() WHERE staff_id = $1::uuid", [staff.id]);
      await insertEntry(draft.id, staff.id, addDays(wk, 4), "EVENING")(c); // the same shift again once it is off
    });
    expect(code).toBeNull();
  });
});

describe("a roster (HIS39)", () => {
  const insertRoster = (unitId, deptId, week) => (c) => c.query("INSERT INTO hr_roster (unit_id, department_id, week_start) VALUES ($1::uuid, $2::uuid, $3::date)", [unitId, deptId, week]);

  it("is made as a draft by its keeper for this week to 8 weeks ahead, on a Monday, for a unit or a department", async () => {
    const fresh = await unitWithBeds(ctx, { beds: 0 });
    expect(await as(NS(), insertRoster(fresh.id, null, monday(8)))).toBeNull();
    expect(await as(NS(), insertRoster(fresh.id, null, monday(9)))).toBe("HIS39");
    expect(await as(NS(), insertRoster(fresh.id, null, monday(-1)))).toBe("HIS39");
    expect(await as(NS(), insertRoster(fresh.id, null, addDays(monday(1), 1)))).toBe("23514"); // not a Monday
    expect(await as(NS(), insertRoster(fresh.id, w.dept1.id, monday(1)))).toBe("23514"); // a unit and a department
    expect(await as(NS(), insertRoster(null, null, monday(1)))).toBe("HIS39"); // a scope of neither is no one's to keep (and the CHECK is behind it)
    expect(await as(NS(), insertRoster(null, w.dept1.id, monday(1)))).toBe("HIS39"); // the nursing superintendent keeps units, not departments
    expect(await as(HOD1(), insertRoster(fresh.id, null, monday(1)))).toBe("HIS39");
    expect(await as(HOD1(), insertRoster(null, w.dept1.id, monday(4)))).toBeNull();
    expect(await as(w.hod2.user.id, insertRoster(null, w.dept1.id, monday(1)))).toBe("HIS39"); // another department's head
    expect(await as(w.hrm.user.id, insertRoster(fresh.id, null, monday(1)))).toBe("HIS39");
    expect(await as(NO_ONE, insertRoster(fresh.id, null, monday(1)))).not.toBeNull();
  });

  it("is one per scope and week", async () => {
    expect(await as(NS(), insertRoster(unit.id, null, wk))).toBe("23505");
  });

  it("is published with every shortfall acknowledged, by its keeper, stamped, and never goes back", async () => {
    const fresh = await unitWithBeds(ctx, { beds: 0 });
    const r = await makeRoster(w.ns, { unitId: fresh.id }, wk);
    await setNorm(w.ns, { unitId: fresh.id }, { shift: "MORNING", minimumStaff: 1, validFrom: addDays(wk, 6) });
    const publish = (c) => c.query("UPDATE hr_roster SET status = 'PUBLISHED', published_at = now(), published_by_id = his_current_user_id(), version = version + 1 WHERE id = $1::uuid", [r.id]);
    expect(await as(NS(), publish)).toBe("HIS39"); // one shortfall, not acknowledged
    expect(
      await as(NS(), async (c) => {
        await c.query("INSERT INTO hr_roster_ack (roster_id, date, shift, required, rostered, note) VALUES ($1::uuid, $2::date, 'MORNING', 1, 0, 'Locum arranged by phone')", [r.id, addDays(wk, 6)]);
        await publish(c);
      }),
    ).toBeNull();
    expect(
      await as(NS(), async (c) => {
        await c.query("INSERT INTO hr_roster_ack (roster_id, date, shift, required, rostered, note) VALUES ($1::uuid, $2::date, 'MORNING', 1, 0, 'Locum arranged by phone')", [r.id, addDays(wk, 6)]);
        await c.query("SELECT set_config('app.user_id', $1, true)", [w.hod1.user.id]);
        await publish(c);
      }),
    ).toBe("HIS39"); // not the keeper
    // a published roster never goes back, never changes its week, version only goes up
    expect(await as(NS(), (c) => c.query("UPDATE hr_roster SET status = 'DRAFT', published_at = NULL, published_by_id = NULL WHERE id = $1::uuid", [published.roster.id]))).toBe("HIS39");
    expect(await as(NS(), (c) => c.query("UPDATE hr_roster SET version = version - 1 WHERE id = $1::uuid", [published.roster.id]))).toBe("HIS39");
    expect(await as(NS(), (c) => c.query("UPDATE hr_roster SET week_start = week_start + 7 WHERE id = $1::uuid", [published.roster.id]))).toBe("42501"); // no such column privilege
    expect(await as(NS(), (c) => c.query("DELETE FROM hr_roster WHERE id = $1::uuid", [published.roster.id]))).toBe("42501");
  });

  it("an acknowledgement is by the keeper, for a date of the week, with a note of at least 10 characters, and is never changed", async () => {
    const ack = (user, date, note) => async (c) => {
      await c.query("SELECT set_config('app.user_id', $1, true)", [user]);
      await c.query("INSERT INTO hr_roster_ack (roster_id, date, shift, required, rostered, note) VALUES ($1::uuid, $2::date, 'MORNING', 1, 0, $3)", [draft.id, date, note]);
    };
    expect(await as(NS(), ack(NS(), addDays(wk, 1), "Locum arranged by phone"))).toBeNull();
    expect(await as(NS(), ack(NS(), addDays(wk, 1), "short"))).toBe("23514");
    expect(await as(NS(), ack(NS(), addDays(wk, 8), "Locum arranged by phone"))).toBe("HIS39"); // outside the week
    expect(await as(NS(), ack(HOD1(), addDays(wk, 1), "Locum arranged by phone"))).toBe("HIS39");
    expect(await as(NS(), (c) => c.query("UPDATE hr_roster_ack SET note = 'Changed my mind here'"))).toBe("42501");
  });
});

describe("a shift on a roster (HIS39)", () => {
  it("is for a person who can be rostered, inside the roster's week, in a shift the roster uses, by its keeper", async () => {
    const exited = await newStaff(ctx, { status: "EXITED", lastWorkingDate: addDays(wk, -30) });
    const suspended = await newStaff(ctx, { status: "SUSPENDED" });
    const leaving = await newStaff(ctx, { status: "NOTICE", lastWorkingDate: addDays(wk, 1) });
    const doctor = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: w.dept1.id });
    expect(await as(NS(), insertEntry(draft.id, exited.id, addDays(wk, 1), "MORNING"))).toBe("HIS39");
    expect(await as(NS(), insertEntry(draft.id, suspended.id, addDays(wk, 1), "MORNING"))).toBe("HIS39");
    expect(await as(NS(), insertEntry(draft.id, leaving.id, addDays(wk, 1), "MORNING"))).toBeNull(); // the last working day itself
    expect(await as(NS(), insertEntry(draft.id, leaving.id, addDays(wk, 2), "MORNING"))).toBe("HIS39"); // after it
    expect(await as(NS(), insertEntry(draft.id, doctor.id, addDays(wk, 1), "MORNING"))).toBe("HIS39"); // not a nursing designation
    expect(await as(NS(), insertEntry(draft.id, nurse.id, addDays(wk, 7), "MORNING"))).toBe("HIS39"); // outside the week
    expect(await as(NS(), insertEntry(draft.id, nurse.id, addDays(wk, 1), "GENERAL"))).toBe("HIS39"); // a unit roster has no GENERAL shift
    expect(await as(HOD1(), insertEntry(draft.id, nurse.id, addDays(wk, 1), "MORNING"))).toBe("HIS39"); // not the keeper
    expect(await as(w.hrm.user.id, insertEntry(draft.id, nurse.id, addDays(wk, 1), "MORNING"))).toBe("HIS39");
    expect(await as(NO_ONE, insertEntry(draft.id, nurse.id, addDays(wk, 1), "MORNING"))).not.toBeNull();
  });

  it("is a department's own staff on a department roster, by that department's head", async () => {
    const own = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: w.dept1.id });
    const elsewhere = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: w.dept2.id });
    const dr = await makeRoster(w.hod1, { departmentId: w.dept1.id }, monday(2));
    expect(await as(HOD1(), insertEntry(dr.id, own.id, addDays(monday(2), 1), "GENERAL"))).toBeNull();
    expect(await as(HOD1(), insertEntry(dr.id, elsewhere.id, addDays(monday(2), 1), "GENERAL"))).toBe("HIS39");
    expect(await as(w.hod2.user.id, insertEntry(dr.id, own.id, addDays(monday(2), 1), "GENERAL"))).toBe("HIS39");
    expect(await as(NS(), insertEntry(dr.id, own.id, addDays(monday(2), 1), "GENERAL"))).toBe("HIS39");
  });

  it("is added to a PUBLISHED roster only as an amendment with its reason, or as a cover for a leave; a swap and a leave change only what they should", async () => {
    const extra = await newStaff(ctx);
    const r = published.roster;
    const on = addDays(wk, 2);
    expect(await as(NS(), insertEntry(r.id, extra.id, on, "EVENING"))).toBe("HIS39"); // PLANNED on a published roster
    expect(await as(NS(), insertEntry(r.id, extra.id, on, "EVENING", { source: "AMENDED" }))).toBe("HIS39"); // no amendment row
    expect(
      await as(NS(), async (c) => {
        await c.query("INSERT INTO hr_roster_amendment (roster_id, reason) VALUES ($1::uuid, 'Short of staff that evening')", [r.id]);
        await insertEntry(r.id, extra.id, on, "EVENING", { source: "AMENDED" })(c);
      }),
    ).toBeNull();
    expect(
      await as(HOD1(), async (c) => {
        await c.query("INSERT INTO hr_roster_amendment (roster_id, reason) VALUES ($1::uuid, 'Short of staff that evening')", [r.id]);
      }),
    ).toBe("HIS39"); // not the keeper
    expect(await as(NS(), insertEntry(r.id, extra.id, on, "EVENING", { source: "COVER" }))).toBe("HIS39"); // a cover names its leave
    expect(await as(NS(), insertEntry(r.id, extra.id, on, "EVENING", { source: "COVER", leaveId: crypto.randomUUID() }))).toBe("HIS39"); // no such approved leave (the real cover is tried in workforce-leave-db.test.js)
    // the shift of the published roster: a leave puts it ON_LEAVE (with the leave named, nothing else); a swap changes the person with source SWAP
    const onLeave = (leaveId, extraSet = "") => (c) => c.query(`UPDATE hr_roster_entry SET status = 'ON_LEAVE', leave_id = $2::uuid ${extraSet} WHERE id = $1::uuid`, [published.entryId, leaveId]);
    expect(await as(NS(), onLeave(null))).toBe("HIS39"); // a leave is named
    expect(await as(NS(), onLeave(crypto.randomUUID()))).toBe("HIS39"); // no such approved leave (the real one is tried in workforce-leave-db.test.js)
    expect(await as(NS(), onLeave(crypto.randomUUID(), ", source = 'SWAP'"))).toBe("HIS39");
    const swapTo = (source) => (c) => c.query("UPDATE hr_roster_entry SET staff_id = $2::uuid, source = $3::hr_roster_entry_source WHERE id = $1::uuid", [published.entryId, extra.id, source]);
    expect(await as(NS(), swapTo("SWAP"))).toBe("HIS39"); // no agreed swap (tried in workforce-leave-db.test.js)
    expect(await as(NS(), swapTo("PLANNED"))).toBe("HIS39");
    const exited = await newStaff(ctx, { status: "EXITED", lastWorkingDate: addDays(wk, -30) });
    expect(await as(NS(), (c) => c.query("UPDATE hr_roster_entry SET staff_id = $2::uuid, source = 'SWAP' WHERE id = $1::uuid", [published.entryId, exited.id]))).toBe("HIS39");
    // nothing else of a shift changes, and a shift is never deleted
    expect(await as(NS(), (c) => c.query("UPDATE hr_roster_entry SET date = date + 1 WHERE id = $1::uuid", [published.entryId]))).toBe("42501");
    expect(await as(NS(), (c) => c.query("DELETE FROM hr_roster_entry WHERE id = $1::uuid", [published.entryId]))).toBe("42501");
    // taking a shift off a published roster needs an amendment
    const takeOff = (c) => c.query("UPDATE hr_roster_entry SET removed_at = now(), removed_by_id = his_current_user_id() WHERE id = $1::uuid", [published.entryId]);
    expect(await as(NS(), takeOff)).toBe("HIS39");
    expect(
      await as(NS(), async (c) => {
        await c.query("INSERT INTO hr_roster_amendment (roster_id, reason) VALUES ($1::uuid, 'Nurse went home unwell')", [r.id]);
        await takeOff(c);
      }),
    ).toBeNull();
  });

  it("moves the roster's version up with every change of a shift", async () => {
    const staff = await newStaff(ctx);
    const rows = [];
    await as(NS(), async (c) => {
      const before = (await c.query("SELECT version FROM hr_roster WHERE id = $1::uuid", [draft.id])).rows[0].version;
      await insertEntry(draft.id, staff.id, addDays(wk, 5), "MORNING")(c);
      rows.push(before, (await c.query("SELECT version FROM hr_roster WHERE id = $1::uuid", [draft.id])).rows[0].version);
    });
    expect(rows[1]).toBe(rows[0] + 1);
  });
});

describe("staffing norms (HIS39)", () => {
  const insertNorm = (unitId, deptId, shift = "NIGHT") => (c) =>
    c.query("INSERT INTO hr_staffing_norm (unit_id, department_id, shift, patients_per_staff, minimum_staff, valid_from) VALUES ($1::uuid, $2::uuid, $3::hr_roster_shift, NULL, 2, hospital_today())", [unitId, deptId, shift]);

  it("are set by whoever keeps the scope, never changed and never deleted", async () => {
    expect(await as(NS(), insertNorm(unit.id, null))).toBeNull();
    expect(await as(HOD1(), insertNorm(null, w.dept1.id, "GENERAL"))).toBeNull();
    expect(await as(HOD1(), insertNorm(unit.id, null))).toBe("HIS39");
    expect(await as(NS(), insertNorm(null, w.dept1.id, "GENERAL"))).toBe("HIS39");
    expect(await as(w.hod2.user.id, insertNorm(null, w.dept1.id, "GENERAL"))).toBe("HIS39");
    expect(await as(w.hrm.user.id, insertNorm(unit.id, null))).toBe("HIS39");
    expect(await as(NS(), insertNorm(unit.id, null, "GENERAL"))).toBe("23514"); // a unit has no GENERAL shift
    expect(await as(NS(), insertNorm(unit.id, w.dept1.id))).toBe("23514");
    expect(await as(NS(), async (c) => {
      await insertNorm(unit.id, null)(c);
      await c.query("UPDATE hr_staffing_norm SET minimum_staff = 1");
    })).toBe("42501");
    expect(await as(NS(), (c) => c.query("DELETE FROM hr_staffing_norm"))).toBe("42501");
  });

  it("require a ratio or a minimum, within range", async () => {
    const raw = (ratio, min) => (c) =>
      c.query("INSERT INTO hr_staffing_norm (unit_id, shift, patients_per_staff, minimum_staff, valid_from) VALUES ($1::uuid, 'NIGHT', $2, $3, hospital_today())", [unit.id, ratio, min]);
    expect(await as(NS(), raw(null, 0))).toBe("23514");
    expect(await as(NS(), raw(21, 1))).toBe("23514");
    expect(await as(NS(), raw(0, 1))).toBe("23514");
    expect(await as(NS(), raw(null, 51))).toBe("23514");
    expect(await as(NS(), raw(6, 0))).toBeNull();
  });
});

describe("what reports and the rest of the app may see", () => {
  it("gives reports counts and times, never a note or the leave of a shift, and the app role no way to delete", async () => {
    const { rows } = await owner.query(
      "SELECT has_column_privilege('his_report', 'hr_roster_entry', 'note', 'SELECT') AS note, has_column_privilege('his_report', 'hr_roster_entry', 'leave_id', 'SELECT') AS leave, has_column_privilege('his_report', 'hr_roster_entry', 'starts_at', 'SELECT') AS starts, has_column_privilege('his_report', 'hr_roster_ack', 'note', 'SELECT') AS ack_note, has_table_privilege('his_app', 'hr_roster_entry', 'DELETE') AS app_delete",
    );
    expect(rows[0]).toEqual({ note: false, leave: false, starts: true, ack_note: false, app_delete: false });
  });

  it("the keeper functions agree with the login's live grants: a revoked grant keeps nothing", async () => {
    const { rows } = await owner.query("SELECT hr_user_keeps_units($1::uuid, 'hr.roster.write') AS ns, hr_user_keeps_units($2::uuid, 'hr.roster.write') AS hod, hr_user_keeps_department($2::uuid, 'hr.roster.write')::text AS dept", [NS(), HOD1()]);
    expect(rows[0]).toEqual({ ns: true, hod: false, dept: w.dept1.id });
  });
});
