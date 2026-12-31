// OT booking, the pre-anaesthetic check and the procedure consent (slice 22, Inpatient care 8; O3, O4 and the lists of O9).
//
// Scope: ot.booking.write is hospital-wide and the service narrows it to the DEPARTMENT of the admission (a doctor books, reschedules, cancels and
// takes the consent for the admissions of his own department); ot.pac.record is hospital-wide (the anaesthetist, any booking); ot.schedule.read is
// read per OT unit or hospital-wide, narrowed to the department for a doctor or head of department (internal/ot-view.js). Anything outside the scope
// is a 404, also for a guessed id. Opening a booking writes an ACCESS row (ot_booking).
//
// Confirmation (O3.5): a booking is CONFIRMED only while its latest pre-anaesthetic check says FIT or FIT_WITH_CONDITIONS, was signed not after the
// start and at most 7 days before it, and a live procedure consent exists. The transaction that records the last of the two, a later NOT_FIT or
// DEFERRED check, a void and a reschedule all settle the status here; the database refuses a CONFIRMED booking without them at commit (HIS30).
// Lock order of a write: Idempotency-Key, the admission (a new booking) or the booking (everything else); a booking is never locked after its
// admission. Two bookings racing for one slot: the exclusion constraint lets one commit and refuses the other (409 theatre_slot_taken).
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { bookingEndAt, bookingStartProblem, BOOKING_CHANGEABLE_STATUSES, BOOKING_STATUS_LABELS, consentSignedAtProblem, durationProblem, scheduleDayBounds } from "@his/shared/ot-rules";
import { recordAccess } from "#platform/audit/access-log.js";
import { pgCode, withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout, person, requireVersion, scopeOf } from "../../internal/common.js";
import {
  bookingRow,
  bookingViews,
  bookingVisible,
  recordsMayRead,
  consentById,
  consentView,
  pacById,
  latestPacs,
  liveConsents,
  mayBookFor,
  mayRecordPac,
  narrowsToDepartment,
  otCaller,
  OT,
  pacTick,
  pacView,
  patientLine,
  settledStatus,
} from "../../internal/ot-view.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM } from "../../internal/views.js";
import { CARE, careRowOr404, notInWard } from "../../internal/ward-care.js";
import { lockAdmission } from "../../internal/write.js";
import * as repo from "./ot-booking.repo.js";

export const CREATE_BOOKING_SCOPE = "inpatient.ot_booking";
export const PAC_SCOPE = "inpatient.ot_pac";
export const CONSENT_SCOPE = "inpatient.ot_consent";
export const PAC_QUEUE_LISTED = 200;
export const IMPLANT_SEARCH_LISTED = 30;

const stateChanged = (status) => new HttpProblem(409, PROBLEM.BOOKING_STATE_CHANGED, "This booking changed meanwhile: reload it", { status });
const slotTaken = () => new HttpProblem(409, PROBLEM.THEATRE_SLOT_TAKEN, "That slot in this theatre is already booked");
const requireStaff = (caller) => {
  if (!caller.staffId) throw problems.forbidden();
};

/** An exclusion violation (23P01) is a taken slot; anything else is not ours (the driver's error is left as it is). */
const slotTakenOr = (e) => (pgCode(e) === "23P01" ? slotTaken() : e);

const startProblem = (startAt, now) => {
  const code = bookingStartProblem(startAt, now);
  if (code === "in_past") return { field: "startAt", code, message: "The operation cannot start in the past" };
  if (code === "too_far") return { field: "startAt", code, message: "The operation is booked at most 30 days ahead" };
  return null;
};

// ---- Reads
/** The booking row the caller may read, or a 404. */
async function readableRow(db, caller, id, { recordsRead = false } = {}) {
  const row = await bookingRow(db, id);
  if (!row || !(bookingVisible(caller, row) || (recordsRead && recordsMayRead(caller, row)))) throw problems.notFound();
  return row;
}

/** GET /bookings/:id: { booking }, with an ACCESS row. */
export async function getBooking({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const me = await otCaller(tx, caller);
    const row = await readableRow(tx, me, id, { recordsRead: true });
    await recordAccess(tx, "ot_booking", id);
    return { booking: (await bookingViews(tx, [row], { caller: me, now }))[0] };
  });
}

/** GET /theatres: the active theatres the caller may see (their units' for a unit grant, else all). */
export async function listTheatres({ prisma, caller }) {
  const unitIds = visibleUnitIds(caller);
  const rows = unitIds !== null && unitIds.length === 0 ? [] : await repo.theatres(prisma, { unitIds });
  return { theatres: rows.map(({ id, code, name }) => ({ id, code, name })) };
}

/** The OT units a unit-scoped grant covers, or null when the caller sees every unit (hospital-wide). */
function visibleUnitIds(caller) {
  const scopes = [OT.SCHEDULE, OT.BOOK, OT.PAC, OT.CASE].map((c) => scopeOf(caller, c)).filter((s) => s !== null);
  if (scopes.length === 0) throw problems.forbidden();
  if (scopes.some((s) => s.all)) return null;
  return [...new Set(scopes.flatMap((s) => [...s.units]))];
}

/** GET /schedule?date=&theatreId?: { date, asOf, theatres: [{ ...Theatre, bookings: [ScheduleBooking] }] }. */
export async function getSchedule({ prisma, caller, query, now }) {
  const me = await otCaller(prisma, caller);
  const scope = scopeOf(me, OT.SCHEDULE);
  if (!scope) throw problems.forbidden();
  const { from, to } = scheduleDayBounds(query.date);
  const narrowed = scope.all && narrowsToDepartment(me);
  const departmentId = narrowed ? me.departmentId : null;
  const unitIds = scope.all ? null : [...scope.units];
  if (narrowed && departmentId === null) return { date: query.date, asOf: iso(now), theatres: [] };
  const [theatres, rows] = await Promise.all([
    unitIds !== null && unitIds.length === 0 ? [] : repo.theatres(prisma, { unitIds }),
    unitIds !== null && unitIds.length === 0 ? [] : repo.scheduleRows(prisma, { from, to, theatreId: query.theatreId ?? null, departmentId, unitIds }),
  ]);
  const ids = rows.map((r) => r.id);
  const [pacs, consents] = await Promise.all([latestPacs(prisma, ids), liveConsents(prisma, ids)]);
  const today = hospitalDate(now);
  const shown = query.theatreId ? theatres.filter((t) => t.id === query.theatreId) : theatres;
  return {
    date: query.date,
    asOf: iso(now),
    theatres: shown.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      bookings: rows
        .filter((r) => r.theatreId === t.id)
        .map((r) => ({
          id: r.id,
          status: r.status,
          statusText: statusText(r.status),
          startAt: iso(r.startAt),
          endAt: iso(r.endAt),
          durationMin: r.durationMin,
          patient: patientLine(r, today),
          ipNo: r.ipNo,
          wardName: r.wardName ?? null,
          procedureName: r.procedureName,
          procedureText: r.procedureText,
          side: r.side,
          surgeon: person(r.surgeonId, r.surgeonName),
          anaesthetist: r.anaesthetistId ? person(r.anaesthetistId, r.anaesthetistName) : null,
          plannedAnaesthesia: r.plannedAnaesthesia ?? null,
          pacTick: pacTick(pacs.get(r.id), r.startAt),
          consentTick: consents.has(r.id),
          caseId: r.caseId ?? null,
        })),
    })),
  };
}

const statusText = (s) => BOOKING_STATUS_LABELS[s];

/** GET /free-slots?date=&theatreId=&durationMin=: the gaps of the day from now, at least durationMin long (the Book OT screen's choices). */
export async function freeSlots({ prisma, query, now }) {
  const theatre = await repo.theatreById(prisma, query.theatreId);
  if (!theatre || !theatre.active) throw problems.notFound();
  const { from, to } = scheduleDayBounds(query.date);
  const MINUTE = 60_000;
  const horizon = Date.parse(bookingEndAt(now.toISOString(), 30 * 24 * 60));
  const startFloor = Math.max(Date.parse(from), Math.ceil(now.getTime() / (5 * MINUTE)) * 5 * MINUTE);
  const dayEnd = Math.min(Date.parse(to), horizon);
  const busy = await repo.busyIn(prisma, { theatreId: query.theatreId, from, to });
  const slots = [];
  let cursor = startFloor;
  for (const b of busy) {
    const s = b.startAt.getTime();
    if (s - cursor >= query.durationMin * MINUTE && s > cursor) slots.push({ startAt: new Date(cursor).toISOString(), endAt: new Date(s).toISOString() });
    cursor = Math.max(cursor, b.endAt.getTime());
  }
  if (dayEnd - cursor >= query.durationMin * MINUTE) slots.push({ startAt: new Date(cursor).toISOString(), endAt: new Date(dayEnd).toISOString() });
  return { date: query.date, theatreId: query.theatreId, slots };
}

/** GET /pac-queue: bookings that need a (valid, fit) pre-anaesthetic check, soonest first (ot.pac.record, hospital-wide). */
export async function pacQueue({ prisma, caller, now }) {
  if (!mayRecordPac(caller)) throw problems.forbidden();
  const rows = await repo.pacQueueRows(prisma, { now: now.toISOString(), limit: PAC_QUEUE_LISTED * 3 });
  const pacs = await latestPacs(prisma, rows.map((r) => r.id));
  const today = hospitalDate(now);
  const out = [];
  for (const r of rows) {
    const pac = pacs.get(r.id) ?? null;
    let why = null;
    if (pac === null) why = "NO_CHECK";
    else if (pac.fitness === "NOT_FIT") why = "NOT_FIT";
    else if (pac.fitness === "DEFERRED") why = "DEFERRED";
    else if (!pacTick(pac, r.startAt)) why = "TOO_OLD";
    if (why === null) continue;
    out.push({
      bookingId: r.id,
      startAt: iso(r.startAt),
      durationMin: r.durationMin,
      theatre: { id: r.theatreId, code: r.theatreCode, name: r.theatreName },
      patient: patientLine(r, today),
      ipNo: r.ipNo,
      wardName: r.wardName ?? null,
      procedureText: r.procedureText,
      side: r.side,
      surgeon: person(r.surgeonId, r.surgeonName),
      plannedAnaesthesia: r.plannedAnaesthesia ?? null,
      latestFitness: pac?.fitness ?? null,
      why,
    });
    if (out.length >= PAC_QUEUE_LISTED) break;
  }
  return { asOf: iso(now), rows: out };
}

/** GET /admissions/:id/ot: the chart's OT tab (the admission's bookings, newest first); the case part is added by the case feature. */
export async function chartOt({ prisma, ctx, caller, id, now, chartCases = null }) {
  return withTx(prisma, ctx, async (tx) => {
    const me = await otCaller(tx, caller);
    const adm = await careRowOr404(tx, id, me, CARE.CHART);
    await recordAccess(tx, "admission", id);
    const rows = await repo.admissionRows(tx, id);
    // The chart reader of the department reads the department's bookings: the booking scope is the admission's, not the OT schedule's.
    const views = await bookingViews(tx, rows, { caller: me, now });
    const cases = chartCases ? await chartCases(tx, rows.map((r) => r.id), { caller: me, now }) : new Map();
    return {
      admissionId: id,
      bookings: views.map((booking) => ({ booking, case: cases.get(booking.id) ?? null })),
      youCan: { book: mayBookFor(me, { departmentId: adm.departmentId }) && adm.status === "IN_WARD" },
    };
  });
}

/** GET /admissions/:id/ot-options: what the Book OT form offers (ot.booking.write for the admission's department). */
export async function bookingOptions({ prisma, caller, id }) {
  const me = await otCaller(prisma, caller);
  const adm = await bookableAdmission(prisma, me, id);
  const [procedures, surgeons, anaesthetists, theatres] = await Promise.all([
    repo.procedures(prisma),
    repo.staffHolding(prisma, { departmentId: adm.departmentId, permission: OT.BOOK }),
    repo.staffHolding(prisma, { departmentId: null, permission: OT.PAC }),
    repo.theatres(prisma, {}),
  ]);
  return {
    procedures,
    surgeons: surgeons.map((s) => person(s.staffId, s.fullName)),
    anaesthetists: anaesthetists.map((s) => person(s.staffId, s.fullName)),
    theatres: theatres.map(({ id: tid, code, name }) => ({ id: tid, code, name })),
  };
}

/** POST /implant-items/search: active implant items by name or code, for the "implants needed" field (ot.booking.write). */
export async function searchImplants({ prisma, body }) {
  return { rows: await repo.searchImplants(prisma, { q: body.q ?? null, limit: IMPLANT_SEARCH_LISTED }) };
}

// ---- Booking
/** The admission row the caller may book for (ot.booking.write, same department), else a 404. */
async function bookableAdmission(db, me, id) {
  const [r] = await db.$queryRaw`SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.id = ${id}::uuid`;
  if (!r || !mayBookFor(me, r)) throw problems.notFound();
  return r;
}

/** POST /admissions/:id/ot-bookings (IK): { replayed, status, booking }. */
export async function createBooking({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const me = await otCaller(tx, caller);
      const row = await bookableAdmission(tx, me, id);
      const locked = await lockAdmission(tx, id);
      if (!locked) throw problems.notFound();
      if (locked.status !== "IN_WARD") throw notInWard(locked.status);
      const errors = [];
      const sp = startProblem(body.startAt, now);
      if (sp) errors.push(sp);
      if (durationProblem(body.durationMin)) errors.push({ field: "durationMin", code: "bad_duration", message: "The duration is 15 to 720 minutes" });
      if (!(await repo.procedureById(tx, body.procedureServiceId))) errors.push({ field: "procedureServiceId", message: "Choose an operation from the list" });
      if (!(await repo.staffMayHold(tx, { staffId: body.surgeonStaffId, permission: OT.BOOK, departmentId: row.departmentId }))) {
        errors.push({ field: "surgeonStaffId", message: "Choose a surgeon of this department" });
      }
      if (body.anaesthetistStaffId !== null && !(await repo.staffMayHold(tx, { staffId: body.anaesthetistStaffId, permission: OT.PAC }))) {
        errors.push({ field: "anaesthetistStaffId", message: "Choose an anaesthetist from the list" });
      }
      const theatre = await repo.theatreById(tx, body.theatreId);
      if (!theatre || !theatre.active) errors.push({ field: "theatreId", message: "Choose a theatre from the list" });
      const implants = await repo.implantItems(tx, body.implantsNeeded.map((n) => n.itemId));
      body.implantsNeeded.forEach((n, i) => {
        if (!implants.get(n.itemId)?.active) errors.push({ field: `implantsNeeded.${i}.itemId`, message: "Choose an implant from the list" });
      });
      if (errors.length > 0) throw problems.validation(errors);
      let bookingId;
      try {
        bookingId = await repo.insertBooking(tx, { ...body, admissionId: id, patientId: locked.patientId });
      } catch (e) {
        throw slotTakenOr(e);
      }
      for (const n of body.implantsNeeded) await repo.insertImplantNeed(tx, { bookingId, itemId: n.itemId, quantity: n.quantity });
      return { status: 201, resourceId: bookingId };
    });
    if (out.replayed) await recordAccess(tx, "ot_booking", out.resourceId);
    const me = await otCaller(tx, caller);
    return { replayed: out.replayed, status: out.status, booking: (await bookingViews(tx, [await bookingRow(tx, out.resourceId)], { caller: me, now }))[0] };
  });
}

/** The booking for a write by a doctor of the department (404 otherwise), locked FOR UPDATE; 409 booking_state_changed unless BOOKED or CONFIRMED. */
async function lockedForDoctor(tx, me, id, { version = null } = {}) {
  const row = await bookingRow(tx, id);
  if (!row || !bookingVisible(me, row) || !mayBookFor(me, row)) throw problems.notFound();
  return lockedChangeable(tx, id, version, row);
}

async function lockedChangeable(tx, id, version, row) {
  const locked = await repo.lockBooking(tx, id);
  if (!locked) throw problems.notFound();
  if (!BOOKING_CHANGEABLE_STATUSES.includes(locked.status)) throw stateChanged(locked.status);
  if (version !== null) requireVersion(locked, version);
  return { row, locked };
}

/** The status the booking settles at from its latest check and live consent (read now, in the transaction that locked the booking). */
async function settle(tx, locked) {
  const [pacs, consents] = await Promise.all([latestPacs(tx, [locked.id]), liveConsents(tx, [locked.id])]);
  return settledStatus({ pac: pacs.get(locked.id) ?? null, consent: consents.get(locked.id) ?? null, startAt: locked.startAt });
}

async function respond(tx, me, id, now, extra = {}) {
  return { ...extra, booking: (await bookingViews(tx, [await bookingRow(tx, id)], { caller: me, now }))[0] };
}

/** POST /bookings/:id/reschedule: { booking }. The check and consent stay; the booking is settled again against the new start. */
export async function rescheduleBooking({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const me = await otCaller(tx, caller);
    const { locked } = await lockedForDoctor(tx, me, id, { version: body.version });
    const errors = [];
    const sp = startProblem(body.startAt, now);
    if (sp) errors.push(sp);
    const theatre = await repo.theatreById(tx, body.theatreId);
    if (!theatre || !theatre.active) errors.push({ field: "theatreId", message: "Choose a theatre from the list" });
    if (errors.length > 0) throw problems.validation(errors);
    const status = await settle(tx, { ...locked, startAt: new Date(body.startAt) });
    try {
      await repo.reschedule(tx, { id, version: locked.version, theatreId: body.theatreId, startAt: body.startAt, durationMin: body.durationMin, reason: body.reason, status });
    } catch (e) {
      throw slotTakenOr(e);
    }
    return respond(tx, me, id, now);
  });
}

/** POST /bookings/:id/cancel: { booking }. A doctor of the department, or the OT nurse of the theatre's unit. */
export async function cancelBooking({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const me = await otCaller(tx, caller);
    const row = await bookingRow(tx, id);
    if (!row || !bookingVisible(me, row)) throw problems.notFound();
    const nurse = scopeOf(me, OT.CASE) !== null && (scopeOf(me, OT.CASE).all || scopeOf(me, OT.CASE).units.has(row.theatreUnitId));
    if (!mayBookFor(me, row) && !nurse) throw problems.notFound();
    const { locked } = await lockedChangeable(tx, id, body.version, row);
    await repo.cancel(tx, { id, version: locked.version, reason: body.reason });
    return respond(tx, me, id, now);
  });
}

// ---- The pre-anaesthetic check
/** POST /bookings/:id/pac (IK): { replayed, status, pac, booking }. */
export async function recordPac({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const me = await otCaller(tx, caller);
      if (!mayRecordPac(me)) throw problems.forbidden();
      const row = await bookingRow(tx, id);
      if (!row) throw problems.notFound();
      const { locked } = await lockedChangeable(tx, id, null, row);
      const version = await repo.nextPacVersion(tx, id);
      const pacId = await repo.insertPac(tx, id, version, body);
      const status = await settle(tx, locked);
      if (status !== locked.status) await repo.setStatus(tx, { id, version: locked.version, status });
      return { status: 201, resourceId: pacId, bookingId: id };
    });
    const me = await otCaller(tx, caller);
    if (out.replayed) await recordAccess(tx, "ot_booking", id);
    return { replayed: out.replayed, status: out.status, ...(await respond(tx, me, id, now, { pac: pacView(await pacById(tx, out.resourceId)) })) };
  });
}

// ---- The procedure consent
/** POST /bookings/:id/consents (IK): { replayed, status, consent, booking }. */
export async function recordConsent({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const me = await otCaller(tx, caller);
      const { locked } = await lockedForDoctor(tx, me, id);
      const problem = consentSignedAtProblem(body.signedAt, now);
      if (problem) {
        throw problems.validation([{ field: "signedAt", code: problem, message: problem === "in_future" ? "The consent cannot be signed in the future" : "The consent was signed more than 7 days ago" }]);
      }
      if ((await liveConsents(tx, [id])).has(id)) throw new HttpProblem(409, PROBLEM.CONSENT_EXISTS, "A procedure consent is already recorded: void it first");
      const consentId = await repo.insertConsent(tx, id, body);
      const status = await settle(tx, locked);
      if (status !== locked.status) await repo.setStatus(tx, { id, version: locked.version, status });
      return { status: 201, resourceId: consentId };
    });
    const me = await otCaller(tx, caller);
    if (out.replayed) await recordAccess(tx, "ot_booking", id);
    return { replayed: out.replayed, status: out.status, ...(await respond(tx, me, id, now, { consent: consentView(await consentById(tx, out.resourceId)) })) };
  });
}

/** POST /bookings/:id/consents/:consentId/void: { consent, booking }. The booking returns to BOOKED. */
export async function voidConsent({ prisma, ctx, caller, id, consentId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const me = await otCaller(tx, caller);
    const { locked } = await lockedForDoctor(tx, me, id);
    const consent = await repo.lockConsent(tx, { id: consentId, bookingId: id });
    if (!consent) throw problems.notFound();
    if (consent.voidedAt !== null) throw new HttpProblem(409, PROBLEM.CONSENT_MISSING, "This consent is already voided");
    await repo.voidConsent(tx, { id: consentId, reason: body.reason });
    const status = await settle(tx, locked);
    if (status !== locked.status) await repo.setStatus(tx, { id, version: locked.version, status });
    return respond(tx, me, id, now, { consent: consentView(await consentById(tx, consentId)) });
  });
}
