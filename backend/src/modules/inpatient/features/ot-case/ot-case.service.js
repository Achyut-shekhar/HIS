// The OT case (slice 22, O5, O6 and O8): check in with the wristband, the times, the surgical safety checklist, the anaesthesia record and the
// operation note (draft, sign, frozen, addenda), and the close with the procedure, anaesthesia and OT time charges.
//
// Scope: a case is read by whoever may read its booking (ot.schedule.read: the unit's OT nurses, the anaesthetists, the superintendent, the doctors of the
// admission's department); the OT nurse of the theatre's unit (ot.case.run) checks in, sets times and closes; a checklist phase is also completed by the
// surgeon's department (ot.booking.write) or an anaesthetist (ot.pac.record); the anaesthetist writes the anaesthesia record (a doctor of the department
// too, for LOCAL); a doctor of the admission's department (ot.operation_note.write) writes the operation note. Anything outside the scope is a 404.
//
// Lock order of a write: Idempotency-Key, the booking (check-in and close), the case, then the records. The items part locks the case, then stock.
// The database repeats every rule (HIS30); the charges' rules are charge_guard's (HIS12).
import { hospitalDate } from "@his/shared/dates";
import { WRONG_PATIENT_TEXT } from "@his/shared/medication-rules";
import { PROBLEM } from "@his/shared/problems";
import {
  ANAESTHESIA_SERVICE_CODES,
  BOOKING_STATUS_LABELS,
  CASE_STATUS_LABELS,
  CASE_TIME_FIELDS,
  CHECKLIST_ITEMS,
  CHECKLIST_PHASES,
  OT_TIME_SERVICE_CODE,
  anaesthesiaSignMissing,
  caseTimeEntryProblem,
  caseTimeBeforePhase,
  caseTimeGate,
  caseTimeOrderProblems,
  checkInOpen,
  checkInOpensAt,
  checklistOrderProblem,
  closeMissing,
  nextChecklistPhase,
  operationNoteSignMissing,
  otBlocks,
  scheduleDayBounds,
} from "@his/shared/ot-rules";
import { recordAccess } from "#platform/audit/access-log.js";
import { postFee, priceFee } from "#modules/billing/index.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout, person, requireVersion, scopeOf } from "../../internal/common.js";
import {
  bookingRow,
  bookingViews,
  bookingVisible,
  recordsMayRead,
  maySurgeonOf,
  mayNoteFor,
  mayRecordPac,
  mayRunCase,
  otCaller,
  OT,
  patientLine,
} from "../../internal/ot-view.js";
import * as repo from "./ot-case.repo.js";

export const CHECK_IN_SCOPE = "inpatient.ot_check_in";
export const CLOSE_SCOPE = "inpatient.ot_close";
export const ANAESTHESIA_ADDENDUM_SCOPE = "inpatient.ot_anaesthesia_addendum";
export const NOTE_ADDENDUM_SCOPE = "inpatient.ot_note_addendum";
export const DAY_LISTED = 200;

const requireStaff = (caller) => {
  if (!caller.staffId) throw problems.forbidden();
};
const wrongPatient = () => new HttpProblem(409, PROBLEM.WRONG_PATIENT, WRONG_PATIENT_TEXT);
const stateChanged = (status) => new HttpProblem(409, PROBLEM.BOOKING_STATE_CHANGED, "This booking changed meanwhile: reload it", { status });
export const notInProgress = () => new HttpProblem(409, PROBLEM.CASE_NOT_IN_PROGRESS, "This case is closed: nothing more is added or changed");
const signed = () => new HttpProblem(409, PROBLEM.RECORD_SIGNED, "This record is signed and frozen: write an addendum");
const stale = () => new HttpProblem(409, PROBLEM.NOTE_VERSION_STALE, "Someone saved this record since you opened it: reload it");
const notSignedYet = () => new HttpProblem(409, PROBLEM.INVALID_STATE, "An addendum is written only to a signed record", { status: "DRAFT" });
const instantOf = (v) => (v === null || v === undefined ? null : iso(v));

/** What the items part (backend 3) plugs in: `forCases(db, caseIds)` -> Map case id -> { items: [ItemLine], implants: [ImplantLine] }. Nothing by default. */
export const NO_ITEMS = Object.freeze({ forCases: async () => new Map() });

// ---- Views
const addendaView = (list) => (list ?? []).map((a) => ({ id: a.id, text: a.text, writtenBy: person(a.staffId, a.staffName), writtenAt: iso(a.writtenAt) }));

const anaesthesiaView = (r, addenda) =>
  r
    ? {
        id: r.id,
        version: r.version,
        anaesthesiaType: r.anaesthesiaType,
        asaClass: r.asaClass,
        airwayDevice: r.airwayDevice ?? null,
        drugsAndDoses: r.drugsAndDoses ?? null,
        fluidsAndBlood: r.fluidsAndBlood ?? null,
        estimatedBloodLossMl: r.estimatedBloodLossMl ?? null,
        events: r.events ?? null,
        status: r.status,
        savedBy: person(r.savedByStaffId, r.savedByName),
        savedAt: iso(r.savedAt),
        signedBy: r.signedAt ? person(r.signedByStaffId, r.signedByName) : null,
        signedAt: r.signedAt ? iso(r.signedAt) : null,
        addenda: addendaView(addenda),
      }
    : null;

const noteView = (r, addenda, implants) =>
  r
    ? {
        id: r.id,
        version: r.version,
        procedure: r.procedureServiceId ? { serviceId: r.procedureServiceId, code: r.procedureCode, name: r.procedureName } : null,
        procedureText: r.procedureText ?? null,
        side: r.side ?? null,
        findings: r.findings ?? null,
        steps: r.steps ?? null,
        specimens: r.specimens ?? null,
        estimatedBloodLossMl: r.estimatedBloodLossMl ?? null,
        complications: r.complications ?? null,
        postOpInstructions: r.postOpInstructions ?? null,
        implants: implants ?? [],
        status: r.status,
        savedBy: person(r.savedByStaffId, r.savedByName),
        savedAt: iso(r.savedAt),
        signedBy: r.signedAt ? person(r.signedByStaffId, r.signedByName) : null,
        signedAt: r.signedAt ? iso(r.signedAt) : null,
        addenda: addendaView(addenda),
      }
    : null;

const timesOf = (c) => Object.fromEntries(CASE_TIME_FIELDS.map((f) => [f, instantOf(c[f])]));

function checklistView(phases) {
  const done = new Map((phases ?? []).map((p) => [p.phase, p]));
  const completed = CHECKLIST_PHASES.filter((p) => done.has(p));
  return {
    completed,
    next: nextChecklistPhase(completed),
    phases: CHECKLIST_PHASES.map((phase) => {
      const p = done.get(phase);
      const answers = new Map((p?.items ?? []).map((i) => [i.code, i]));
      return {
        phase,
        completedBy: p ? person(p.staffId, p.staffName) : null,
        completedAt: p ? iso(p.completedAt) : null,
        items: CHECKLIST_ITEMS.filter((i) => i.phase === phase).map((i) => ({ code: i.code, text: i.text, answer: answers.get(i.code)?.answer ?? null, reason: answers.get(i.code)?.reason ?? null })),
      };
    }),
  };
}

/** The Case of the contract header for each case row (repo CASE_COLUMNS), in the order given. `me` is otCaller(...). */
export async function caseViews(db, rows, { me, now, items = NO_ITEMS }) {
  if (rows.length === 0) return [];
  const caseIds = rows.map((r) => r.id);
  const bookingRows = await Promise.all(rows.map((r) => bookingRow(db, r.bookingId)));
  const [bookings, phases, anaes, notes, extra] = await Promise.all([
    bookingViews(db, bookingRows, { caller: me, now }),
    repo.phasesOfCases(db, caseIds),
    repo.anaesthesiaOfCases(db, caseIds),
    repo.notesOfCases(db, caseIds),
    items.forCases(db, caseIds),
  ]);
  const [anaesAddenda, noteAddenda] = await Promise.all([
    repo.anaesthesiaAddenda(db, [...anaes.values()].map((a) => a.id)),
    repo.noteAddenda(db, [...notes.values()].map((n) => n.id)),
  ]);
  return rows.map((c, i) => {
    const b = bookingRows[i];
    const checklist = checklistView(phases.get(c.id));
    const a = anaes.get(c.id) ?? null;
    const n = notes.get(c.id) ?? null;
    const x = extra.get(c.id) ?? { items: [], implants: [] };
    const times = timesOf(c);
    const inProgress = c.status === "IN_PROGRESS";
    const runs = mayRunCase(me, b);
    const anaesWriter = mayRecordPac(me) || (maySurgeonOf(me, b) && (a === null || a.anaesthesiaType === "LOCAL"));
    return {
      id: c.id,
      bookingId: c.bookingId,
      version: c.version,
      status: c.status,
      statusText: CASE_STATUS_LABELS[c.status],
      booking: bookings[i],
      checkedInBy: person(c.checkedInByStaffId, c.checkedInByName),
      checkedInAt: iso(c.checkedInAt),
      times,
      outTo: c.outTo ?? null,
      outToText: c.outToText ?? null,
      checklist,
      anaesthesiaRecord: anaesthesiaView(a, anaesAddenda.get(a?.id)),
      operationNote: noteView(n, noteAddenda.get(n?.id), x.implants),
      items: x.items,
      closeMissing: closeMissing({ completedPhases: checklist.completed, operationNoteSigned: n?.status === "SIGNED", anaesthesiaSigned: a?.status === "SIGNED", times }),
      closedBy: c.closedAt ? person(c.closedByStaffId, c.closedByName) : null,
      closedAt: c.closedAt ? iso(c.closedAt) : null,
      youCan: {
        setTimes: inProgress && runs,
        completePhase: inProgress && (runs || maySurgeonOf(me, b) || mayRecordPac(me)) ? checklist.next : null,
        recordAnaesthesia: anaesWriter && (inProgress || a?.status === "SIGNED"),
        writeNote: mayNoteFor(me, b) && (inProgress || n?.status === "SIGNED"),
        recordItems: inProgress && runs,
        close: inProgress && runs,
      },
    };
  });
}

/**
 * The chart tab's cases (a hook of ot-booking's chartOt): Map booking id -> ChartCase { id, status, inOtAt, outOtAt, operationNoteSigned,
 * operationNote (when signed), implants }.
 */
export function chartCasesOf(items = NO_ITEMS) {
  return async (tx, bookingIds) => {
    const cases = await repo.casesOfBookings(tx, bookingIds);
    const ids = [...cases.values()].map((c) => c.id);
    const [notes, extra] = await Promise.all([repo.notesOfCases(tx, ids), items.forCases(tx, ids)]);
    const addenda = await repo.noteAddenda(tx, [...notes.values()].filter((n) => n.status === "SIGNED").map((n) => n.id));
    const out = new Map();
    for (const [bookingId, c] of cases) {
      const n = notes.get(c.id) ?? null;
      const implants = extra.get(c.id)?.implants ?? [];
      out.set(bookingId, {
        id: c.id,
        status: c.status,
        inOtAt: instantOf(c.inOtAt),
        outOtAt: instantOf(c.outOtAt),
        operationNoteSigned: n?.status === "SIGNED",
        operationNote: n?.status === "SIGNED" ? noteView(n, addenda.get(n.id), implants) : null,
        implants,
      });
    }
    return out;
  };
}

// ---- Access
/** The case the caller may read (its booking is visible to them), or a 404. */
export async function readableCase(db, me, id, { recordsRead = false } = {}) {
  const c = await repo.caseRow(db, id);
  if (!c) throw problems.notFound();
  const b = await bookingRow(db, c.bookingId);
  if (!b || !(bookingVisible(me, b) || (recordsRead && recordsMayRead(me, b)))) throw problems.notFound();
  return { c, b };
}

/** The case locked FOR UPDATE for a write by `who` ("run": the OT nurse of the unit; "phase": nurse, surgeon's department or anaesthetist; "anaesthesia"; "note"). */
export async function lockedFor(tx, me, id, who, { type = null } = {}) {
  const { b } = await readableCase(tx, me, id);
  const allowed = {
    run: mayRunCase(me, b),
    phase: mayRunCase(me, b) || maySurgeonOf(me, b) || mayRecordPac(me),
    anaesthesia: mayRecordPac(me) || (maySurgeonOf(me, b) && type === "LOCAL"),
    note: mayNoteFor(me, b),
    addendumAnaesthesia: mayRecordPac(me) || maySurgeonOf(me, b),
  }[who];
  if (!allowed) throw problems.notFound();
  const c = await repo.lockCase(tx, id);
  if (!c) throw problems.notFound();
  return { c, b };
}

export async function respond(tx, me, id, now, items, extra = {}) {
  const c = await repo.caseRow(tx, id);
  return { ...extra, case: (await caseViews(tx, [c], { me, now, items }))[0] };
}

// ---- Reads
/** GET /cases/:id: { case }, with an ACCESS row (ot_case). */
export async function getCase({ prisma, ctx, caller, id, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    const me = await otCaller(tx, caller);
    await readableCase(tx, me, id, { recordsRead: true });
    await recordAccess(tx, "ot_case", id);
    return respond(tx, me, id, now, items);
  });
}

/** GET /day?date=: the OT nurse's list: { date, asOf, rows: [DayRow] } for the theatres of her units (every unit for a hospital-wide grant). */
export async function getDay({ prisma, caller, query, now }) {
  const scope = scopeOf(caller, OT.CASE);
  if (!scope) throw problems.forbidden();
  const unitIds = scope.all ? null : [...scope.units];
  const { from, to } = scheduleDayBounds(query.date);
  const rows = unitIds !== null && unitIds.length === 0 ? [] : (await repo.dayRows(prisma, { from, to, unitIds })).slice(0, DAY_LISTED);
  const cases = await repo.casesOfBookings(prisma, rows.map((r) => r.id));
  const phases = await repo.phasesOfCases(prisma, [...cases.values()].map((c) => c.id));
  const today = hospitalDate(now);
  return {
    date: query.date,
    asOf: iso(now),
    rows: rows.map((r) => {
      const c = cases.get(r.id) ?? null;
      const completed = c ? CHECKLIST_PHASES.filter((p) => (phases.get(c.id) ?? []).some((x) => x.phase === p)) : [];
      return {
        bookingId: r.id,
        caseId: c?.id ?? null,
        status: r.status,
        statusText: BOOKING_STATUS_LABELS[r.status],
        startAt: iso(r.startAt),
        endAt: iso(r.endAt),
        theatre: { id: r.theatreId, code: r.theatreCode, name: r.theatreName },
        patient: patientLine(r, today),
        ipNo: r.ipNo,
        wardName: r.wardName ?? null,
        procedureText: r.procedureText,
        side: r.side,
        surgeon: person(r.surgeonId, r.surgeonName),
        anaesthetist: r.anaesthetistId ? person(r.anaesthetistId, r.anaesthetistName) : null,
        checkInOpensAt: checkInOpensAt(iso(r.startAt)),
        canCheckIn: r.status === "CONFIRMED" && checkInOpen(iso(r.startAt), now),
        checklist: c ? { completed, next: nextChecklistPhase(completed) } : null,
      };
    }),
  };
}

// ---- Check in
/** POST /bookings/:id/check-in (IK): { replayed, status, case }. The wristband is matched to the booking's patient; never overridable. */
export async function checkIn({ prisma, ctx, idem, caller, id, body, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const me = await otCaller(tx, caller);
      const row = await bookingRow(tx, id);
      if (!row || !bookingVisible(me, row) || !mayRunCase(me, row)) throw problems.notFound();
      const locked = await repo.lockBooking(tx, id);
      if (!locked) throw problems.notFound();
      if (locked.status === "BOOKED") throw new HttpProblem(409, PROBLEM.BOOKING_NOT_CONFIRMED, "The booking is not confirmed: it needs a pre-anaesthetic check that says fit, and the procedure consent");
      if (locked.status !== "CONFIRMED") throw stateChanged(locked.status);
      const admission = await repo.admissionStatusOf(tx, row.admissionId);
      if (admission !== "IN_WARD") throw new HttpProblem(409, PROBLEM.ADMISSION_NOT_IN_WARD, "The patient is not in the ward: the operation cannot start", { status: admission });
      if (!checkInOpen(iso(row.startAt), now)) {
        throw new HttpProblem(409, PROBLEM.CHECKIN_TOO_EARLY, "Check-in opens 2 hours before the start", { opensAt: checkInOpensAt(iso(row.startAt)) });
      }
      if (body.wristbandCode !== row.uhid) throw wrongPatient();
      const caseId = await repo.insertCase(tx, { bookingId: id, patientId: row.patientId });
      await repo.startBooking(tx, { id, version: locked.version });
      return { status: 201, resourceId: caseId };
    });
    const me = await otCaller(tx, caller);
    if (out.replayed) await recordAccess(tx, "ot_case", out.resourceId);
    return { replayed: out.replayed, status: out.status, ...(await respond(tx, me, out.resourceId, now, items)) };
  });
}

// ---- Times
const timeProblem = (field, code, message) => ({ field, code, message });
const TIME_WORDS = { in_future: "A time cannot be in the future", too_old: "Times are entered within 2 hours of when they happened", in_order: "This time is before an earlier time of the operation" };

/** PUT /cases/:id/times: { case }. */
export async function setTimes({ prisma, ctx, caller, id, body, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const me = await otCaller(tx, caller);
    const { c } = await lockedFor(tx, me, id, "run");
    if (c.status !== "IN_PROGRESS") throw notInProgress();
    requireVersion(c, body.version);
    const given = {};
    const errors = [];
    for (const f of CASE_TIME_FIELDS) {
      if (body[f] === undefined) continue;
      const at = new Date(body[f]).toISOString();
      if (at === instantOf(c[f])) continue; // unchanged: not rewritten, not checked again
      const code = caseTimeEntryProblem(at, now);
      if (code) errors.push(timeProblem(f, code, TIME_WORDS[code]));
      given[f] = at;
    }
    const merged = { ...timesOf(c), ...given };
    for (const p of caseTimeOrderProblems(merged)) {
      if (given[p.field] !== undefined || given[p.after] !== undefined) errors.push(timeProblem(given[p.field] !== undefined ? p.field : p.after, "in_order", TIME_WORDS.in_order));
    }
    if (errors.length > 0) throw problems.validation(errors);
    const phases = (await repo.phasesOfCases(tx, [id])).get(id) ?? [];
    const completed = phases.map((p) => p.phase);
    for (const f of Object.keys(given)) {
      const gate = caseTimeGate(f, completed);
      if (gate) throw new HttpProblem(409, PROBLEM.CHECKLIST_PHASE_OUT_OF_ORDER, `The ${gate === "TIME_OUT" ? "time-out" : "sign-out"} is completed first`, { phase: gate });
    }
    const early = caseTimeBeforePhase(given, phases.map((p) => ({ phase: p.phase, completedAt: instantOf(p.completedAt) })));
    if (early.length > 0) {
      throw problems.validation(early.map((e) => timeProblem(e.field, "in_order", e.phase === "TIME_OUT" ? "The incision is not before the time-out was completed" : "Leaving the theatre is not before the sign-out was completed")));
    }
    const outTo = body.outTo !== undefined ? body.outTo : (c.outTo ?? null);
    const outToText = body.outTo !== undefined ? (body.outTo === "OTHER" ? (body.outToText ?? null) : null) : (c.outToText ?? null);
    await repo.updateTimes(tx, { id, version: c.version, times: { inOtAt: null, anaesthesiaStartAt: null, incisionAt: null, closureAt: null, anaesthesiaEndAt: null, outOtAt: null, ...given }, outTo, outToText });
    return respond(tx, me, id, now, items);
  });
}

// ---- Checklist
/** POST /cases/:id/checklist: { case }. One phase, once, in order. */
export async function completePhase({ prisma, ctx, caller, id, body, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const me = await otCaller(tx, caller);
    const { c } = await lockedFor(tx, me, id, "phase");
    if (c.status !== "IN_PROGRESS") throw notInProgress();
    const completed = ((await repo.phasesOfCases(tx, [id])).get(id) ?? []).map((p) => p.phase);
    const order = checklistOrderProblem(completed, body.phase);
    if (order === "already_completed") throw new HttpProblem(409, PROBLEM.CHECKLIST_PHASE_DONE, "This phase is completed already and cannot change", { phase: body.phase });
    if (order === "out_of_order") {
      throw new HttpProblem(409, PROBLEM.CHECKLIST_PHASE_OUT_OF_ORDER, "The phases are completed in order: sign-in, time-out, sign-out", { phase: body.phase, next: nextChecklistPhase(completed) });
    }
    await repo.insertPhase(tx, { caseId: id, phase: body.phase, items: body.items });
    return respond(tx, me, id, now, items);
  });
}

// ---- Anaesthesia record
/** PUT /cases/:id/anaesthesia-record: { case }. A draft; version 0 for the first save. */
export async function saveAnaesthesia({ prisma, ctx, caller, id, body, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const me = await otCaller(tx, caller);
    const { c } = await lockedFor(tx, me, id, "anaesthesia", { type: body.anaesthesiaType });
    const existing = await repo.lockAnaesthesia(tx, id);
    if (existing?.status === "SIGNED") throw signed();
    if (c.status !== "IN_PROGRESS") throw notInProgress();
    if (existing) {
      if (existing.version !== body.version) throw stale();
      if (existing.anaesthesiaType !== "LOCAL" && !mayRecordPac(me)) throw problems.notFound();
      await repo.updateAnaesthesia(tx, { id: existing.id, version: existing.version, b: body });
    } else {
      if (body.version !== 0) throw stale();
      await repo.insertAnaesthesia(tx, id, body);
    }
    return respond(tx, me, id, now, items);
  });
}

/** POST /cases/:id/anaesthesia-record/sign: { case }. Freezes the record. */
export async function signAnaesthesia({ prisma, ctx, caller, id, body, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const me = await otCaller(tx, caller);
    const { b } = await readableCase(tx, me, id);
    if (!mayRecordPac(me) && !maySurgeonOf(me, b)) throw problems.notFound();
    const c = await repo.lockCase(tx, id);
    const existing = await repo.lockAnaesthesia(tx, id);
    if (!existing) throw problems.notFound();
    if (!mayRecordPac(me) && existing.anaesthesiaType !== "LOCAL") throw problems.notFound();
    if (existing.status === "SIGNED") throw signed();
    if (c.status !== "IN_PROGRESS") throw notInProgress();
    if (existing.version !== body.version) throw stale();
    const missing = anaesthesiaSignMissing(existing);
    if (missing.length > 0) throw problems.validation(missing.map((field) => ({ field, message: "Fill this in before signing" })));
    await repo.signAnaesthesia(tx, { id: existing.id, version: existing.version });
    return respond(tx, me, id, now, items);
  });
}

/** POST /cases/:id/anaesthesia-record/addenda (IK): { replayed, status, case }. After signing only. */
export async function addAnaesthesiaAddendum({ prisma, ctx, idem, caller, id, body, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const me = await otCaller(tx, caller);
      const { b } = await readableCase(tx, me, id);
      if (!mayRecordPac(me) && !maySurgeonOf(me, b)) throw problems.notFound();
      const existing = await repo.lockAnaesthesia(tx, id);
      if (!existing) throw problems.notFound();
      if (!mayRecordPac(me) && existing.anaesthesiaType !== "LOCAL") throw problems.notFound();
      if (existing.status !== "SIGNED") throw notSignedYet();
      await repo.insertAnaesthesiaAddendum(tx, { recordId: existing.id, text: body.text });
      return { status: 201, resourceId: id };
    });
    const me = await otCaller(tx, caller);
    return { replayed: out.replayed, status: out.status, ...(await respond(tx, me, id, now, items)) };
  });
}

// ---- Operation note
/** PUT /cases/:id/operation-note: { case }. A draft; version 0 for the first save. */
export async function saveNote({ prisma, ctx, caller, id, body, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const me = await otCaller(tx, caller);
    const { c } = await lockedFor(tx, me, id, "note");
    const existing = await repo.lockNote(tx, id);
    if (existing?.status === "SIGNED") throw signed();
    if (c.status !== "IN_PROGRESS") throw notInProgress();
    if (body.procedureServiceId !== null && !(await repo.procedureServiceOk(tx, body.procedureServiceId))) {
      throw problems.validation([{ field: "procedureServiceId", message: "Choose the procedure from the list" }]);
    }
    if (existing) {
      if (existing.version !== body.version) throw stale();
      await repo.updateNote(tx, { id: existing.id, version: existing.version, b: body });
    } else {
      if (body.version !== 0) throw stale();
      await repo.insertNote(tx, id, body);
    }
    return respond(tx, me, id, now, items);
  });
}

/** POST /cases/:id/operation-note/sign: { case }. Freezes the note. */
export async function signNote({ prisma, ctx, caller, id, body, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const me = await otCaller(tx, caller);
    const { c } = await lockedFor(tx, me, id, "note");
    const existing = await repo.lockNote(tx, id);
    if (!existing) throw problems.notFound();
    if (existing.status === "SIGNED") throw signed();
    if (c.status !== "IN_PROGRESS") throw notInProgress();
    if (existing.version !== body.version) throw stale();
    const missing = operationNoteSignMissing(existing);
    if (missing.length > 0) throw problems.validation(missing.map((field) => ({ field, message: "Fill this in before signing" })));
    await repo.signNote(tx, { id: existing.id, version: existing.version });
    return respond(tx, me, id, now, items);
  });
}

/** POST /cases/:id/operation-note/addenda (IK): { replayed, status, case }. After signing only (also after the case closed). */
export async function addNoteAddendum({ prisma, ctx, idem, caller, id, body, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const me = await otCaller(tx, caller);
      await lockedFor(tx, me, id, "note");
      const existing = await repo.lockNote(tx, id);
      if (!existing) throw problems.notFound();
      if (existing.status !== "SIGNED") throw notSignedYet();
      await repo.insertNoteAddendum(tx, { noteId: existing.id, text: body.text });
      return { status: 201, resourceId: id };
    });
    const me = await otCaller(tx, caller);
    return { replayed: out.replayed, status: out.status, ...(await respond(tx, me, id, now, items)) };
  });
}

// ---- Close
const serviceMissing = (code) => ({ code: "SERVICE_MISSING", text: `The catalogue has no active service ${code}: ask the billing head to add it` });

/**
 * POST /cases/:id/close (IK): { replayed, status, case }. Refused (409 case_cannot_close { missing }) unless O8's conditions hold; then, in this
 * transaction, the procedure, the anaesthesia and the OT time charges (one each, from resolvePrices; a missing tariff is a charge exception).
 * Two closes racing: the second finds the case closed (409 case_not_in_progress) and posts nothing.
 */
export async function closeCase({ prisma, ctx, idem, caller, id, body, now, items }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const me = await otCaller(tx, caller);
      const { b } = await readableCase(tx, me, id);
      if (!mayRunCase(me, b)) throw problems.notFound();
      const booking = await repo.lockBookingOfCase(tx, id);
      const c = await repo.lockCase(tx, id);
      if (!booking || !c) throw problems.notFound();
      if (c.status !== "IN_PROGRESS") throw notInProgress();
      requireVersion(c, body.version);
      const phases = ((await repo.phasesOfCases(tx, [id])).get(id) ?? []).map((p) => p.phase);
      const [a, n] = [(await repo.anaesthesiaOfCases(tx, [id])).get(id), (await repo.notesOfCases(tx, [id])).get(id)];
      const missing = closeMissing({ completedPhases: phases, operationNoteSigned: n?.status === "SIGNED", anaesthesiaSigned: a?.status === "SIGNED", times: timesOf(c) });
      const ctxRow = await repo.chargeContext(tx, id);
      const anaesCode = a ? ANAESTHESIA_SERVICE_CODES[a.anaesthesiaType] : null;
      const services = await repo.servicesByCode(tx, [OT_TIME_SERVICE_CODE, ...(anaesCode ? [anaesCode] : [])]);
      if (a && !services.has(anaesCode)) missing.push(serviceMissing(anaesCode));
      if (!services.has(OT_TIME_SERVICE_CODE)) missing.push(serviceMissing(OT_TIME_SERVICE_CODE));
      if (missing.length > 0) throw new HttpProblem(409, PROBLEM.CASE_CANNOT_CLOSE, "The case cannot be closed yet", { missing });
      await repo.closeCase(tx, { id, version: c.version });
      await repo.closeBooking(tx, { id: booking.id, version: booking.version });
      const post = async (sourceType, serviceId, doctorStaffId, quantity = null) => {
        const fee = await priceFee(tx, { priceListId: ctxRow.priceListId, on: ctxRow.today, serviceId, doctorStaffId });
        await postFee(tx, { fee, encounterId: ctxRow.encounterId, patientId: ctxRow.patientId, sourceType, sourceId: id, quantity });
      };
      await post("OT_PROCEDURE", ctxRow.procedureServiceId, ctxRow.surgeonStaffId);
      await post("OT_ANAESTHESIA", services.get(anaesCode), ctxRow.anaesthetistStaffId);
      await post("OT_TIME", services.get(OT_TIME_SERVICE_CODE), ctxRow.surgeonStaffId, otBlocks(instantOf(c.inOtAt), instantOf(c.outOtAt)));
      return { status: 200, resourceId: id };
    });
    const me = await otCaller(tx, caller);
    return { replayed: out.replayed, status: out.status, ...(await respond(tx, me, id, now, items)) };
  });
}
