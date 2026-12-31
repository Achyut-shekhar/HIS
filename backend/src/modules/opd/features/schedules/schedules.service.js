// Doctors' schedules (slice 18, spec A3 and A8): weekly sessions per doctor and
// department, and the days or hours a doctor is not available. A session is
// never edited: a change ends the old one and adds a new one from a date. Adding
// an unavailability or ending a session never cancels an appointment; it answers
// how many booked appointments it leaves to rebook (the same rule as the
// to-rebook list). The doctor must be eligible for OPD visits in the department
// when a session is added (the rules of a visit, now: whether the doctor is still
// eligible on a future day is not knowable, so check-in is the authority).
import { addDays } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { appointmentToRebook, parseTime, slotsForDay } from "@his/shared/appointment-rules";
import { loadDoctorFacts } from "#modules/hr/index.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockTimeout } from "../visits/visits.service.js";
import { visitDoctorProblem } from "../visits/visits.policy.js";
import * as repo from "./schedules.repo.js";

export const ADD_SESSION_SCOPE = "opd.schedule_session";
export const ADD_UNAVAILABLE_SCOPE = "opd.schedule_unavailable";

const doctorOf = (r) => ({ staffId: r.doctorStaffId, fullName: r.doctorName });

/** A session row as the rules take it. */
export const sessionFact = (r) => ({
  id: r.id,
  weekday: r.weekday,
  start: r.start,
  end: r.end,
  slotMinutes: r.slotMinutes,
  perSlot: r.perSlot,
  validFrom: r.validFrom,
  validTo: r.validTo,
  departmentId: r.departmentId,
  departmentName: r.departmentName,
});

const unavailableFact = (r) => ({ date: r.date, from: r.from, to: r.to, withdrawnAt: r.withdrawnAt });

/** How many places a session offers in a day (its slots). */
const slotCountOf = (r) => (parseTime(r.end) - parseTime(r.start)) / r.slotMinutes;

function toSessionView(r) {
  return {
    id: r.id,
    doctor: doctorOf(r),
    department: { id: r.departmentId, name: r.departmentName },
    weekday: r.weekday,
    start: r.start,
    end: r.end,
    slotMinutes: r.slotMinutes,
    perSlot: r.perSlot,
    slotCount: slotCountOf(r),
    validFrom: r.validFrom,
    validTo: r.validTo,
    version: r.version,
  };
}

function toUnavailableView(r) {
  return { id: r.id, doctor: doctorOf(r), date: r.date, from: r.from, to: r.to, reason: r.reason, version: r.version, withdrawnAt: r.withdrawnAt ? r.withdrawnAt.toISOString() : null };
}

/**
 * The schedule facts of some doctors from a date on, for the appointment rules: Map doctor id ->
 * { sessions (rules shape, with department), unavailable }.
 */
export async function scheduleFacts(db, { doctorStaffIds, from }) {
  const [sessions, unavailable] = await Promise.all([
    repo.sessionsFrom(db, { from, doctorStaffIds }),
    repo.unavailableFrom(db, { from, doctorStaffIds }),
  ]);
  const out = new Map(doctorStaffIds.map((id) => [id, { sessions: [], unavailable: [] }]));
  for (const s of sessions) out.get(s.doctorStaffId).sessions.push(sessionFact(s));
  for (const u of unavailable) out.get(u.doctorStaffId).unavailable.push(unavailableFact(u));
  return out;
}

/** The ids of the doctors of a department with a session in force on or after a date (a superset of those working that day). */
export async function doctorsWithSessions(db, { from, departmentId }) {
  const rows = await repo.sessionsFrom(db, { from, departmentId });
  return [...new Set(rows.map((r) => r.doctorStaffId))];
}

/** The slots a doctor offers on a date: [{ sessionId, departmentId, start, end, slotMinutes, capacity }], by start. */
export function offeredSlots(facts, date) {
  const dept = new Map(facts.sessions.map((s) => [s.id, s.departmentId]));
  return slotsForDay({ sessions: facts.sessions, unavailable: facts.unavailable, date }).map((s) => ({ ...s, departmentId: dept.get(s.sessionId) }));
}

/** The ids of BOOKED appointments { id, date, slotStart } that facts leave to rebook. */
function rebookIds(booked, facts, today) {
  return new Set(booked.filter((a) => appointmentToRebook({ status: "BOOKED", date: a.date, slotStart: a.slotStart }, facts, today)).map((a) => a.id));
}

/** How many booked appointments of the doctor the hypothetical facts newly leave to rebook. */
async function impactOn(db, { doctorStaffId, today, change }) {
  const facts = (await scheduleFacts(db, { doctorStaffIds: [doctorStaffId], from: today })).get(doctorStaffId);
  const booked = await repo.bookedOfDoctors(db, { doctorStaffIds: [doctorStaffId], from: today });
  const before = rebookIds(booked, facts, today);
  const after = rebookIds(booked, change(facts), today);
  let n = 0;
  for (const id of after) if (!before.has(id)) n++;
  return n;
}

const withUnavailable = (u) => (facts) => ({ ...facts, unavailable: [...facts.unavailable, { date: u.date, from: u.from ?? null, to: u.to ?? null, withdrawnAt: null }] });
const withSessionEnded = (sessionId, lastDate) => (facts) => ({
  ...facts,
  sessions: facts.sessions.map((s) => (s.id === sessionId ? { ...s, validTo: lastDate } : s)),
});

/** GET /opd/schedules: sessions in force or future, and unavailability in force and dated today or later. */
export async function listSchedules(prisma, { today, departmentId = null, doctorStaffId = null }) {
  const filter = { from: today, doctorStaffIds: doctorStaffId ? [doctorStaffId] : null, departmentId };
  const [sessions, unavailable] = await Promise.all([repo.sessionsFrom(prisma, filter), repo.unavailableFrom(prisma, filter)]);
  return { sessions: sessions.map(toSessionView), unavailable: unavailable.map(toUnavailableView) };
}

/** Whether two sessions of one doctor clash: the same weekday, overlapping dates, overlapping times. */
function overlaps(a, b) {
  if (a.weekday !== b.weekday) return false;
  const aTo = a.validTo ?? "9999-12-31";
  const bTo = b.validTo ?? "9999-12-31";
  if (a.validFrom > bTo || b.validFrom > aTo) return false;
  return parseTime(a.start) < parseTime(b.end) && parseTime(b.start) < parseTime(a.end);
}

/**
 * POST /opd/schedules/sessions: { replayed, status, session }. 422 when it starts in the past or the doctor or department does not
 * fit; 409 doctor_not_eligible { reason }, 409 session_overlap.
 */
export async function addSession({ prisma, ctx, idem, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      if (body.validFrom < today) throw problems.validation([{ field: "validFrom", message: "A session cannot start in the past" }]);
      if (!(await repo.activeDepartmentExists(tx, body.departmentId))) {
        throw problems.validation([{ field: "departmentId", message: "Choose a department that takes OPD visits" }]);
      }
      const [facts] = await loadDoctorFacts(tx, { staffIds: [body.doctorStaffId], now });
      if (!facts) throw problems.validation([{ field: "doctorStaffId", message: "Choose a doctor of this department" }]);
      const reason = visitDoctorProblem(facts, body.departmentId, now);
      if (reason !== null) throw new HttpProblem(409, PROBLEM.DOCTOR_NOT_ELIGIBLE, "This doctor cannot take OPD visits in this department now", { reason });
      await lockByName(tx, `opd.schedule:${body.doctorStaffId}`);
      const mine = await repo.sessionsFrom(tx, { from: body.validFrom, doctorStaffIds: [body.doctorStaffId] });
      const fresh = { weekday: body.weekday, start: body.start, end: body.end, validFrom: body.validFrom, validTo: null };
      if (mine.some((s) => overlaps(s, fresh))) {
        throw new HttpProblem(409, PROBLEM.SESSION_OVERLAP, "This doctor already has a session at those times on that weekday: end it first");
      }
      const id = await repo.insertSession(tx, body);
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, session: toSessionView(await repo.sessionById(tx, out.resourceId)) };
  });
}

const staleSchedule = (title) => new HttpProblem(409, PROBLEM.SCHEDULE_STALE, title);

/** The last date a session may be given: not before yesterday, nor before it starts. 422 on lastDate. */
function checkLastDate(session, lastDate, today) {
  const earliest = session.validFrom > addDays(today, -1) ? session.validFrom : addDays(today, -1);
  if (lastDate < earliest) {
    throw problems.validation([{ field: "lastDate", message: session.validFrom > addDays(today, -1) ? "A session cannot end before it starts" : "A session cannot end before yesterday" }]);
  }
}
/** POST /opd/schedules/sessions/:id/end: { session, affected }. 404, 409 schedule_stale (ended already, or changed), 422 lastDate. */
export async function endSessionOf({ prisma, ctx, id, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    // The schedule lock first (as a booking takes it before it reads the session), then the session row: no wait cycle.
    const head = await repo.sessionById(tx, id);
    if (!head) throw problems.notFound();
    await lockByName(tx, `opd.schedule:${head.doctorStaffId}`);
    const s = await repo.lockSession(tx, id);
    if (!s) throw problems.notFound();
    if (s.validTo !== null || s.version !== body.version) throw staleSchedule("This session has already ended or was changed: reload it");
    checkLastDate(s, body.lastDate, today);
    const affected = await impactOn(tx, { doctorStaffId: s.doctorStaffId, today, change: withSessionEnded(s.id, body.lastDate) });
    if ((await repo.endSession(tx, { id: s.id, version: s.version, lastDate: body.lastDate })) !== 1) throw new Error("endSession: the locked session did not change");
    return { session: toSessionView(await repo.sessionById(tx, s.id)), affected };
  });
}

/** POST /opd/schedules/unavailable: { replayed, status, unavailable, affected }. 422 for a past date or an unknown doctor. */
export async function addUnavailable({ prisma, ctx, idem, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    let affected = 0;
    const out = await idempotent(tx, idem, async () => {
      if (body.date < today) throw problems.validation([{ field: "date", message: "Choose today or a later day" }]);
      const [doctor] = await tx.$queryRaw`SELECT id::text AS id FROM staff WHERE id = ${body.doctorStaffId}::uuid`;
      if (!doctor) throw problems.validation([{ field: "doctorStaffId", message: "Choose a doctor" }]);
      await lockByName(tx, `opd.schedule:${body.doctorStaffId}`);
      affected = await impactOn(tx, { doctorStaffId: body.doctorStaffId, today, change: withUnavailable(body) });
      const id = await repo.insertUnavailable(tx, { ...body, from: body.from ?? null, to: body.to ?? null });
      return { status: 201, resourceId: id };
    });
    const row = await repo.unavailableById(tx, out.resourceId);
    return { replayed: out.replayed, status: out.status, unavailable: toUnavailableView(row), affected: out.replayed ? 0 : affected };
  });
}

/** POST /opd/schedules/unavailable/:id/withdraw: { unavailable }. 404; 409 schedule_stale. */
export async function withdrawUnavailableOf({ prisma, ctx, id, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const u = await repo.lockUnavailable(tx, id);
    if (!u) throw problems.notFound();
    if (u.withdrawnAt !== null || u.version !== body.version || u.date < today) {
      throw staleSchedule("This unavailability was already withdrawn, is in the past, or was changed: reload it");
    }
    if ((await repo.withdrawUnavailable(tx, { id: u.id, version: u.version })) !== 1) throw new Error("withdrawUnavailable: the locked row did not change");
    return { unavailable: toUnavailableView(await repo.unavailableById(tx, u.id)) };
  });
}

/** POST /opd/schedules/impact: { affected } for a proposed unavailability, or for ending a session; nothing is written. */
export async function scheduleImpact({ prisma, body, today }) {
  if (body.kind === "UNAVAILABLE") {
    if (body.date < today) throw problems.validation([{ field: "date", message: "Choose today or a later day" }]);
    return { affected: await impactOn(prisma, { doctorStaffId: body.doctorStaffId, today, change: withUnavailable(body) }) };
  }
  const s = await repo.sessionById(prisma, body.sessionId);
  if (!s) throw problems.notFound();
  if (s.validTo !== null) throw staleSchedule("This session has already ended");
  checkLastDate(s, body.lastDate, today);
  return { affected: await impactOn(prisma, { doctorStaffId: s.doctorStaffId, today, change: withSessionEnded(s.id, body.lastDate) }) };
}
