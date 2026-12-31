// The database's own guarantees for training (migration training, SQLSTATE HIS40), tried directly in SQL as the app role (his_app): courses and the mandatory list written only by a holder
// of hr.training.manage, a session scheduled in the future and changed only before it starts, booking within the seats (two writers taking the last seat at once are counted one after the
// other), attendance only inside its window and never for oneself, a completion made only from an attendee who attended and with the rule's valid_until, a certificate never for oneself,
// completions never edited except to void, nothing deleted and no certificate data for reports. Each statement runs in a transaction that is rolled back; the fixtures are made as the owner.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { newStaff, nurseLogin } from "#test/leave-fixtures.js";

let ctx;
let owner;
let app;
let hr; // an HR manager: holds hr.training.manage
let hrStaffId;
let nurse; // a login with no training permission
let course; // 12 months
let session; // scheduled, 3 seats, starts in 2 days
let person; // booked on `session`
let heldSession; // started 3 hours ago, `person` booked on it
let heldAttendee;
const rnd = () => randomUUID().slice(0, 6).toUpperCase();

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  [hr, nurse] = [await loginAs(ctx, { roles: ["hr_manager"] }), await nurseLogin(ctx)];
  hrStaffId = (await ownerExec("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [hr.user.id])).rows[0].id;
  course = (await ownerExec("INSERT INTO hr_training_course (code, name, validity_months) VALUES ($1, 'Guard test course', 12) RETURNING id::text AS id", [`G${rnd()}`])).rows[0];
  person = await newStaff(ctx);
  session = await newSession(3);
  await ownerExec("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid)", [session.id, person.id]);
  heldSession = await newSession(3);
  heldAttendee = (await ownerExec("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid) RETURNING id::text AS id", [heldSession.id, person.id])).rows[0];
  await ownerExec("UPDATE hr_training_session SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' WHERE id = $1::uuid", [heldSession.id]);
}, 180_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await ctx?.close();
});

async function newSession(capacity = 3, courseId = course.id) {
  return (
    await ownerExec(
      "INSERT INTO hr_training_session (course_id, starts_at, ends_at, place, trainer, capacity) VALUES ($1::uuid, now() + interval '2 days', now() + interval '2 days 2 hours', 'Room', 'Trainer', $2::int) RETURNING id::text AS id",
      [courseId, capacity],
    )
  ).rows[0];
}

/** Runs fn in a transaction as `userId` on `client`; the SQLSTATE of the failure, or null. Always rolled back. */
async function as(userId, fn, client = app) {
  await client.query("BEGIN");
  try {
    if (userId) await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(client);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
  }
}
const mark = (attendeeId, attendance, result, userId) => (c) =>
  c.query(
    "UPDATE hr_training_attendee SET attendance = $2::hr_training_attendance, result = $3::hr_training_result, marked_by_id = $4::uuid, marked_at = now() WHERE id = $1::uuid",
    [attendeeId, attendance, result, userId],
  );

describe("privileges", () => {
  it("nothing is deleted, only the columns the services change are updatable, and reports read no certificate, place or reason", async () => {
    for (const table of ["hr_training_course", "hr_training_requirement", "hr_training_session", "hr_training_attendee", "hr_training_completion"]) {
      expect(await as(hr.user.id, (c) => c.query(`DELETE FROM ${table} WHERE false`)), table).toBe("42501");
    }
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_course SET code = 'CHANGED' WHERE id = $1::uuid", [course.id]))).toBe("42501");
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_attendee SET staff_id = staff_id WHERE id = $1::uuid", [heldAttendee.id]))).toBe("42501");
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_completion SET completed_on = completed_on WHERE false"))).toBe("42501");
    const priv = (
      await owner.query(
        `SELECT has_column_privilege('his_report', 'hr_training_completion', 'issuer', 'SELECT') AS issuer, has_column_privilege('his_report', 'hr_training_completion', 'certificate_no', 'SELECT') AS cert,
                  has_column_privilege('his_report', 'hr_training_completion', 'void_reason', 'SELECT') AS reason, has_column_privilege('his_report', 'hr_training_session', 'place', 'SELECT') AS place,
                  has_column_privilege('his_report', 'hr_training_completion', 'valid_until', 'SELECT') AS valid, has_column_privilege('his_report', 'hr_training_session', 'capacity', 'SELECT') AS capacity`,
      )
    ).rows[0];
    expect(priv).toEqual({ issuer: false, cert: false, reason: false, place: false, valid: true, capacity: true });
  });
});

describe("courses and the mandatory list", () => {
  it("are written by a holder of hr.training.manage only, with a code and a validity that fit", async () => {
    const insert = (code, months = 12) => (c) => c.query("INSERT INTO hr_training_course (code, name, validity_months) VALUES ($1, 'A real course', $2::int)", [code, months]);
    expect(await as(hr.user.id, insert(`G${rnd()}`))).toBeNull();
    expect(await as(nurse.user.id, insert(`G${rnd()}`))).toBe("HIS40");
    expect(await as(hr.user.id, insert("lower"))).toBe("23514");
    expect(await as(hr.user.id, insert(`G${rnd()}`, 0))).toBe("23514");
    expect(await as(hr.user.id, insert(`G${rnd()}`, 121))).toBe("23514");
    expect(await as(hr.user.id, insert(`G${rnd()}`, null))).toBeNull(); // never expires
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_course SET name = 'Renamed course', version = version + 1 WHERE id = $1::uuid", [course.id]))).toBeNull();
    expect(await as(nurse.user.id, (c) => c.query("UPDATE hr_training_course SET active = false WHERE id = $1::uuid", [course.id]))).toBe("HIS40");
  });

  it("have one mandatory row per course and designation, with 'everyone' counted as one value", async () => {
    const designation = (await ownerExec("SELECT id::text AS id FROM designation ORDER BY code LIMIT 1")).rows[0].id;
    const c = (await ownerExec("INSERT INTO hr_training_course (code, name, validity_months) VALUES ($1, 'Pair course', 12) RETURNING id::text AS id", [`G${rnd()}`])).rows[0].id;
    const add = (d) => (cl) => cl.query("INSERT INTO hr_training_requirement (course_id, designation_id) VALUES ($1::uuid, $2::uuid)", [c, d]);
    expect(await as(nurse.user.id, add(designation))).toBe("HIS40");
    await ownerExec("INSERT INTO hr_training_requirement (course_id, designation_id) VALUES ($1::uuid, $2::uuid), ($1::uuid, NULL)", [c, designation]);
    expect(await as(hr.user.id, add(designation))).toBe("23505");
    expect(await as(hr.user.id, add(null))).toBe("23505");
  });
});

describe("a session", () => {
  const insert = (starts, ends, over = {}) => (c) =>
    c.query(`INSERT INTO hr_training_session (course_id, starts_at, ends_at, place, trainer, capacity, status) VALUES ($1::uuid, ${starts}, ${ends}, 'Room', 'Trainer', $2::int, $3::hr_training_session_status)`, [
      course.id,
      over.capacity ?? 3,
      over.status ?? "SCHEDULED",
    ]);
  it("is scheduled in the future, as SCHEDULED, within 12 hours and 1 to 200 seats, by a holder of hr.training.manage", async () => {
    expect(await as(hr.user.id, insert("now() + interval '1 day'", "now() + interval '1 day 3 hours'"))).toBeNull();
    expect(await as(hr.user.id, insert("now() - interval '1 hour'", "now() + interval '1 hour'"))).toBe("HIS40");
    expect(await as(hr.user.id, insert("now() + interval '1 day'", "now() + interval '1 day 3 hours'", { status: "HELD" }))).toBe("HIS40");
    expect(await as(nurse.user.id, insert("now() + interval '1 day'", "now() + interval '1 day 3 hours'"))).toBe("HIS40");
    expect(await as(hr.user.id, insert("now() + interval '1 day'", "now() + interval '1 day 13 hours'"))).toBe("23514");
    expect(await as(hr.user.id, insert("now() + interval '1 day'", "now() + interval '1 day' - interval '1 hour'"))).toBe("23514");
    expect(await as(hr.user.id, insert("now() + interval '1 day'", "now() + interval '1 day 2 hours'", { capacity: 0 }))).toBe("23514");
    expect(await as(hr.user.id, insert("now() + interval '1 day'", "now() + interval '1 day 2 hours'", { capacity: 201 }))).toBe("23514");
  });

  it("changes only before it starts and never below the people booked; is held only after it started with somebody marked; is cancelled only before it starts, with a reason, by the one cancelling", async () => {
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_session SET place = 'Auditorium', capacity = 3 WHERE id = $1::uuid", [session.id]))).toBeNull();
    const two = await newSession(5);
    await ownerExec("INSERT INTO hr_training_attendee (session_id, staff_id) SELECT $1::uuid, id FROM (SELECT id FROM staff ORDER BY id LIMIT 2) s", [two.id]);
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_session SET capacity = 1 WHERE id = $1::uuid", [two.id]))).toBe("HIS40");
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_session SET capacity = 2 WHERE id = $1::uuid", [two.id]))).toBeNull();
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_session SET place = 'Started' WHERE id = $1::uuid", [heldSession.id]))).toBe("HIS40"); // already started
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_session SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1::uuid", [session.id]))).toBe("HIS40");
    expect(await as(nurse.user.id, (c) => c.query("UPDATE hr_training_session SET place = 'Mine' WHERE id = $1::uuid", [session.id]))).toBe("HIS40");
    // HELD
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_session SET status = 'HELD' WHERE id = $1::uuid", [session.id]))).toBe("HIS40"); // not started
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_session SET status = 'HELD' WHERE id = $1::uuid", [heldSession.id]))).toBe("HIS40"); // nobody marked
    expect(
      await as(hr.user.id, async (c) => {
        await mark(heldAttendee.id, "ATTENDED", null, hr.user.id)(c);
        await c.query("UPDATE hr_training_session SET status = 'HELD' WHERE id = $1::uuid", [heldSession.id]);
      }),
    ).toBeNull();
    // CANCELLED
    const cancel = (id, reason, by) => (c) =>
      c.query("UPDATE hr_training_session SET status = 'CANCELLED', cancel_reason = $2, cancelled_by_id = $3::uuid, cancelled_at = now() WHERE id = $1::uuid", [id, reason, by]);
    expect(await as(hr.user.id, cancel(session.id, "The trainer is unwell", hr.user.id))).toBeNull();
    expect(await as(hr.user.id, cancel(session.id, "short", hr.user.id))).toBe("23514");
    expect(await as(hr.user.id, cancel(session.id, "The trainer is unwell", nurse.user.id))).toBe("HIS40"); // stamps the one cancelling
    expect(await as(hr.user.id, cancel(heldSession.id, "The trainer is unwell", hr.user.id))).toBe("HIS40"); // already started
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_session SET status = 'SCHEDULED' WHERE id = $1::uuid", [heldSession.id]))).toBe("HIS40");
  });
});

describe("booking within the seats", () => {
  it("refuses a full session, a person who left, who does not work here or is already booked, a started or cancelled session, and by someone without the permission", async () => {
    const small = await newSession(1);
    const [a, b] = [await newStaff(ctx), await newStaff(ctx)];
    const book = (sessionId, staffId) => (c) => c.query("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid)", [sessionId, staffId]);
    expect(await as(nurse.user.id, book(small.id, a.id))).toBe("HIS40");
    expect(await as(hr.user.id, book(small.id, a.id))).toBeNull();
    await ownerExec("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid)", [small.id, a.id]);
    expect(await as(hr.user.id, book(small.id, b.id))).toBe("HIS40"); // full
    const roomy = await newSession(5);
    await ownerExec("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid)", [roomy.id, a.id]);
    expect(await as(hr.user.id, book(roomy.id, a.id))).toBe("23505"); // the same person twice
    const left = await newStaff(ctx, { status: "NOTICE", lastWorkingDate: "2000-01-01" });
    const gone = await newStaff(ctx, { status: "SUSPENDED" });
    expect(await as(hr.user.id, book(roomy.id, left.id))).toBe("HIS40");
    expect(await as(hr.user.id, book(roomy.id, gone.id))).toBe("HIS40");
    expect(await as(hr.user.id, book(heldSession.id, b.id))).toBe("HIS40"); // started
    const cancelled = await newSession(5);
    await ownerExec("UPDATE hr_training_session SET status = 'CANCELLED', cancel_reason = 'Cancelled for the test', cancelled_by_id = his_current_user_id(), cancelled_at = now() WHERE id = $1::uuid", [cancelled.id]);
    expect(await as(hr.user.id, book(cancelled.id, b.id))).toBe("HIS40");
    expect(await as(hr.user.id, async (c) => {
      await book(roomy.id, b.id)(c);
      await c.query("UPDATE hr_training_attendee SET removed_at = now(), removed_by_id = $2::uuid WHERE session_id = $1::uuid AND staff_id = $3::uuid", [roomy.id, hr.user.id, b.id]);
      await book(roomy.id, b.id)(c); // taken off, so booked again
    })).toBeNull();
  });

  it("counts two writers taking the last seat one after the other: the second waits for the first, then is refused", async () => {
    const last = await newSession(1);
    const [a, b] = [await newStaff(ctx), await newStaff(ctx)];
    const second = new pg.Client({ connectionString: testDb().appUrl });
    await second.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.user_id', $1, true)", [hr.user.id]);
      await app.query("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid)", [last.id, a.id]);
      await second.query("BEGIN");
      await second.query("SELECT set_config('app.user_id', $1, true)", [hr.user.id]);
      let secondDone = false;
      const waiting = second
        .query("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid)", [last.id, b.id])
        .then(() => null, (e) => e.code)
        .finally(() => (secondDone = true));
      await new Promise((r) => setTimeout(r, 400));
      expect(secondDone).toBe(false); // waiting on the session's row lock
      await app.query("COMMIT");
      expect(await waiting).toBe("HIS40");
    } finally {
      await second.query("ROLLBACK").catch(() => {});
      await app.query("ROLLBACK").catch(() => {});
      await second.end();
    }
    expect((await owner.query("SELECT count(*)::int AS n FROM hr_training_attendee WHERE session_id = $1::uuid AND removed_at IS NULL", [last.id])).rows[0].n).toBe(1);
  });

  it("takes a person off only before the session starts and only while not marked, stamped", async () => {
    const s = await newSession(3);
    const p = await newStaff(ctx);
    const row = (await ownerExec("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid) RETURNING id::text AS id", [s.id, p.id])).rows[0];
    const off = (id, by) => (c) => c.query("UPDATE hr_training_attendee SET removed_at = now(), removed_by_id = $2::uuid WHERE id = $1::uuid", [id, by]);
    expect(await as(hr.user.id, off(row.id, hr.user.id))).toBeNull();
    expect(await as(hr.user.id, off(row.id, nurse.user.id))).toBe("HIS40"); // stamps who
    expect(await as(nurse.user.id, off(row.id, nurse.user.id))).toBe("HIS40");
    expect(await as(hr.user.id, off(heldAttendee.id, hr.user.id))).toBe("HIS40"); // started
  });
});

describe("attendance", () => {
  it("is recorded after the start, by a holder of hr.training.manage, stamped, as Attended or Absent (a result only with Attended)", async () => {
    expect(await as(hr.user.id, mark(heldAttendee.id, "ATTENDED", "PASSED", hr.user.id))).toBeNull();
    expect(await as(hr.user.id, mark(heldAttendee.id, "ABSENT", null, hr.user.id))).toBeNull();
    expect(await as(hr.user.id, mark(heldAttendee.id, "ABSENT", "PASSED", hr.user.id))).toBe("23514"); // an absent person has no result
    expect(await as(hr.user.id, mark(heldAttendee.id, "NOT_MARKED", null, hr.user.id))).toBe("HIS40"); // a mark cannot be taken back
    expect(await as(nurse.user.id, mark(heldAttendee.id, "ATTENDED", null, nurse.user.id))).toBe("HIS40");
    expect(await as(hr.user.id, mark(heldAttendee.id, "ATTENDED", null, nurse.user.id))).toBe("HIS40"); // the mark stamps the one marking
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_attendee SET attendance = 'ATTENDED', marked_by_id = $2::uuid, marked_at = now() - interval '1 day' WHERE id = $1::uuid", [heldAttendee.id, hr.user.id]))).toBe("HIS40");
  });

  it("is refused before the session starts and after 7 days from its end", async () => {
    const future = await newSession(3);
    const p = await newStaff(ctx);
    const row = (await ownerExec("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid) RETURNING id::text AS id", [future.id, p.id])).rows[0];
    expect(await as(hr.user.id, mark(row.id, "ATTENDED", null, hr.user.id))).toBe("HIS40");
    // exactly 7 x 24 hours after the end is still inside the window (both ends inclusive), a second later is not
    await ownerExec("UPDATE hr_training_session SET starts_at = now() - interval '7 days 4 hours', ends_at = now() - interval '7 days 2 hours' WHERE id = $1::uuid", [future.id]);
    expect(await as(hr.user.id, mark(row.id, "ATTENDED", null, hr.user.id))).toBe("HIS40");
    await ownerExec("UPDATE hr_training_session SET starts_at = now() - interval '6 days', ends_at = now() - interval '5 days 22 hours' WHERE id = $1::uuid", [future.id]);
    expect(await as(hr.user.id, mark(row.id, "ATTENDED", null, hr.user.id))).toBeNull();
    expect((await owner.query("SELECT hr_training_attendance_open('SCHEDULED', now() - interval '200 hours', now() - interval '168 hours', now()) AS o")).rows[0].o).toBe(true); // the last instant
    expect((await owner.query("SELECT hr_training_attendance_open('SCHEDULED', now() - interval '200 hours', now() - interval '168 hours 1 second', now()) AS o")).rows[0].o).toBe(false);
    expect((await owner.query("SELECT hr_training_attendance_open('CANCELLED', now() - interval '3 hours', now() - interval '1 hour', now()) AS o")).rows[0].o).toBe(false);
  });

  it("is never recorded for the caller's own record", async () => {
    const own = await newSession(3);
    const row = (await ownerExec("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid) RETURNING id::text AS id", [own.id, hrStaffId])).rows[0];
    await ownerExec("UPDATE hr_training_session SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' WHERE id = $1::uuid", [own.id]);
    expect(await as(hr.user.id, mark(row.id, "ATTENDED", null, hr.user.id))).toBe("HIS40");
    const other = await loginAs(ctx, { roles: ["hr_executive"] });
    expect(await as(other.user.id, mark(row.id, "ATTENDED", null, other.user.id))).toBeNull(); // another holder marks HR
  });
});

describe("completions", () => {
  const sessionCompletion = (attendeeId, sessionId, staffId, on, until) => (c) =>
    c.query(
      "INSERT INTO hr_training_completion (staff_id, course_id, completed_on, valid_until, source, session_id, attendee_id) VALUES ($1::uuid, $2::uuid, $3::date, $4::date, 'SESSION', $5::uuid, $6::uuid)",
      [staffId, course.id, on, until, sessionId, attendeeId],
    );
  it("a session completion exists only for a person who attended and passed, on the session's date, with the rule's valid_until; the database makes it from the mark", async () => {
    const s = await newSession(3);
    const p = await newStaff(ctx);
    const row = (await ownerExec("INSERT INTO hr_training_attendee (session_id, staff_id) VALUES ($1::uuid, $2::uuid) RETURNING id::text AS id", [s.id, p.id])).rows[0];
    await ownerExec("UPDATE hr_training_session SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' WHERE id = $1::uuid", [s.id]);
    const day = (await owner.query("SELECT hospital_date(starts_at)::text AS d, hr_training_valid_until(hospital_date(starts_at), 12)::text AS u FROM hr_training_session WHERE id = $1::uuid", [s.id])).rows[0];
    expect(await as(hr.user.id, sessionCompletion(row.id, s.id, p.id, day.d, day.u))).toBe("HIS40"); // not marked
    expect(
      await as(hr.user.id, async (c) => {
        await mark(row.id, "ATTENDED", "FAILED", hr.user.id)(c);
        await sessionCompletion(row.id, s.id, p.id, day.d, day.u)(c);
      }),
    ).toBe("HIS40"); // failed
    expect(
      await as(hr.user.id, async (c) => {
        await mark(row.id, "ATTENDED", "PASSED", hr.user.id)(c);
        const made = (await c.query("SELECT completed_on::text AS on, valid_until::text AS until, source::text AS source FROM hr_training_completion WHERE attendee_id = $1::uuid", [row.id])).rows;
        if (made.length !== 1 || made[0].on !== day.d || made[0].until !== day.u || made[0].source !== "SESSION") throw Object.assign(new Error("not made"), { code: "NOTMADE" });
      }),
    ).toBeNull();
    // made by hand with a wrong date or valid_until, after the mark, is refused (the database already made the right one: a second is also a duplicate)
    expect(
      await as(hr.user.id, async (c) => {
        await c.query("UPDATE hr_training_attendee SET attendance = 'ATTENDED', marked_by_id = $2::uuid, marked_at = now() WHERE id = $1::uuid", [row.id, hr.user.id]);
        await c.query("UPDATE hr_training_completion SET voided_at = now(), voided_by_id = $2::uuid, void_reason = 'voided for the test' WHERE attendee_id = $1::uuid", [row.id, hr.user.id]);
        await sessionCompletion(row.id, s.id, p.id, day.d, "2099-01-01")(c);
      }),
    ).toBe("HIS40");
  });

  it("a certificate from outside: with the rule's valid_until, not in the future, never for the caller's own record, by a holder of hr.training.manage", async () => {
    const p = await newStaff(ctx);
    const insert = (staffId, on, until) => (c) =>
      c.query(
        "INSERT INTO hr_training_completion (staff_id, course_id, completed_on, valid_until, source, issuer, certificate_no) VALUES ($1::uuid, $2::uuid, $3::date, $4::date, 'EXTERNAL', 'Issuer', $5)",
        [staffId, course.id, on, until, `N-${rnd()}`],
      );
    const rule = (on) => owner.query("SELECT hr_training_valid_until($1::date, 12)::text AS u", [on]).then((r) => r.rows[0].u);
    const on = (await owner.query("SELECT (hospital_today() - 5)::text AS d")).rows[0].d;
    expect(await as(hr.user.id, insert(p.id, on, await rule(on)))).toBeNull();
    expect(await as(hr.user.id, insert(p.id, on, null))).toBe("HIS40"); // valid_until missing although the course expires
    expect(await as(hr.user.id, insert(p.id, on, "2099-12-31"))).toBe("HIS40");
    const future = (await owner.query("SELECT (hospital_today() + 1)::text AS d")).rows[0].d;
    expect(await as(hr.user.id, insert(p.id, future, await rule(future)))).toBe("HIS40");
    expect(await as(hr.user.id, insert(hrStaffId, on, await rule(on)))).toBe("HIS40"); // for oneself
    expect(await as(nurse.user.id, insert(p.id, on, await rule(on)))).toBe("HIS40");
  });

  it("never expires when the course has no validity (valid_until must be null); a never-expiring course with a valid_until is refused", async () => {
    const forever = (await ownerExec("INSERT INTO hr_training_course (code, name, validity_months) VALUES ($1, 'No expiry course', NULL) RETURNING id::text AS id", [`G${rnd()}`])).rows[0];
    const p = await newStaff(ctx);
    const insert = (until) => (c) =>
      c.query("INSERT INTO hr_training_completion (staff_id, course_id, completed_on, valid_until, source, issuer, certificate_no) VALUES ($1::uuid, $2::uuid, hospital_today(), $3::date, 'EXTERNAL', 'Issuer', 'F-1')", [p.id, forever.id, until]);
    expect(await as(hr.user.id, insert(null))).toBeNull();
    expect(await as(hr.user.id, insert("2099-01-01"))).toBe("HIS40");
  });

  it("is never edited: only voided once, with a reason, stamped, and never by the person it is about", async () => {
    const p = await newStaff(ctx);
    const row = (
      await ownerExec(
        "INSERT INTO hr_training_completion (staff_id, course_id, completed_on, valid_until, source, issuer, certificate_no) VALUES ($1::uuid, $2::uuid, hospital_today(), hr_training_valid_until(hospital_today(), 12), 'EXTERNAL', 'Issuer', $3) RETURNING id::text AS id",
        [p.id, course.id, `V-${rnd()}`],
      )
    ).rows[0];
    const void_ = (by, reason = "Entered by mistake") => (c) =>
      c.query("UPDATE hr_training_completion SET voided_at = now(), voided_by_id = $2::uuid, void_reason = $3 WHERE id = $1::uuid", [row.id, by, reason]);
    expect(await as(hr.user.id, void_(hr.user.id))).toBeNull();
    expect(await as(hr.user.id, void_(nurse.user.id))).toBe("HIS40"); // stamps who
    expect(await as(nurse.user.id, void_(nurse.user.id))).toBe("HIS40"); // not a holder
    expect(await as(hr.user.id, void_(hr.user.id, ""))).toBe("23514");
    expect(await as(hr.user.id, async (c) => { await void_(hr.user.id)(c); await void_(hr.user.id)(c); })).toBe("HIS40"); // twice
    const mine = (
      await ownerExec(
        "INSERT INTO hr_training_completion (staff_id, course_id, completed_on, valid_until, source, issuer, certificate_no) VALUES ($1::uuid, $2::uuid, hospital_today(), hr_training_valid_until(hospital_today(), 12), 'EXTERNAL', 'Issuer', $3) RETURNING id::text AS id",
        [hrStaffId, course.id, `M-${rnd()}`],
      )
    ).rows[0];
    expect(await as(hr.user.id, (c) => c.query("UPDATE hr_training_completion SET voided_at = now(), voided_by_id = $2::uuid, void_reason = 'Not mine to void' WHERE id = $1::uuid", [mine.id, hr.user.id]))).toBe("HIS40");
  });

  it("an external certificate is one per person, course and day while it stands", async () => {
    const p = await newStaff(ctx);
    const insert = (c) =>
      c.query("INSERT INTO hr_training_completion (staff_id, course_id, completed_on, valid_until, source, issuer, certificate_no) VALUES ($1::uuid, $2::uuid, hospital_today(), hr_training_valid_until(hospital_today(), 12), 'EXTERNAL', 'Issuer', 'D-1')", [p.id, course.id]);
    await ownerExec("INSERT INTO hr_training_completion (staff_id, course_id, completed_on, valid_until, source, issuer, certificate_no) VALUES ($1::uuid, $2::uuid, hospital_today(), hr_training_valid_until(hospital_today(), 12), 'EXTERNAL', 'Issuer', 'D-0')", [p.id, course.id]);
    expect(await as(hr.user.id, insert)).toBe("23505");
  });
});
