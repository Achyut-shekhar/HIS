// Training (slice 31, Hospital HR 6, spec E2 and E6). The rules:
// - Courses and the mandatory list (keyed on the designation, TE1) are kept by whoever manages training. A new validity applies to FUTURE completions only: a completion keeps its valid_until.
// - A session is scheduled in the future (at most 12 hours), booked within its seats, changed or cancelled only before it starts. Booking and the capacity check take the session's row
//   lock first, so two people booking the last seat at once are counted one after the other (the database's own guard repeats the count: HIS40).
// - Attendance is recorded from the start until 7 days after the end (TE4), never for oneself; a SESSION completion is made by the database from ATTENDED with PASSED or no result (TE3);
//   marking again corrects the mark (a completion made is voided when the mark becomes FAILED or ABSENT). A certificate from outside is recorded with its issuer and number (TE5), never
//   for oneself; a wrong completion is voided with a reason and the row is kept.
// - Scope (E1): HR and the medical superintendent read everyone, the nursing superintendent reads and manages nursing staff, a head of department reads their own department. A person
//   outside the scope is a 404. Self-service (My training) takes the staff id from the session.
// - The due status is training-rules.js in JS and hr_training_due_status in SQL; both are given the hospital date of the app clock.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { attendanceOpen, attendanceWindow, bookingProblem, seatsLeft, sessionBookable } from "@his/shared/training-rules";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { callerOf, ownStaffId } from "../workforce/roster.service.js";
import * as repo from "./training.repo.js";
import { requireScope, scopeOf, staffInScope, staffManyInScope, staffRef, unionScope } from "./scope.js";

export { callerOf, ownStaffId };
export const COURSE_SCOPE = "hr.training_course_create";
export const REQUIREMENT_SCOPE = "hr.training_requirement_create";
export const SESSION_SCOPE = "hr.training_session_create";
export const BOOK_SCOPE = "hr.training_attendee_book";
export const COMPLETION_SCOPE = "hr.training_completion_record";
export const TRAINING_TX_MS = 20_000;
export const DUE_PAGE = 100;

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', '3s', true)`;
const hasPermission = (caller, code) => caller.perms.has(code);

// ---- Shapes
const courseRef = (r) => ({ id: r.courseId, code: r.courseCode, name: r.courseName });
const courseView = (r) => ({ id: r.id, code: r.code, name: r.name, validityMonths: r.validityMonths ?? null, active: r.active, version: r.version });
const requirementView = (r) => ({
  id: r.id,
  course: courseRef(r),
  designation: r.designationId ? { id: r.designationId, name: r.designationName } : null,
  active: r.active,
});
const summaryView = (r) => ({
  id: r.id,
  course: courseRef(r),
  startsAt: iso(r.startsAt),
  endsAt: iso(r.endsAt),
  place: r.place,
  trainer: r.trainer,
  capacity: r.capacity,
  booked: r.booked,
  seatsLeft: seatsLeft(r.capacity, r.booked),
  status: r.status,
  cancelReason: r.cancelReason ?? null,
});
const completionView = (r) => ({
  id: r.id,
  course: courseRef(r),
  completedOn: r.completedOn,
  validUntil: r.validUntil ?? null,
  source: r.source,
  sessionId: r.sessionId ?? null,
  issuer: r.issuer ?? null,
  certificateNo: r.certificateNo ?? null,
  voided: r.voided === true,
  voidReason: r.voidReason ?? null,
});
const dueCourseView = (r) => ({ course: courseRef(r), status: r.status, completedOn: r.completedOn ?? null, validUntil: r.validUntil ?? null, daysLeft: r.daysLeft === null || r.daysLeft === undefined ? null : Number(r.daysLeft) });

// ---- Courses and the mandatory list
/** GET /hr/training/courses. */
export async function listCourses({ prisma, query }) {
  const rows = await repo.listCourses(prisma, { includeInactive: query.includeInactive === "true" });
  return { courses: rows.map(courseView) };
}

/** POST /hr/training/courses. Returns { status: 201, replayed, course }. */
export async function createCourse({ prisma, ctx, idem, body }) {
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockTimeout(tx);
        if (await repo.courseCodeTaken(tx, body.code)) throw problems.conflict("This course code is already in use");
        const id = await repo.insertCourse(tx, { code: body.code, name: body.name.trim(), validityMonths: body.validityMonths });
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: TRAINING_TX_MS },
  );
  return { status: out.status, replayed: out.replayed, course: courseView(await repo.findCourse(prisma, out.resourceId)) };
}

/** PATCH /hr/training/courses/:id: name, validity or active, at the version the screen showed. A new validity applies to future completions only. */
export async function updateCourse({ prisma, ctx, id, body }) {
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const course = await repo.lockCourse(tx, id);
      if (!course) throw problems.notFound();
      if (course.version !== body.version) throw problems.conflict();
      const changed = await repo.updateCourse(tx, id, body.version, { name: body.name?.trim(), validityMonths: body.validityMonths, active: body.active });
      if (changed !== 1) throw problems.conflict();
    },
    { timeoutMs: TRAINING_TX_MS },
  );
  return { course: courseView(await repo.findCourse(prisma, id)) };
}

/** GET /hr/training/requirements. */
export async function listRequirements({ prisma }) {
  return { requirements: (await repo.listRequirements(prisma)).map(requirementView) };
}

/** GET /hr/training/lookups: active job titles (all for all-scope, NURSING ones for the nursing superintendent, none otherwise) and active departments. */
export async function lookups({ prisma, caller }) {
  const scope = requireScope(await scopeOf(prisma, caller.userId, "hr.training.read"));
  return repo.lookups(prisma, scope);
}

/** The mandatory list of a job title is changed only by a manager whose scope covers that job title: everyone for all-scope; the nursing superintendent only for nursing job titles (a course for everyone, designationId null, is all-scope only). */
async function assertListInScope(tx, caller, designationId) {
  const scope = requireScope(await scopeOf(tx, caller.userId, "hr.training.manage"));
  if (scope.all) return;
  if (!designationId || !scope.nursing) throw problems.notFound();
  if (!(await repo.designationIsNursing(tx, designationId))) throw problems.notFound();
}

/** POST /hr/training/requirements: a removed pair becomes active again; an active pair is a 409. Returns { status: 201, replayed, requirement }. */
export async function createRequirement({ prisma, ctx, caller, idem, body }) {
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockTimeout(tx);
        await assertListInScope(tx, caller, body.designationId ?? null);
        const course = await repo.lockCourse(tx, body.courseId);
        if (!course) throw problems.notFound();
        if (body.designationId && !(await repo.findDesignation(tx, body.designationId))) throw problems.notFound();
        const existing = await repo.lockRequirementPair(tx, body.courseId, body.designationId ?? null);
        if (existing?.active) throw problems.conflict("This course is already mandatory for that job title");
        let id;
        if (existing) {
          await repo.setRequirementActive(tx, existing.id, true);
          id = existing.id;
        } else {
          id = await repo.insertRequirement(tx, { courseId: body.courseId, designationId: body.designationId ?? null });
        }
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: TRAINING_TX_MS },
  );
  return { status: out.status, replayed: out.replayed, requirement: requirementView(await repo.findRequirement(prisma, out.resourceId)) };
}

/** POST /hr/training/requirements/:id/remove: the pair is kept with active false. */
export async function removeRequirement({ prisma, ctx, caller, id }) {
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      const r = await repo.findRequirement(tx, id);
      if (!r) throw problems.notFound();
      await assertListInScope(tx, caller, r.designationId ?? null);
      if (r.active) await repo.setRequirementActive(tx, id, false);
    },
    { timeoutMs: TRAINING_TX_MS },
  );
  return { requirement: requirementView(await repo.findRequirement(prisma, id)) };
}

// ---- Sessions
async function sessionView(db, caller, id, { now }) {
  const row = await repo.findSession(db, id);
  if (!row) return null;
  const readScope = await scopeOf(db, caller.userId, "hr.training.read");
  const today = hospitalDate(now());
  const [attendees, total] = await Promise.all([repo.attendeesOf(db, id, { scope: readScope, today }), repo.attendeeCount(db, id, { all: true, nursing: false, departmentId: null })]);
  const window = attendanceWindow({ startsAt: iso(row.startsAt), endsAt: iso(row.endsAt) });
  const manage = hasPermission(caller, "hr.training.manage");
  const open = sessionBookable({ status: row.status, startsAt: iso(row.startsAt) }, now());
  return {
    ...summaryView(row),
    version: row.version,
    attendees: attendees.map((a) => ({
      staff: staffRef(a),
      attendance: a.attendance,
      result: a.result ?? null,
      dueStatus: a.dueStatus ?? null,
      markedByName: a.markedByName ?? null,
      markedAt: iso(a.markedAt),
    })),
    attendeesNotShown: Math.max(0, total - attendees.length),
    attendanceOpensAt: window.opensAt,
    attendanceClosesAt: window.closesAt,
    youCan: { edit: manage && open, book: manage && open, cancel: manage && open, mark: manage && attendanceOpen({ status: row.status, startsAt: iso(row.startsAt), endsAt: iso(row.endsAt) }, now()) },
  };
}

/** GET /hr/training/sessions?from=&to=&courseId=&status=. */
export async function listSessions({ prisma, query }) {
  const rows = await repo.sessionsBetween(prisma, { from: query.from, to: query.to, courseId: query.courseId ?? null, status: query.status ?? null });
  return { sessions: rows.map(summaryView) };
}

/** GET /hr/training/sessions/:id: the attendees inside the reader's scope; the others are counted. */
export async function getSession({ prisma, caller, id, now }) {
  requireScope(await scopeOf(prisma, caller.userId, "hr.training.read"));
  const session = await sessionView(prisma, caller, id, { now });
  if (!session) throw problems.notFound();
  return { session };
}

const futureOrRefused = (startsAt, now) => {
  if (new Date(startsAt).getTime() <= now().getTime()) throw problems.validation([{ field: "startsAt", message: "The session must start in the future" }]);
};
const notOpen = () => new HttpProblem(409, PROBLEM.SESSION_NOT_OPEN, "This session is cancelled, has started or is not scheduled");

/** POST /hr/training/sessions: schedule a session. Returns { status: 201, replayed, session }. */
export async function createSession({ prisma, ctx, caller, idem, body, now }) {
  futureOrRefused(body.startsAt, now);
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        const course = await repo.findCourse(tx, body.courseId);
        if (!course || !course.active) throw problems.notFound();
        const id = await repo.insertSession(tx, { courseId: body.courseId, startsAt: body.startsAt, endsAt: body.endsAt, place: body.place.trim(), trainer: body.trainer.trim(), capacity: body.capacity });
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: TRAINING_TX_MS },
  );
  return { status: out.status, replayed: out.replayed, session: await sessionView(prisma, caller, out.resourceId, { now }) };
}

/** PATCH /hr/training/sessions/:id: place, trainer, capacity or times of a SCHEDULED session that has not started. */
export async function updateSession({ prisma, ctx, caller, id, body, now }) {
  if (body.startsAt !== undefined) futureOrRefused(body.startsAt, now);
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const s = await repo.lockSession(tx, id);
      if (!s) throw problems.notFound();
      if (!sessionBookable({ status: s.status, startsAt: iso(s.startsAt) }, now())) throw notOpen();
      if (s.version !== body.version) throw problems.conflict();
      if (body.startsAt !== undefined && new Date(body.startsAt).getTime() !== new Date(s.startsAt).getTime()) {
        // Moving later must not leave anybody booked after their last working date (the booking rule, spec E2).
        const date = hospitalDate(new Date(body.startsAt));
        const ids = [...(await repo.bookedStaffOf(tx, id))];
        const people = ids.length === 0 ? [] : await staffManyInScope(tx, { all: true }, ids);
        const bad = people.filter((p) => bookingProblem(p, date) !== null).map((p) => p.id);
        if (bad.length > 0) throw new HttpProblem(409, PROBLEM.TRAINING_NOT_BOOKABLE, "Some of the people booked cannot attend on that date", { staffIds: bad });
      }
      if (body.capacity !== undefined && body.capacity < s.booked) throw new HttpProblem(409, PROBLEM.SESSION_FULL, "There are more people booked than these seats", { seatsLeft: 0 });
      const changed = await repo.updateSession(tx, id, body.version, {
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        place: body.place?.trim(),
        trainer: body.trainer?.trim(),
        capacity: body.capacity,
      });
      if (changed !== 1) throw problems.conflict();
    },
    { timeoutMs: TRAINING_TX_MS },
  );
  return { session: await sessionView(prisma, caller, id, { now }) };
}

/** POST /hr/training/sessions/:id/cancel: a SCHEDULED session before it starts, with a reason. */
export async function cancelSession({ prisma, ctx, caller, id, body, now }) {
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const s = await repo.lockSession(tx, id);
      if (!s) throw problems.notFound();
      if (!sessionBookable({ status: s.status, startsAt: iso(s.startsAt) }, now())) throw notOpen();
      if ((await repo.setSessionCancelled(tx, id, body.reason.trim())) !== 1) throw notOpen();
    },
    { timeoutMs: TRAINING_TX_MS },
  );
  return { session: await sessionView(prisma, caller, id, { now }) };
}

/** POST /hr/training/sessions/:id/attendees: book people. Returns { replayed, session }. */
export async function bookAttendees({ prisma, ctx, caller, idem, id, body, now }) {
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockTimeout(tx);
        const s = await repo.lockSession(tx, id); // the row lock: the seats are counted one booking after the other
        if (!s) throw problems.notFound();
        if (!sessionBookable({ status: s.status, startsAt: iso(s.startsAt) }, now())) throw notOpen();
        const scope = requireScope(await scopeOf(tx, caller.userId, "hr.training.manage"));
        const people = await staffManyInScope(tx, scope, body.staffIds);
        if (people.length !== body.staffIds.length) throw problems.notFound();
        const sessionDate = hospitalDate(new Date(s.startsAt));
        const booked = await repo.bookedAmong(tx, id, body.staffIds);
        const bad = people.filter((p) => booked.has(p.id) || bookingProblem(p, sessionDate) !== null).map((p) => p.id);
        if (bad.length > 0) throw new HttpProblem(409, PROBLEM.TRAINING_NOT_BOOKABLE, "Some of these people cannot be booked on this session", { staffIds: bad });
        const left = seatsLeft(s.capacity, s.booked);
        if (body.staffIds.length > left) throw new HttpProblem(409, PROBLEM.SESSION_FULL, "There are not enough seats left", { seatsLeft: left });
        for (const staffId of body.staffIds) await repo.insertAttendee(tx, id, staffId);
        return { status: 200, resourceId: id };
      }),
    { timeoutMs: TRAINING_TX_MS },
  );
  return { replayed: out.replayed, session: await sessionView(prisma, caller, id, { now }) };
}

/** POST /hr/training/sessions/:id/attendees/remove: take people off before the session starts. */
export async function removeAttendees({ prisma, ctx, caller, id, body, now }) {
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const s = await repo.lockSession(tx, id);
      if (!s) throw problems.notFound();
      if (!sessionBookable({ status: s.status, startsAt: iso(s.startsAt) }, now())) throw notOpen();
      const scope = requireScope(await scopeOf(tx, caller.userId, "hr.training.manage"));
      const people = await staffManyInScope(tx, scope, body.staffIds);
      const booked = await repo.bookedAmong(tx, id, people.map((p) => p.id));
      if (people.length !== body.staffIds.length || booked.size !== body.staffIds.length) throw problems.notFound();
      for (const staffId of body.staffIds) await repo.removeAttendee(tx, id, staffId);
    },
    { timeoutMs: TRAINING_TX_MS },
  );
  return { session: await sessionView(prisma, caller, id, { now }) };
}

/** POST /hr/training/sessions/:id/attendance: marks from the start until 7 days after the end; never for oneself; the session becomes HELD. */
export async function recordAttendance({ prisma, ctx, caller, id, body, now }) {
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const s = await repo.lockSession(tx, id);
      if (!s) throw problems.notFound();
      if (caller.staffId && body.marks.some((m) => m.staffId === caller.staffId)) throw problems.forbidden(PROBLEM.OWN_RECORD, "Nobody records their own attendance");
      if (s.status === "CANCELLED") throw notOpen();
      const session = { status: s.status, startsAt: iso(s.startsAt), endsAt: iso(s.endsAt) };
      if (!attendanceOpen(session, now())) {
        const w = attendanceWindow(session);
        throw new HttpProblem(409, PROBLEM.ATTENDANCE_WINDOW_CLOSED, "Attendance is recorded after the session starts and within 7 days after it ends", { opensAt: w.opensAt, closesAt: w.closesAt });
      }
      const scope = requireScope(await scopeOf(tx, caller.userId, "hr.training.manage"));
      const ids = body.marks.map((m) => m.staffId);
      const people = await staffManyInScope(tx, scope, ids);
      const booked = await repo.bookedAmong(tx, id, ids);
      if (people.length !== ids.length || booked.size !== ids.length) throw problems.notFound();
      for (const m of body.marks) {
        // ATTENDED with PASSED or no result makes the completion (TE3), FAILED or ABSENT does not: the database decides (hr_training_attendee_complete).
        await repo.markAttendee(tx, id, m.staffId, { attendance: m.attendance, result: m.attendance === "ATTENDED" ? m.result : null });
      }
      if (s.status === "SCHEDULED") await repo.setSessionHeld(tx, id);
    },
    { timeoutMs: TRAINING_TX_MS },
  );
  return { session: await sessionView(prisma, caller, id, { now }) };
}

// ---- Completions
/** POST /hr/training/completions: a certificate obtained outside. Returns { status: 201, replayed, completion }. */
export async function recordCertificate({ prisma, ctx, caller, idem, body, now }) {
  if (caller.staffId && caller.staffId === body.staffId) throw problems.forbidden(PROBLEM.OWN_RECORD, "Nobody records their own certificate");
  if (body.completedOn > hospitalDate(now())) throw problems.validation([{ field: "completedOn", message: "A certificate is not dated in the future" }]);
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockTimeout(tx);
        const scope = requireScope(await scopeOf(tx, caller.userId, "hr.training.manage"));
        const person = await staffInScope(tx, scope, body.staffId);
        const course = await repo.lockCourse(tx, body.courseId);
        if (!person || person.status === "EXITED" || !course || !course.active) throw problems.notFound();
        if (await repo.externalDuplicate(tx, { staffId: body.staffId, courseId: body.courseId, completedOn: body.completedOn })) {
          throw problems.conflict("This certificate is already recorded");
        }
        const id = await repo.insertExternal(tx, {
          staffId: body.staffId,
          courseId: body.courseId,
          completedOn: body.completedOn,
          issuer: body.issuer.trim(),
          certificateNo: body.certificateNo.trim(),
          validityMonths: course.validityMonths,
        });
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: TRAINING_TX_MS },
  );
  return { status: out.status, replayed: out.replayed, completion: completionView(await repo.findCompletion(prisma, out.resourceId)) };
}

/** POST /hr/training/completions/:id/void: a wrong completion, with a reason; the row is kept. */
export async function voidCompletion({ prisma, ctx, caller, id, body }) {
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const scope = requireScope(await scopeOf(tx, caller.userId, "hr.training.manage"));
      const k = await repo.findCompletion(tx, id);
      if (!k || !(await staffInScope(tx, scope, k.staffId))) throw problems.notFound();
      if (caller.staffId && caller.staffId === k.staffId) throw problems.forbidden(PROBLEM.OWN_RECORD, "Nobody changes their own training record");
      if (k.voided) throw problems.conflict("This completion is already voided");
      if ((await repo.voidCompletion(tx, id, body.reason.trim())) !== 1) throw problems.conflict("This completion is already voided");
    },
    { timeoutMs: TRAINING_TX_MS },
  );
  return { completion: completionView(await repo.findCompletion(prisma, id)) };
}

// ---- Due, the picker, a person's training
function decodeCursor(cursor) {
  if (cursor === undefined) return null;
  try {
    const p = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof p.n !== "string" || !/^[0-9a-f-]{36}$/.test(p.i) || typeof p.c !== "string") throw new Error("bad");
    return { name: p.n, id: p.i, code: p.c };
  } catch {
    throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
}

/** POST /hr/training/due/search: people with DUE, EXPIRING or EXPIRED mandatory training inside the reader's scope (people who left are not shown, TE16). */
export async function searchDue({ prisma, caller, body, now }) {
  const scope = requireScope(await scopeOf(prisma, caller.userId, "hr.training.read"));
  const today = hospitalDate(now());
  const rows = await repo.dueRows(prisma, {
    scope,
    today,
    departmentId: body.departmentId ?? null,
    designationId: body.designationId ?? null,
    courseId: body.courseId ?? null,
    status: body.status ?? null,
    after: decodeCursor(body.cursor),
    limit: DUE_PAGE + 1,
  });
  const shown = rows.slice(0, DUE_PAGE);
  const last = shown.at(-1);
  return {
    rows: shown.map((r) => ({ staff: staffRef({ id: r.staffId, fullName: r.fullName, employeeNo: r.employeeNo, designation: r.designation, department: r.department }), ...dueCourseView({ ...r, courseId: r.courseId }) })),
    nextCursor: rows.length > DUE_PAGE ? Buffer.from(JSON.stringify({ n: last.fullName, i: last.staffId, c: last.courseCode }), "utf8").toString("base64url") : null,
  };
}

/** POST /hr/training/people/search: the staff picker (a POST: the text never travels in a URL). */
export async function pickPeople({ prisma, caller, body, now }) {
  const training = await scopeOf(prisma, caller.userId, "hr.training.manage");
  const exits = await scopeOf(prisma, caller.userId, "hr.exit.manage");
  const scope = requireScope(unionScope(training, exits));
  const rows = await repo.pickerRows(prisma, { scope, q: body.q, courseId: body.courseId ?? null, today: hospitalDate(now()) });
  return { staff: rows.map((r) => ({ ...staffRef(r), dueStatus: r.dueStatus ?? null })) };
}

/** One person's training: every mandatory course with its status, the completions, the sessions. `mayRecord` is whether the viewer may record a certificate for them. */
async function trainingOf(db, person, { now, mayRecord }) {
  const today = hospitalDate(now());
  const [due, completions, sessions] = await Promise.all([repo.dueOfStaff(db, person.id, today), repo.completionsOfStaff(db, person.id), repo.sessionsOfStaff(db, person.id)]);
  return {
    staff: staffRef(person),
    due: due.map(dueCourseView),
    completions: completions.map(completionView),
    sessions: sessions.map((r) => ({ session: summaryView(r), attendance: r.attendance, result: r.result ?? null })),
    youCan: { recordCertificate: mayRecord },
  };
}

/** GET /hr/staff/:id/training: for a reader of training, inside their scope (a 404 outside it). */
export async function staffTraining({ prisma, caller, staffId, now }) {
  const scope = requireScope(await scopeOf(prisma, caller.userId, "hr.training.read"));
  const person = await staffInScope(prisma, scope, staffId);
  if (!person) throw problems.notFound();
  let mayRecord = false;
  if (hasPermission(caller, "hr.training.manage") && caller.staffId !== staffId && person.status !== "EXITED") {
    mayRecord = (await staffInScope(prisma, await scopeOf(prisma, caller.userId, "hr.training.manage"), staffId)) !== null;
  }
  return trainingOf(prisma, person, { now, mayRecord });
}

/** GET /hr/me/training: my own, the staff id taken from the session; I never record my own certificate. */
export async function myTraining({ prisma, caller, now }) {
  const id = ownStaffId(caller);
  const person = await staffInScope(prisma, { all: true, nursing: false, departmentId: null }, id);
  if (!person) throw new HttpProblem(403, PROBLEM.NO_STAFF_RECORD, "This login is not linked to a staff record");
  return trainingOf(prisma, person, { now, mayRecord: false });
}

