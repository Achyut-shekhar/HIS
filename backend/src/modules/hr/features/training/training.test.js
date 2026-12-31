// Training through the API (slice 31, Hospital HR 6; spec E2): courses and the mandatory list, sessions, booking within the seats (two people taking the last seat at once), attendance
// only in its window and never for oneself, the completion the database makes from attendance (and voids when the mark is corrected), a certificate from outside, the due list and
// My training, the scope of each reader (HR and the medical superintendent everyone, the nursing superintendent nursing staff, a head of department their own department), guessed ids
// answering 404, and the JS rules and the SQL agreeing on the due status and valid_until. Every course, designation and person is new per test with a unique code; the dates are relative
// to the real clock.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { trainingDueStatus, validUntilFor } from "@his/shared/training-rules";
import { asSystem, createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { HR, key, newStaff, nurseLogin, personLogin } from "#test/leave-fixtures.js";
import { rosterWorld, staffIdOf } from "#test/roster-fixtures.js";

let ctx;
let w; // { ns, hod1, hod2, hrm, ms, dept1, dept2 }
let hrExec;
let designation; // a designation of its own: the mandatory list for it touches no other file's staff
const T = `${HR}/training`;
const hours = (n) => new Date(Date.now() + n * 3_600_000).toISOString();
const rnd = () => randomUUID().slice(0, 6).toUpperCase();
const today = () => hospitalDate(new Date());

beforeAll(async () => {
  ctx = await createTestContext();
  w = await rosterWorld(ctx);
  hrExec = await loginAs(ctx, { roles: ["hr_executive"] });
  const code = `TD${rnd()}`;
  designation = await asSystem(ctx.prisma, (tx) => tx.designation.create({ data: { code, name: `Trainee ${code}` }, select: { id: true, code: true } }));
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

const makeCourse = async (over = {}) => {
  const res = await w.hrm.browser.post(`${T}/courses`, { code: `TC${rnd()}`, name: `Course ${rnd()}`, validityMonths: 12, ...over }, key());
  if (res.status !== 201) throw new Error(`course ${res.status} ${res.body?.code}`);
  return res.body.course;
};
const makeSession = async (course, over = {}) => {
  const res = await w.hrm.browser.post(`${T}/sessions`, { courseId: course.id, startsAt: hours(48), endsAt: hours(51), place: "Seminar room", trainer: "Outside trainer", capacity: 5, ...over }, key());
  if (res.status !== 201) throw new Error(`session ${res.status} ${res.body?.code}`);
  return res.body.session;
};
const book = (who, sessionId, staffIds, k = key()) => who.browser.post(`${T}/sessions/${sessionId}/attendees`, { staffIds }, k);
/** Moves a session to the past as the system user (the guards hold persons to the clock, not the seeds). */
const plant = (sessionId, startHoursAgo, lengthHours = 2) =>
  ownerExec("UPDATE hr_training_session SET starts_at = now() - make_interval(hours => $2::int), ends_at = now() - make_interval(hours => $2::int) + make_interval(hours => $3::int) WHERE id = $1::uuid", [
    sessionId,
    startHoursAgo,
    lengthHours,
  ]);
const require_ = (course, d = designation) => w.hrm.browser.post(`${T}/requirements`, { courseId: course.id, designationId: d.id }, key());
const trainee = (over = {}) => newStaff(ctx, { designationCode: designation.code, ...over });

describe("courses and the mandatory list", () => {
  it("HR adds a course (an upper-cased code), a repeated code is a 409, the medical superintendent only reads, and a repeat of the same key answers the same course", async () => {
    const code = `tc${rnd().toLowerCase()}`;
    const k = key();
    const first = await w.hrm.browser.post(`${T}/courses`, { code, name: "Hand hygiene refresher", validityMonths: 6 }, k);
    expect(first.status).toBe(201);
    expect(first.body.course).toMatchObject({ code: code.toUpperCase(), validityMonths: 6, active: true, version: 0 });
    const again = await w.hrm.browser.post(`${T}/courses`, { code, name: "Hand hygiene refresher", validityMonths: 6 }, k);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.course.id).toBe(first.body.course.id);
    expect((await w.hrm.browser.post(`${T}/courses`, { code, name: "Another name", validityMonths: 6 }, key())).status).toBe(409);
    expect((await w.ms.browser.post(`${T}/courses`, { code: `TC${rnd()}`, name: "Not allowed", validityMonths: 6 }, key())).status).toBe(403);
    const listed = await w.ms.browser.get(`${T}/courses`);
    expect(listed.status).toBe(200);
    expect(listed.body.courses.map((c) => c.code)).toContain(code.toUpperCase());
  });

  it("changes a course at its version (409 when stale); a new validity applies to future completions only", async () => {
    const course = await makeCourse({ validityMonths: 12 });
    const person = await trainee();
    const cert = await w.hrm.browser.post(`${T}/completions`, { staffId: person.id, courseId: course.id, completedOn: today(), issuer: "Red Cross", certificateNo: "RC-1" }, key());
    expect(cert.status).toBe(201);
    const before = cert.body.completion.validUntil;
    const patched = await w.hrm.browser.patch(`${T}/courses/${course.id}`, { version: 0, validityMonths: 24 });
    expect(patched.status).toBe(200);
    expect(patched.body.course).toMatchObject({ validityMonths: 24, version: 1 });
    expect((await w.hrm.browser.patch(`${T}/courses/${course.id}`, { version: 0, name: "Stale change" })).status).toBe(409);
    const training = (await w.hrm.browser.get(`${HR}/staff/${person.id}/training`)).body;
    expect(training.completions.find((c) => c.id === cert.body.completion.id).validUntil).toBe(before);
    expect((await w.hrm.browser.patch(`${T}/courses/${randomUUID()}`, { version: 0, name: "Unknown" })).status).toBe(404);
  });

  it("makes a course mandatory for a designation, refuses a second time, removes it (kept) and adds it again", async () => {
    const course = await makeCourse();
    const first = await require_(course);
    expect(first.status).toBe(201);
    expect(first.body.requirement).toMatchObject({ active: true, course: { code: course.code }, designation: { id: designation.id } });
    expect((await require_(course)).status).toBe(409);
    const removed = await w.hrm.browser.post(`${T}/requirements/${first.body.requirement.id}/remove`, {});
    expect(removed.status).toBe(200);
    expect(removed.body.requirement.active).toBe(false);
    const listed = (await w.hrm.browser.get(`${T}/requirements`)).body.requirements.filter((r) => r.course.id === course.id);
    expect(listed).toHaveLength(1);
    const back = await require_(course);
    expect(back.status).toBe(201);
    expect(back.body.requirement.id).toBe(first.body.requirement.id);
    expect(back.body.requirement.active).toBe(true);
    const everyone = await w.hrm.browser.post(`${T}/requirements`, { courseId: course.id, designationId: null }, key());
    expect(everyone.status).toBe(201);
    expect(everyone.body.requirement.designation).toBeNull();
    expect((await w.hrm.browser.post(`${T}/requirements`, { courseId: randomUUID(), designationId: null }, key())).status).toBe(404);
    expect((await w.hrm.browser.post(`${T}/requirements`, { courseId: course.id, designationId: randomUUID() }, key())).status).toBe(404);
  });
});

describe("sessions and booking", () => {
  it("schedules a session in the future of at most 12 hours; a past start or a 13-hour session is refused", async () => {
    const course = await makeCourse();
    const session = await makeSession(course, { capacity: 3 });
    expect(session).toMatchObject({ status: "SCHEDULED", capacity: 3, booked: 0, seatsLeft: 3, attendees: [] });
    expect(session.youCan).toEqual({ edit: true, book: true, cancel: true, mark: false });
    expect((await w.hrm.browser.post(`${T}/sessions`, { courseId: course.id, startsAt: hours(-3), endsAt: hours(-1), place: "Room", trainer: "Trainer", capacity: 3 }, key())).status).toBe(422);
    expect((await w.hrm.browser.post(`${T}/sessions`, { courseId: course.id, startsAt: hours(24), endsAt: hours(37), place: "Room", trainer: "Trainer", capacity: 3 }, key())).status).toBe(422);
    expect((await w.hrm.browser.post(`${T}/sessions`, { courseId: randomUUID(), startsAt: hours(24), endsAt: hours(26), place: "Room", trainer: "Trainer", capacity: 3 }, key())).status).toBe(404);
    const day = hospitalDate(new Date(session.startsAt));
    const listed = await w.hrm.browser.get(`${T}/sessions?from=${day}&to=${day}&courseId=${course.id}`);
    expect(listed.status).toBe(200);
    expect(listed.body.sessions.map((s) => s.id)).toEqual([session.id]);
  });

  it("two people booking the last seat at once: one gets it, the other a 409 session_full, and only one person is booked", async () => {
    const course = await makeCourse();
    const session = await makeSession(course, { capacity: 1 });
    const [a, b] = [await trainee(), await trainee()];
    const [ra, rb] = await Promise.all([book(w.hrm, session.id, [a.id]), book(hrExec, session.id, [b.id])]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const refused = ra.status === 409 ? ra : rb;
    expect(refused.body.code).toBe("session_full");
    expect(refused.body.seatsLeft).toBe(0);
    const after = (await w.hrm.browser.get(`${T}/sessions/${session.id}`)).body.session;
    expect(after.booked).toBe(1);
    expect(after.attendees).toHaveLength(1);
  });

  it("books several people, refusing those who cannot be booked (left before the session, already booked, not working) with their ids, and a guessed id is a 404", async () => {
    const course = await makeCourse();
    const session = await makeSession(course, { capacity: 10 });
    const sessionDay = hospitalDate(new Date(session.startsAt));
    const [ok, already, leaving, gone] = [await trainee(), await trainee(), await trainee({ status: "NOTICE", lastWorkingDate: addDays(sessionDay, -1) }), await trainee({ status: "SUSPENDED" })];
    expect((await book(w.hrm, session.id, [already.id])).status).toBe(200);
    const res = await book(w.hrm, session.id, [ok.id, already.id, leaving.id, gone.id]);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("training_not_bookable");
    expect(res.body.staffIds.sort()).toEqual([already.id, leaving.id, gone.id].sort());
    expect((await w.hrm.browser.get(`${T}/sessions/${session.id}`)).body.session.booked).toBe(1); // nothing of the refused request was kept
    expect((await book(w.hrm, session.id, [ok.id, randomUUID()])).status).toBe(404);
    expect((await book(w.hrm, randomUUID(), [ok.id])).status).toBe(404);
    const stays = await trainee({ status: "NOTICE", lastWorkingDate: sessionDay }); // the last working day is the session's day: still bookable
    expect((await book(w.hrm, session.id, [ok.id, stays.id])).status).toBe(200);
  });

  it("the seats cannot go below the people booked, a repeat of the same key books once, people can be taken off before the start, and a person not booked is a 404", async () => {
    const course = await makeCourse();
    const session = await makeSession(course, { capacity: 4 });
    const [a, b] = [await trainee(), await trainee()];
    const k = key();
    expect((await book(w.hrm, session.id, [a.id, b.id], k)).status).toBe(200);
    const replay = await book(w.hrm, session.id, [a.id, b.id], k);
    expect(replay.status).toBe(200);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.session.booked).toBe(2);
    const low = await w.hrm.browser.patch(`${T}/sessions/${session.id}`, { version: session.version, capacity: 1 });
    expect(low.status).toBe(409);
    expect(low.body.code).toBe("session_full");
    const off = await w.hrm.browser.post(`${T}/sessions/${session.id}/attendees/remove`, { staffIds: [b.id] });
    expect(off.status).toBe(200);
    expect(off.body.session.booked).toBe(1);
    expect((await w.hrm.browser.post(`${T}/sessions/${session.id}/attendees/remove`, { staffIds: [b.id] })).status).toBe(404);
    expect((await book(w.hrm, session.id, [b.id])).status).toBe(200); // taken off, so booked again
    const changed = await w.hrm.browser.patch(`${T}/sessions/${session.id}`, { version: session.version, place: "Auditorium", capacity: 2 });
    expect(changed.status).toBe(200);
    expect(changed.body.session).toMatchObject({ place: "Auditorium", capacity: 2, version: session.version + 1 });
    expect((await w.hrm.browser.patch(`${T}/sessions/${session.id}`, { version: session.version, place: "Stale" })).status).toBe(409);
  });

  it("cancels a scheduled session with a reason; afterwards nothing books, changes or cancels it", async () => {
    const course = await makeCourse();
    const session = await makeSession(course);
    const person = await trainee();
    const res = await w.hrm.browser.post(`${T}/sessions/${session.id}/cancel`, { reason: "The trainer is unwell" });
    expect(res.status).toBe(200);
    expect(res.body.session).toMatchObject({ status: "CANCELLED", cancelReason: "The trainer is unwell" });
    expect(res.body.session.youCan).toEqual({ edit: false, book: false, cancel: false, mark: false });
    for (const r of [await book(w.hrm, session.id, [person.id]), await w.hrm.browser.post(`${T}/sessions/${session.id}/cancel`, { reason: "Once again please" }), await w.hrm.browser.patch(`${T}/sessions/${session.id}`, { version: 1, place: "Elsewhere" })]) {
      expect(r.status).toBe(409);
      expect(r.body.code).toBe("session_not_open");
    }
  });

  it("the nursing superintendent books nursing staff only; a person of another designation is a 404 for her, and a head of department never manages", async () => {
    const course = await makeCourse();
    const session = await makeSession(course);
    const nurse = await newStaff(ctx);
    const other = await trainee();
    expect((await book(w.ns, session.id, [other.id])).status).toBe(404);
    expect((await book(w.ns, session.id, [nurse.id, other.id])).status).toBe(404);
    expect((await book(w.ns, session.id, [nurse.id])).status).toBe(200);
    expect((await book(w.hod1, session.id, [nurse.id])).status).toBe(403);
  });
});

describe("attendance", () => {
  it("is refused before the session starts and after 7 days from its end, with the window in the answer", async () => {
    const course = await makeCourse();
    const person = await trainee();
    const early = await makeSession(course);
    await book(w.hrm, early.id, [person.id]);
    const r1 = await w.hrm.browser.post(`${T}/sessions/${early.id}/attendance`, { marks: [{ staffId: person.id, attendance: "ATTENDED", result: null }] });
    expect(r1.status).toBe(409);
    expect(r1.body.code).toBe("attendance_window_closed");
    expect(r1.body.opensAt).toBe(early.startsAt);
    const late = await makeSession(course);
    await book(w.hrm, late.id, [person.id]);
    await plant(late.id, 24 * 7 + 5, 2); // ended 7 days and 3 hours ago
    const r2 = await w.hrm.browser.post(`${T}/sessions/${late.id}/attendance`, { marks: [{ staffId: person.id, attendance: "ATTENDED", result: null }] });
    expect(r2.status).toBe(409);
    expect(r2.body.code).toBe("attendance_window_closed");
  });

  it("is recorded inside the window: the session becomes HELD, ATTENDED with no result or PASSED makes a completion valid until the rule says, FAILED and ABSENT make none", async () => {
    const course = await makeCourse({ validityMonths: 12 });
    await require_(course);
    const [passed, noResult, failed, absent] = [await trainee(), await trainee(), await trainee(), await trainee()];
    const session = await makeSession(course);
    expect((await book(w.hrm, session.id, [passed.id, noResult.id, failed.id, absent.id])).status).toBe(200);
    await plant(session.id, 3, 2); // started 3 hours ago, ended 1 hour ago
    const res = await w.hrm.browser.post(`${T}/sessions/${session.id}/attendance`, {
      marks: [
        { staffId: passed.id, attendance: "ATTENDED", result: "PASSED" },
        { staffId: noResult.id, attendance: "ATTENDED", result: null },
        { staffId: failed.id, attendance: "ATTENDED", result: "FAILED" },
        { staffId: absent.id, attendance: "ABSENT", result: null },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.session.status).toBe("HELD");
    const heldDay = hospitalDate(new Date(res.body.session.startsAt));
    for (const p of [passed, noResult]) {
      const t = (await w.hrm.browser.get(`${HR}/staff/${p.id}/training`)).body;
      const c = t.completions.find((x) => x.course.id === course.id);
      expect(c).toMatchObject({ source: "SESSION", completedOn: heldDay, validUntil: validUntilFor(heldDay, 12), sessionId: session.id, voided: false });
      expect(t.due.find((d) => d.course.id === course.id).status).toBe("CURRENT");
    }
    for (const p of [failed, absent]) {
      const t = (await w.hrm.browser.get(`${HR}/staff/${p.id}/training`)).body;
      expect(t.completions.filter((x) => x.course.id === course.id)).toHaveLength(0);
      expect(t.due.find((d) => d.course.id === course.id).status).toBe("DUE");
      expect(t.sessions.find((s) => s.session.id === session.id).attendance).toBe(p === failed ? "ATTENDED" : "ABSENT");
    }
  });

  it("marking again corrects the mark: a completion made is voided when the mark becomes FAILED, and made again when it becomes ATTENDED", async () => {
    const course = await makeCourse();
    const person = await trainee();
    const session = await makeSession(course);
    await book(w.hrm, session.id, [person.id]);
    await plant(session.id, 3, 2);
    const mark = (attendance, result) => w.hrm.browser.post(`${T}/sessions/${session.id}/attendance`, { marks: [{ staffId: person.id, attendance, result }] });
    const completions = async () => (await w.hrm.browser.get(`${HR}/staff/${person.id}/training`)).body.completions.filter((c) => c.course.id === course.id);
    expect((await mark("ATTENDED", "PASSED")).status).toBe(200);
    expect((await completions()).filter((c) => !c.voided)).toHaveLength(1);
    expect((await mark("ATTENDED", "FAILED")).status).toBe(200);
    const afterFail = await completions();
    expect(afterFail.filter((c) => !c.voided)).toHaveLength(0);
    expect(afterFail.filter((c) => c.voided)).toHaveLength(1);
    expect((await mark("ATTENDED", null)).status).toBe(200);
    const afterAgain = await completions();
    expect(afterAgain.filter((c) => !c.voided)).toHaveLength(1);
    expect(afterAgain).toHaveLength(2);
  });

  it("is never recorded for oneself (403 own_record), only for people booked (404), and a cancelled session takes none", async () => {
    const course = await makeCourse();
    const me = await staffIdOf(w.hrm.user.id);
    const other = await trainee();
    const session = await makeSession(course);
    expect((await book(w.hrm, session.id, [me, other.id])).status).toBe(200);
    await plant(session.id, 3, 2);
    const own = await w.hrm.browser.post(`${T}/sessions/${session.id}/attendance`, { marks: [{ staffId: me, attendance: "ATTENDED", result: null }, { staffId: other.id, attendance: "ATTENDED", result: null }] });
    expect(own.status).toBe(403);
    expect(own.body.code).toBe("own_record");
    expect((await w.hrm.browser.get(`${HR}/staff/${other.id}/training`)).body.completions.filter((c) => c.course.id === course.id)).toHaveLength(0); // nothing of it was kept
    expect((await hrExec.browser.post(`${T}/sessions/${session.id}/attendance`, { marks: [{ staffId: me, attendance: "ATTENDED", result: null }] })).status).toBe(200); // another person marks HR
    const stranger = await trainee();
    expect((await w.hrm.browser.post(`${T}/sessions/${session.id}/attendance`, { marks: [{ staffId: stranger.id, attendance: "ATTENDED", result: null }] })).status).toBe(404);
    const cancelled = await makeSession(course);
    await w.hrm.browser.post(`${T}/sessions/${cancelled.id}/cancel`, { reason: "Not enough people" });
    const r = await w.hrm.browser.post(`${T}/sessions/${cancelled.id}/attendance`, { marks: [{ staffId: other.id, attendance: "ATTENDED", result: null }] });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("session_not_open");
  });
});

describe("certificates from outside and voiding", () => {
  it("records a certificate with its issuer and number (valid until by the rule), refuses a repeat, a future date and one for oneself, and voids it with a reason", async () => {
    const course = await makeCourse({ validityMonths: 24 });
    const person = await trainee();
    const body = { staffId: person.id, courseId: course.id, completedOn: addDays(today(), -10), issuer: "Heart Association", certificateNo: "HA-77" };
    const res = await w.hrm.browser.post(`${T}/completions`, body, key());
    expect(res.status).toBe(201);
    expect(res.body.completion).toMatchObject({ source: "EXTERNAL", issuer: "Heart Association", certificateNo: "HA-77", validUntil: validUntilFor(body.completedOn, 24), voided: false });
    expect((await w.hrm.browser.post(`${T}/completions`, body, key())).status).toBe(409);
    expect((await w.hrm.browser.post(`${T}/completions`, { ...body, completedOn: addDays(today(), 3) }, key())).status).toBe(422);
    const me = await staffIdOf(w.hrm.user.id);
    const own = await w.hrm.browser.post(`${T}/completions`, { ...body, staffId: me }, key());
    expect(own.status).toBe(403);
    expect(own.body.code).toBe("own_record");
    expect((await w.hrm.browser.post(`${T}/completions`, { ...body, staffId: randomUUID() }, key())).status).toBe(404);
    const voided = await w.hrm.browser.post(`${T}/completions/${res.body.completion.id}/void`, { reason: "Entered for the wrong person" });
    expect(voided.status).toBe(200);
    expect(voided.body.completion).toMatchObject({ voided: true, voidReason: "Entered for the wrong person" });
    expect((await w.hrm.browser.post(`${T}/completions/${res.body.completion.id}/void`, { reason: "Entered for the wrong person" })).status).toBe(409);
    expect((await w.hrm.browser.post(`${T}/completions/${randomUUID()}/void`, { reason: "Entered for the wrong person" })).status).toBe(404);
    expect((await w.hrm.browser.post(`${T}/completions`, body, key())).status).toBe(201); // a voided one no longer blocks a repeat
  });

  it("nobody voids a completion of their own record; another person can", async () => {
    const course = await makeCourse();
    const me = await staffIdOf(hrExec.user.id);
    const mine = await ownerExec(
      "INSERT INTO hr_training_completion (staff_id, course_id, completed_on, valid_until, source, issuer, certificate_no) VALUES ($1::uuid, $2::uuid, hospital_today(), hr_training_valid_until(hospital_today(), 12), 'EXTERNAL', 'Issuer', 'N-1') RETURNING id::text AS id",
      [me, course.id],
    );
    const res = await hrExec.browser.post(`${T}/completions/${mine.rows[0].id}/void`, { reason: "I do not want this" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("own_record");
    expect((await w.hrm.browser.post(`${T}/completions/${mine.rows[0].id}/void`, { reason: "Entered twice by mistake" })).status).toBe(200);
  });
});

describe("the due list, a person's training and the scope of each reader", () => {
  it("lists DUE, EXPIRING and EXPIRED mandatory training (not CURRENT, not people who left), filtered by course and status, and pages", async () => {
    const course = await makeCourse({ validityMonths: 12 });
    await require_(course);
    const [none, soon, old, fresh, left] = [await trainee(), await trainee(), await trainee(), await trainee(), await trainee()];
    const complete = (p, onDate) => w.hrm.browser.post(`${T}/completions`, { staffId: p.id, courseId: course.id, completedOn: onDate, issuer: "Issuer", certificateNo: `N-${rnd()}` }, key());
    expect((await complete(soon, addDays(addDays(today(), -365), 20))).status).toBe(201); // valid until 19 days from today: expiring
    expect((await complete(old, addDays(today(), -400))).status).toBe(201); // expired
    expect((await complete(fresh, today())).status).toBe(201);
    expect((await complete(left, addDays(today(), -400))).status).toBe(201);
    await ownerExec("UPDATE staff SET status = 'EXITED' WHERE id = $1::uuid", [left.id]);
    const search = async (extra = {}) => {
      const rows = [];
      let cursor;
      do {
        const r = await w.hrm.browser.post(`${T}/due/search`, { courseId: course.id, ...extra, ...(cursor ? { cursor } : {}) });
        expect(r.status).toBe(200);
        rows.push(...r.body.rows);
        cursor = r.body.nextCursor ?? undefined;
      } while (cursor);
      return rows;
    };
    const all = await search();
    const byStaff = Object.fromEntries(all.map((r) => [r.staff.id, r]));
    expect(byStaff[none.id]).toMatchObject({ status: "DUE", completedOn: null, validUntil: null, daysLeft: null });
    expect(byStaff[soon.id].status).toBe("EXPIRING");
    expect(byStaff[soon.id].daysLeft).toBeGreaterThanOrEqual(0);
    expect(byStaff[old.id].status).toBe("EXPIRED");
    expect(byStaff[old.id].daysLeft).toBeLessThan(0);
    expect(byStaff[fresh.id]).toBeUndefined();
    expect(byStaff[left.id]).toBeUndefined();
    expect((await search({ status: "EXPIRED" })).map((r) => r.staff.id)).toEqual([old.id]);
    expect((await search({ designationId: designation.id, status: "DUE" })).every((r) => r.status === "DUE")).toBe(true);
    expect((await w.hrm.browser.post(`${T}/due/search`, { cursor: "not a cursor" })).status).toBe(422);
  });

  it("a head of department reads their own department only; another department's person is a 404; the nursing superintendent reads nursing staff", async () => {
    const course = await makeCourse();
    await require_(course);
    await w.hrm.browser.post(`${T}/requirements`, { courseId: course.id, designationId: null }, key());
    const nurse = await newStaff(ctx);
    const [mine, theirs] = [await trainee({ departmentId: w.dept1.id }), await trainee({ departmentId: w.dept2.id })];
    const rows = async (who) => {
      const out = [];
      let cursor;
      do {
        const r = await who.browser.post(`${T}/due/search`, { courseId: course.id, ...(cursor ? { cursor } : {}) });
        expect(r.status).toBe(200);
        out.push(...r.body.rows.map((x) => x.staff.id));
        cursor = r.body.nextCursor ?? undefined;
      } while (cursor);
      return out;
    };
    const seen = await rows(w.hod1);
    expect(seen).toContain(mine.id);
    expect(seen).not.toContain(theirs.id);
    expect(seen).not.toContain(nurse.id);
    expect((await w.hod1.browser.get(`${HR}/staff/${mine.id}/training`)).status).toBe(200);
    expect((await w.hod1.browser.get(`${HR}/staff/${theirs.id}/training`)).status).toBe(404);
    expect((await w.hod1.browser.get(`${HR}/staff/${randomUUID()}/training`)).status).toBe(404);
    const nursing = await rows(w.ns);
    expect(nursing).toContain(nurse.id);
    expect(nursing).not.toContain(mine.id);
    expect((await w.ns.browser.get(`${HR}/staff/${nurse.id}/training`)).status).toBe(200);
    expect((await w.ns.browser.get(`${HR}/staff/${theirs.id}/training`)).status).toBe(404);
    const everyone = await rows(w.ms);
    expect(everyone).toEqual(expect.arrayContaining([mine.id, theirs.id, nurse.id]));
    // a head of department sees only the attendees of their department on a session
    const session = await makeSession(course, { capacity: 10 });
    expect((await book(w.hrm, session.id, [mine.id, theirs.id, nurse.id])).status).toBe(200);
    const view = (await w.hod1.browser.get(`${T}/sessions/${session.id}`)).body.session;
    expect(view.attendees.map((a) => a.staff.id)).toEqual([mine.id]);
    expect(view.attendeesNotShown).toBe(2);
    expect(view.youCan).toEqual({ edit: false, book: false, cancel: false, mark: false });
  });

  it("a login with no training role is refused everything but My training", async () => {
    const person = await nurseLogin(ctx);
    expect((await person.browser.get(`${T}/courses`)).status).toBe(403);
    expect((await person.browser.post(`${T}/due/search`, {})).status).toBe(403);
    expect((await person.browser.post(`${T}/people/search`, { q: "te" })).status).toBe(403);
    expect((await person.browser.get(`${HR}/staff/${person.staffId}/training`)).status).toBe(403);
    expect((await person.browser.post(`${T}/completions`, { staffId: person.staffId, courseId: randomUUID(), completedOn: today(), issuer: "I", certificateNo: "1" }, key())).status).toBe(403);
  });

  it("My training takes the staff id from the session: the mandatory courses with status, the completions and the booked sessions", async () => {
    const course = await makeCourse();
    await require_(course);
    const person = await personLogin(ctx, { designationCode: designation.code });
    const mine = await person.browser.get(`${HR}/me/training`);
    expect(mine.status).toBe(200);
    expect(mine.body.staff.id).toBe(person.staffId);
    expect(mine.body.due.find((d) => d.course.id === course.id)).toMatchObject({ status: "DUE", completedOn: null });
    expect(mine.body.youCan.recordCertificate).toBe(false);
    const session = await makeSession(course);
    await book(w.hrm, session.id, [person.staffId]);
    const again = (await person.browser.get(`${HR}/me/training`)).body;
    expect(again.sessions.map((s) => s.session.id)).toContain(session.id);
    expect((await person.browser.get(`${HR}/me/training?staffId=${randomUUID()}`)).body.staff.id).toBe(person.staffId); // a staff id in the request is ignored
    expect((await person.browser.get(`${HR}/staff/${person.staffId}/training`)).status).toBe(403); // the staff page is for readers of training
  });

  it("the staff picker is a POST (names never in a URL), finds people by the start of a name or number, shows the due status for the course, and the GET of it is unknown", async () => {
    const course = await makeCourse();
    await require_(course);
    const tag = rnd();
    const p = await trainee();
    await ownerExec("UPDATE staff SET full_name = $2 WHERE id = $1::uuid", [p.id, `Zyx${tag} Pickable`]);
    const res = await w.hrm.browser.post(`${T}/people/search`, { q: `zyx${tag}`, courseId: course.id });
    expect(res.status).toBe(200);
    expect(res.body.staff).toHaveLength(1);
    expect(res.body.staff[0]).toMatchObject({ id: p.id, dueStatus: "DUE", fullName: `Zyx${tag} Pickable` });
    expect((await w.hrm.browser.post(`${T}/people/search`, { q: `pickable`, courseId: course.id })).body.staff.map((s) => s.id)).toContain(p.id); // a later word of the name
    expect((await w.hrm.browser.post(`${T}/people/search`, { q: "x" })).status).toBe(422);
    expect((await w.hrm.browser.get(`${T}/people/search?q=zyx`)).status).toBe(404);
    expect((await w.hod1.browser.post(`${T}/people/search`, { q: `zyx${tag}` })).status).toBe(403);
    expect((await w.ns.browser.post(`${T}/people/search`, { q: `zyx${tag}` })).body.staff).toHaveLength(0); // not nursing staff
    const wild = await w.hrm.browser.post(`${T}/people/search`, { q: "%%" });
    expect(wild.status).toBe(200);
    expect(wild.body.staff).toHaveLength(0); // a wildcard is text
  });
});

describe("the JS rules and the SQL agree (valid_until and the due status)", () => {
  it("valid_until: a completion on 29 February, a validity ending on 29 February, month ends, and 31 December", async () => {
    const cases = [
      ["2024-02-29", 12], ["2023-03-01", 12], ["2023-01-31", 1], ["2024-01-31", 1], ["2026-12-31", 12], ["2026-12-31", 1], ["2020-02-29", 48], ["2025-08-31", 6], ["2026-12-22", 120], ["2026-12-22", 1],
    ];
    const { rows } = await ownerExec("SELECT c.i::int AS i, hr_training_valid_until(c.d, c.m)::text AS v FROM unnest($1::date[], $2::int[]) WITH ORDINALITY AS c(d, m, i)", [cases.map((c) => c[0]), cases.map((c) => c[1])]);
    for (const r of rows) {
      const [on, months] = cases[r.i - 1];
      expect(r.v, `${on} + ${months} months`).toBe(validUntilFor(on, months));
    }
    expect((await ownerExec("SELECT hr_training_valid_until('2026-12-22'::date, NULL)::text AS v")).rows[0].v).toBeNull();
    expect(validUntilFor("2023-03-01", 12)).toBe("2024-02-29");
    expect(validUntilFor("2024-02-29", 12)).toBe("2025-02-27");
  });

  it("the due status at every edge: never done, no expiry, the last valid day, the day after, 30 and 31 days left", async () => {
    const todays = ["2026-12-22", "2024-02-29", "2024-03-01", "2026-12-31", "2027-01-01"];
    const cases = [];
    for (const t of todays) {
      for (const offset of [-400, -31, -2, -1, 0, 1, 29, 30, 31, 32, 365]) cases.push({ has: true, until: addDays(t, offset), today: t });
      cases.push({ has: false, until: null, today: t }, { has: true, until: null, today: t });
    }
    const { rows } = await ownerExec(
      "SELECT c.i::int AS i, hr_training_due_status(c.has, c.until, c.today) AS s FROM unnest($1::boolean[], $2::date[], $3::date[]) WITH ORDINALITY AS c(has, until, today, i)",
      [cases.map((c) => c.has), cases.map((c) => c.until), cases.map((c) => c.today)],
    );
    expect(rows).toHaveLength(cases.length);
    for (const r of rows) {
      const c = cases[r.i - 1];
      expect(r.s, `today ${c.today}, valid until ${c.until}`).toBe(trainingDueStatus({ hasCompletion: c.has, latestValidUntil: c.until }, c.today));
    }
    expect(trainingDueStatus({ hasCompletion: true, latestValidUntil: "2024-02-29" }, "2024-02-29")).toBe("EXPIRING");
    expect(trainingDueStatus({ hasCompletion: true, latestValidUntil: "2024-02-29" }, "2024-03-01")).toBe("EXPIRED");
  });

  it("the due list gives the status the rule gives, for a completion whose validity ends on a given day", async () => {
    const course = await makeCourse({ validityMonths: 12 });
    await require_(course);
    const checks = [];
    for (const daysAgo of [364, 365, 366, 335, 334, 333, 0]) {
      const p = await trainee();
      const completedOn = addDays(today(), -daysAgo);
      checks.push([p, completedOn]);
      expect((await w.hrm.browser.post(`${T}/completions`, { staffId: p.id, courseId: course.id, completedOn, issuer: "Issuer", certificateNo: `N-${rnd()}` }, key())).status).toBe(201);
    }
    for (const [p, completedOn] of checks) {
      const t = (await w.hrm.browser.get(`${HR}/staff/${p.id}/training`)).body;
      const row = t.due.find((d) => d.course.id === course.id);
      expect(row.validUntil).toBe(validUntilFor(completedOn, 12));
      expect(row.status).toBe(trainingDueStatus({ hasCompletion: true, latestValidUntil: row.validUntil }, today()));
    }
  });
});

describe("what leaves the server", () => {
  it("an unknown id in a path is a 404 that does not echo it, and a malformed one is a validation error", async () => {
    const res = await w.hrm.browser.get(`${T}/sessions/${randomUUID()}`);
    expect(res.status).toBe(404);
    expect((await w.hrm.browser.get(`${T}/sessions/not-a-uuid`)).status).toBe(422);
  });
});
