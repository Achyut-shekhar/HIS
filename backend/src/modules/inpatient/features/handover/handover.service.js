// Nursing handover (slice 21, Inpatient care 6): one handover per ward or ICU unit and shift, written by the outgoing shift (a note per patient
// in a bed), handed over, accepted by a nurse of the next shift, or closed by the nursing superintendent. Every rule of H3 is checked here with
// the shared pure rules (shared/handover-rules.js); the database repeats the ones that matter (HIS29). Handover flags are computed on read.
//
// Scope: inpatient.handover.write is per ward or ICU unit (a nurse of another unit, or a guessed id, gets 404); inpatient.handover.oversee is
// hospital-wide. Reading patients' notes writes ACCESS events (one per patient shown, per session and 15 minutes).
// Lock order: Idempotency-Key, the handover row, then the admissions (ascending id).
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import {
  ADDENDUM_WINDOW_HOURS,
  HANDOVER_NOT_STARTED_TEXT,
  HANDOVER_STATUS_LABELS,
  acceptOpensAt,
  acceptRefusal,
  addendumClosesAt,
  canAcceptAt,
  canAddendumAt,
  canSubmitAt,
  canWriteShift,
  flagFromAt,
  flagShifts,
  handoverFlag,
  lookbackFromDate,
  missingNotes,
  submitOpensAt,
} from "@his/shared/handover-rules";
import { previousShift, shiftBounds, shiftKeyOf } from "@his/shared/shifts";
import { recordAccess } from "#platform/audit/access-log.js";
import { inScope } from "#platform/authz/permissions.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { getHandoverFirstDate } from "#platform/settings/index.js";
import { iso, lockTimeout, patientView, person, scopeOf } from "../../internal/common.js";
import { dietSummaries } from "../../internal/diet-summary.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM } from "../../internal/views.js";
import { notInWard } from "../../internal/ward-care.js";
import { slotFacts } from "../medication/medication-lists.service.js";
import { scoreSummaries } from "../nursing/flags.js";
import * as repo from "./handover.repo.js";

export const WRITE = "inpatient.handover.write";
export const OVERSEE = "inpatient.handover.oversee";
export const SUBMIT_SCOPE = "inpatient.handover_submit";
export const ADDENDUM_SCOPE = "inpatient.handover_addendum";
export const CLOSE_SCOPE = "inpatient.handover_close";

const conflict = (code, title, extra) => new HttpProblem(409, code, title, extra);
const requireStaff = (caller) => {
  if (!caller.staffId) throw problems.forbidden();
};
const keyOf = (b) => ({ date: b.shiftDate ?? b.date, shift: b.shift });

// ---- What the caller may do in a unit
/** { write, oversee } for the unit, or 404 when the caller has neither for it. */
function unitAccess(caller, unitId) {
  const w = scopeOf(caller, WRITE);
  const o = scopeOf(caller, OVERSEE);
  const access = { write: !!w && inScope(w, unitId), oversee: !!o && inScope(o, unitId) };
  if (!access.write && !access.oversee) throw problems.notFound();
  return access;
}
async function readableUnit(db, caller, unitId) {
  const access = unitAccess(caller, unitId);
  const unit = await repo.wardUnit(db, unitId);
  if (!unit) throw problems.notFound();
  return { unit, ...access };
}

// ---- Views
const pl = (r, today) => (({ id, uhid, fullName, sex, ageText }) => ({ id, uhid, fullName, sex, ageText }))(patientView(r, today));
const shiftView = (key) => shiftBounds(key);
const FACT_KEYS = ["ewsScore", "ewsBand", "missedDoses", "dietSummary", "inWardAtSubmit"];

function toAddendum(r) {
  return { id: r.id, noteId: r.noteId, text: r.text, writtenBy: person(r.writtenById, r.writtenByName), writtenAt: iso(r.writtenAt) };
}

function toNote(r, addenda, today) {
  const frozen = r.inWardAtSubmit !== null && r.inWardAtSubmit !== undefined;
  return {
    id: r.id,
    handoverId: r.handoverId,
    admissionId: r.admissionId,
    version: r.version + 1, // the API version of a saved note is 1 or more: 0 only means "no note yet"
    bed: r.bedId ? { id: r.bedId, code: r.bedCode } : null,
    patient: pl(r, today),
    situation: r.situation,
    background: r.background ?? null,
    assessment: r.assessment ?? null,
    recommendation: r.recommendation ?? null,
    writtenBy: person(r.writtenById, r.writtenByName),
    writtenAt: iso(r.writtenAt),
    facts: frozen ? Object.fromEntries(FACT_KEYS.map((k) => [k, r[k] ?? null])) : null,
    addenda: addenda.filter((d) => d.noteId === r.id).map(toAddendum),
  };
}

/** The flags of units' shifts (the last 3 days): [{ unitId, unitName, date, shift, start, end, flag, flaggedFrom, handoverId, status }], newest first. */
async function flagsOf(db, units, now, { handovers = null, firstDate = undefined } = {}) {
  const shifts = flagShifts(now);
  if (units.length === 0 || shifts.length === 0) return { flags: [], rows: new Map(), had: new Set(), shifts };
  const unitIds = units.map((u) => u.id);
  const handoverFirstDate = firstDate === undefined ? await getHandoverFirstDate(db) : firstDate;
  const rows = handovers ?? (await repo.handoversSince(db, unitIds, shifts.map((b) => b.date).reduce((a, d) => (d < a ? d : a), lookbackFromDate(now))));
  const byKey = new Map(rows.map((h) => [`${h.unitId}|${h.shiftDate}|${h.shift}`, h]));
  const had = await repo.hadPatients(db, unitIds, shifts);
  const flags = [];
  shifts.forEach((b, i) => {
    for (const u of units) {
      const h = byKey.get(`${u.id}|${b.date}|${b.shift}`) ?? null;
      const flag = handoverFlag({ key: b, status: h?.status ?? null, hadPatients: had.has(`${i}|${u.id}`), now, handoverFirstDate });
      if (flag) flags.push({ unitId: u.id, unitName: u.name, date: b.date, shift: b.shift, start: b.start, end: b.end, flag, flaggedFrom: flagFromAt(b), handoverId: h?.id ?? null, status: h?.status ?? null });
    }
  });
  flags.sort((a, b) => Date.parse(b.end) - Date.parse(a.end) || a.unitName.localeCompare(b.unitName));
  return { flags, rows: byKey, had, shifts, handoverFirstDate };
}

/** One handover as the screens read it; `notes` are the note rows (with their addenda) to show, or null for none. */
async function toHandover(db, h, { now, today, notes = [], addenda = [], patientsInBeds = null, flags = null, handoverFirstDate }) {
  const key = keyOf(h);
  const bounds = shiftBounds(key);
  let flag;
  if (flags) flag = flags.find((f) => f.handoverId === h.id)?.flag ?? null;
  else {
    const had = h.status === "DRAFT" ? await repo.hadPatients(db, [h.unitId], [bounds]) : new Set();
    flag = handoverFlag({ key, status: h.status, hadPatients: had.has(`0|${h.unitId}`), now, handoverFirstDate: handoverFirstDate ?? (await getHandoverFirstDate(db)) });
  }
  return {
    id: h.id,
    unitId: h.unitId,
    unitName: h.unitName,
    date: h.shiftDate,
    shift: h.shift,
    start: bounds.start,
    end: bounds.end,
    status: h.status,
    version: h.version,
    submittedAt: iso(h.submittedAt),
    submittedBy: person(h.submittedById, h.submittedByName),
    acceptedAt: iso(h.acceptedAt),
    acceptedBy: person(h.acceptedById, h.acceptedByName),
    acceptComment: h.acceptComment ?? null,
    closedAt: iso(h.closedAt),
    closedBy: person(h.closedById, h.closedByName),
    closeReason: h.closeReason ?? null,
    flag,
    notes: notes.map((n) => toNote(n, addenda, today)),
    counts: { written: notes.length, patientsInBeds },
    addendaOpenUntil: addendumClosesAt(key),
  };
}

/** A handover by its row, with its notes and addenda. */
async function handoverView(db, h, { now, today, patientsInBeds = null, flags = null }) {
  const notes = await repo.notesOfHandovers(db, [h.id]);
  const addenda = await repo.addendaOf(db, notes.map((n) => n.id));
  return toHandover(db, h, { now, today, notes, addenda, patientsInBeds, flags });
}

// ---- Facts at the moment of handing over
/** The early-warning facts, missed doses in the shift, and the diet words for these admissions, as of `now`. Map admission id -> facts without inWardAtSubmit. */
async function factsOf(db, admissionIds, bounds, now) {
  const out = new Map(admissionIds.map((id) => [id, { ewsScore: null, ewsBand: null, missedDoses: 0, dietSummary: null }]));
  if (admissionIds.length === 0) return out;
  const scores = await scoreSummaries(db, admissionIds);
  const diets = await dietSummaries(db, admissionIds, now);
  for (const id of admissionIds) {
    const s = scores.get(id);
    Object.assign(out.get(id), { ewsScore: s.total, ewsBand: s.band, dietSummary: diets.get(id)?.words ?? null });
  }
  for (const f of await slotFacts(db, admissionIds, now)) out.get(f.admissionId).missedDoses += countsAsMissed(f, bounds) ? 1 : 0;
  return out;
}

/**
 * A dose of the shift not given: MISSED or MISSED_CLOSED, and OVERDUE (a dose still waiting while the outgoing shift hands over would be missed
 * when the shift ends: the incoming shift must know). Counted from the shift's start up to its end (end exclusive).
 */
export function countsAsMissed(f, bounds) {
  const t = Date.parse(f.scheduledFor);
  return t >= Date.parse(bounds.start) && t < Date.parse(bounds.end) && (f.state === "MISSED" || f.state === "MISSED_CLOSED" || f.state === "OVERDUE");
}

// ---- The unit page
/** GET /wards/:unitId/handover */
export async function unitPage({ prisma, ctx, caller, unitId, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const { unit, write, oversee } = await readableUnit(tx, caller, unitId);
    const today = hospitalDate(now);
    const currentKey = shiftKeyOf(now);
    const current = shiftBounds(currentKey);
    const previous = previousShift(current);
    const [curRow, prevRow] = await Promise.all([repo.handoverOf(tx, unitId, current), repo.handoverOf(tx, unitId, previous)]);
    const firstDate = await getHandoverFirstDate(tx);
    const { flags } = await flagsOf(tx, [unit], now, { firstDate });
    const patientRows = await tx.$queryRaw`SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.status = 'IN_WARD' AND sb.unit_id = ${unitId}::uuid ORDER BY sb.code, a.id`;
    const ids = patientRows.map((r) => r.id);
    const facts = await factsOf(tx, ids, current, now);
    const diets = await dietSummaries(tx, ids, now);
    const newOrders = await repo.newOrderCounts(tx, ids, current.start);
    const scores = await scoreSummaries(tx, ids);
    const curNotes = curRow ? await repo.notesOfHandovers(tx, [curRow.id]) : [];
    const prevNotes = prevRow ? await repo.notesOfHandovers(tx, [prevRow.id]) : [];
    const addenda = await repo.addendaOf(tx, [...curNotes, ...prevNotes].map((n) => n.id));
    const noteOf = (rows, admissionId) => rows.find((n) => n.admissionId === admissionId) ?? null;
    const view = (n) => (n ? toNote(n, addenda, today) : null);
    // Every patient shown, and every patient of a note shown, is an access to that patient's record.
    for (const id of new Set([...ids, ...curNotes.map((n) => n.admissionId), ...prevNotes.map((n) => n.admissionId)])) await recordAccess(tx, "admission", id);

    const patients = patientRows.map((r) => {
      const s = scores.get(r.id);
      return {
        admissionId: r.id,
        bed: { id: r.bedId, code: r.bedCode },
        patient: pl(r, today),
        ipNo: r.admissionNo,
        ews: { score: s.total, band: s.band, scoredAt: iso(s.scoredAt) },
        missedDoses: facts.get(r.id).missedDoses,
        diet: diets.get(r.id),
        newOrders: newOrders.get(r.id) ?? 0,
        note: view(noteOf(curNotes, r.id)),
        previousNote: view(noteOf(prevNotes, r.id)), // the previous shift's note while it is still a draft or missing (late writing)
      };
    });
    const count = patients.length;
    const curView = curRow ? await toHandover(tx, curRow, { now, today, notes: curNotes, addenda, patientsInBeds: count, flags, handoverFirstDate: firstDate }) : null;
    const prevView = prevRow ? await toHandover(tx, prevRow, { now, today, notes: prevNotes, addenda, patientsInBeds: prevRow.status === "DRAFT" ? count : null, flags, handoverFirstDate: firstDate }) : null;
    const curOpen = !curRow || curRow.status === "DRAFT";
    const prevOpen = !prevRow || prevRow.status === "DRAFT";
    const waiting = [prevRow, curRow].find((h) => h?.status === "SUBMITTED") ?? null;
    const refusal = waiting ? acceptRefusal({ staffId: caller.staffId, submittedBy: waiting.submittedById, noteAuthorIds: await authorsOf(tx, waiting.id) }) : null;
    return {
      unitId,
      unitName: unit.name,
      asOf: iso(now),
      handoverFirstDate: firstDate,
      current: curView,
      currentShift: shiftView(currentKey),
      previous: prevView,
      previousShift: previous,
      waiting: waiting ? { handoverId: waiting.id, date: waiting.shiftDate, shift: waiting.shift } : null,
      flags,
      patients,
      youCan: {
        write: write && curOpen,
        submit: write && curOpen && canSubmitAt(currentKey, now),
        submitOpensAt: submitOpensAt(currentKey),
        accept: write && !!waiting && refusal === null && canAcceptAt(keyOf(waiting), now),
        acceptRefusal: write && waiting ? refusal : null,
        addendum: write || oversee,
        close: oversee,
        writePrevious: write && prevOpen,
      },
    };
  });
}

async function authorsOf(db, handoverId) {
  return [...new Set((await repo.noteIdsAndAuthors(db, handoverId)).flatMap((n) => n.authorIds))];
}

// ---- Save a note
/** PUT /wards/:unitId/handover/notes/:admissionId -> { handover, note } */
export async function saveNote({ prisma, ctx, caller, unitId, admissionId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const { write } = unitAccess(caller, unitId);
    if (!write) throw problems.notFound(); // the superintendent oversees; the nurses of the unit write
    if (!(await repo.wardUnit(tx, unitId))) throw problems.notFound();
    const key = keyOf(body);
    if (!canWriteShift(key, now)) throw conflict(PROBLEM.HANDOVER_NOT_EDITABLE, "A handover is written for the shift in progress or the one before it");
    const h = await repo.ensureDraft(tx, unitId, key);
    if (h.status !== "DRAFT") throw conflict(PROBLEM.HANDOVER_NOT_EDITABLE, "This handover was handed over: its notes cannot change. Add an addendum instead");
    const admission = await inBedOf(tx, admissionId, unitId);
    const existing = await repo.lockedNote(tx, h.id, admissionId);
    let noteId;
    if (existing) {
      if (existing.version + 1 !== body.version) throw conflict(PROBLEM.NOTE_VERSION_STALE, "Another nurse saved this note since you opened it: reload");
      if (!(await repo.updateNote(tx, { id: existing.id, version: existing.version, staffId: caller.staffId, body }))) throw conflict(PROBLEM.NOTE_VERSION_STALE, "Another nurse saved this note since you opened it: reload");
      noteId = existing.id;
    } else {
      if (body.version !== 0) throw conflict(PROBLEM.NOTE_VERSION_STALE, "This note does not exist yet: reload");
      noteId = await repo.insertNote(tx, { handoverId: h.id, admission, staffId: caller.staffId, body });
    }
    const today = hospitalDate(now);
    const fresh = await repo.handoverOf(tx, unitId, key);
    const view = await handoverView(tx, fresh, { now, today, patientsInBeds: (await repo.admissionIdsInBeds(tx, unitId)).length });
    for (const aid of new Set([admissionId, ...view.notes.map((n) => n.admissionId)])) await recordAccess(tx, "admission", aid);
    return { handover: view, note: view.notes.find((n) => n.id === noteId) };
  });
}

/** The admission when it is IN_WARD in a bed of `unitId` ({ id, patientId }): 404 for another unit's patient or none, 409 when not in the ward. */
async function inBedOf(tx, admissionId, unitId) {
  const [a] = await tx.$queryRaw`
    SELECT a.id::text AS id, a.patient_id::text AS "patientId", a.status::text AS status, sb.unit_id::text AS "unitId"
      FROM admission a LEFT JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL LEFT JOIN bed sb ON sb.id = st.bed_id
     WHERE a.id = ${admissionId}::uuid FOR UPDATE OF a`;
  if (!a) throw problems.notFound();
  if (a.status !== "IN_WARD") throw notInWard(a.status);
  if (a.unitId !== unitId) throw problems.notFound();
  return a;
}

// ---- Hand over
/** POST /wards/:unitId/handover/submit -> { handover } */
export async function submit({ prisma, ctx, idem, caller, unitId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { write } = unitAccess(caller, unitId);
      if (!write) throw problems.notFound();
      if (!(await repo.wardUnit(tx, unitId))) throw problems.notFound();
      const key = keyOf(body);
      if (!canWriteShift(key, now)) throw conflict(PROBLEM.HANDOVER_NOT_EDITABLE, "A handover is handed over for the shift in progress or the one before it");
      if (!canSubmitAt(key, now)) throw conflict(PROBLEM.HANDOVER_TOO_EARLY, "A handover is handed over from 60 minutes before the shift ends", { opensAt: submitOpensAt(key) });
      let h = await repo.handoverOf(tx, unitId, key, { lock: true });
      if (h) {
        if (h.status !== "DRAFT") throw conflict(PROBLEM.HANDOVER_ALREADY_CLOSED, "This handover was already handed over or closed");
        if (body.version !== h.version) throw problems.conflict();
      } else {
        if (body.version !== null) throw problems.conflict();
        h = await repo.ensureDraft(tx, unitId, key); // a unit with no patients hands over an empty handover; with patients it is refused below
      }
      // A late hand-over of the earlier shift needs notes only for stays that began before that shift ended.
      const isCurrent = key.date === shiftKeyOf(now).date && key.shift === shiftKeyOf(now).shift;
      const startedBefore = isCurrent ? null : shiftBounds(key).end;
      const beds = await repo.admissionIdsInBeds(tx, unitId, startedBefore);
      await repo.lockAdmissions(tx, beds.map((b) => b.id));
      const inBeds = await repo.admissionIdsInBeds(tx, unitId, startedBefore); // the beds after the locks: who is in them at this moment
      const notes = await repo.noteIdsAndAuthors(tx, h.id);
      const missing = missingNotes(inBeds.map((b) => b.id), notes.map((n) => n.admissionId));
      if (missing.length > 0) {
        const codeOf = new Map(inBeds.map((b) => [b.id, b.bedCode]));
        throw conflict(PROBLEM.HANDOVER_INCOMPLETE, "Every patient in a bed needs a note before the handover is handed over", { beds: missing.map((id) => ({ admissionId: id, bedCode: codeOf.get(id) })) });
      }
      // The frozen facts, while the handover is still a draft (the database freezes the notes the moment it is not).
      const bounds = shiftBounds(key);
      const there = new Set(inBeds.map((b) => b.id));
      const facts = await factsOf(tx, notes.map((n) => n.admissionId), bounds, now);
      for (const n of notes) await repo.freezeFacts(tx, n.id, { ...facts.get(n.admissionId), inWardAtSubmit: there.has(n.admissionId) });
      await repo.moveHandover(tx, h, { status: "SUBMITTED" });
      return { status: 200, resourceId: h.id };
    });
    const view = await handoverView(tx, await repo.handoverById(tx, out.resourceId), { now, today: hospitalDate(now) });
    for (const aid of new Set(view.notes.map((n) => n.admissionId))) await recordAccess(tx, "admission", aid);
    return { replayed: out.replayed, status: out.status, handover: view };
  });
}

// ---- Accept
/** POST /handovers/:id/accept -> { handover } */
export async function accept({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const found = await repo.handoverById(tx, id);
    if (!found) throw problems.notFound();
    if (!unitAccess(caller, found.unitId).write) throw problems.notFound();
    const h = await repo.handoverById(tx, id, { lock: true });
    if (h.status === "DRAFT") throw conflict(PROBLEM.HANDOVER_NOT_SUBMITTED, "Only a handover that was handed over can be accepted");
    if (h.status !== "SUBMITTED") throw conflict(PROBLEM.HANDOVER_ALREADY_CLOSED, "This handover was already accepted or closed");
    if (h.version !== body.version) throw problems.conflict();
    const refusal = acceptRefusal({ staffId: caller.staffId, submittedBy: h.submittedById, noteAuthorIds: await authorsOf(tx, h.id) });
    if (refusal) throw conflict(PROBLEM.SAME_NURSE, "You wrote this handover. A nurse of the next shift accepts it.", { reason: refusal });
    const key = keyOf(h);
    if (!canAcceptAt(key, now)) throw conflict(PROBLEM.HANDOVER_TOO_EARLY, "A handover is accepted from 30 minutes before the shift ends", { opensAt: acceptOpensAt(key) });
    await repo.moveHandover(tx, h, { status: "ACCEPTED", acceptComment: body.comment ?? null });
    const notes = await repo.noteIdsAndAuthors(tx, h.id);
    for (const n of notes) await recordAccess(tx, "admission", n.admissionId);
    return { handover: await handoverView(tx, await repo.handoverById(tx, id), { now, today: hospitalDate(now) }) };
  });
}

// ---- Addendum
/** POST /handover-notes/:id/addenda -> { addendum, note } */
export async function addAddendum({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const note = await repo.noteById(tx, id);
      if (!note) throw problems.notFound();
      const [row] = await tx.$queryRaw`SELECT unit_id::text AS "unitId" FROM ip_handover WHERE id = ${note.handoverId}::uuid`;
      unitAccess(caller, row.unitId); // 404 for a nurse of another unit; either permission is enough
      const h = await repo.handoverById(tx, note.handoverId, { lock: true });
      if (h.submittedAt === null) throw conflict(PROBLEM.HANDOVER_NOT_EDITABLE, "Addenda are added after the handover was handed over");
      if (!canAddendumAt(keyOf(h), now)) throw conflict(PROBLEM.ADDENDUM_WINDOW_PASSED, `Addenda are added until ${ADDENDUM_WINDOW_HOURS} hours after the shift ended`);
      const addendumId = await repo.insertAddendum(tx, { noteId: id, staffId: caller.staffId, text: body.text });
      return { status: 201, resourceId: addendumId };
    });
    const today = hospitalDate(now);
    const note = await repo.noteById(tx, id);
    await recordAccess(tx, "admission", note.admissionId);
    const addenda = await repo.addendaOf(tx, [id]);
    const addendum = addenda.find((a) => a.id === out.resourceId);
    return { replayed: out.replayed, status: out.status, addendum: toAddendum(addendum), note: toNote(note, addenda, today) };
  });
}

// ---- Close
/** POST /wards/:unitId/handover/close -> { handover } (the nursing superintendent) */
export async function close({ prisma, ctx, idem, caller, unitId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { oversee } = unitAccess(caller, unitId);
      if (!oversee) throw problems.notFound();
      if (!(await repo.wardUnit(tx, unitId))) throw problems.notFound();
      const key = keyOf(body);
      const bounds = shiftBounds(key);
      if (now < new Date(bounds.end)) throw conflict(PROBLEM.HANDOVER_TOO_EARLY, "A shift's handover is closed once the shift has ended", { opensAt: bounds.end });
      let h = await repo.handoverOf(tx, unitId, key, { lock: true });
      if (!h) {
        if (body.version !== null) throw problems.conflict();
        if (await repo.insertClosed(tx, unitId, key, body.reason)) return { status: 200, resourceId: (await repo.handoverOf(tx, unitId, key)).id };
        h = await repo.handoverOf(tx, unitId, key, { lock: true }); // someone created it meanwhile: it is not a missing handover any more
      }
      if (h.status === "ACCEPTED" || h.status === "CLOSED") throw conflict(PROBLEM.HANDOVER_ALREADY_CLOSED, "This handover was already accepted or closed");
      // an existing handover (submitted or draft) is closed at its own version; null only names a missing row
      if (body.version !== h.version) throw problems.conflict();
      await repo.moveHandover(tx, h, { status: "CLOSED", closeReason: body.reason });
      return { status: 200, resourceId: h.id };
    });
    const view = await handoverView(tx, await repo.handoverById(tx, out.resourceId), { now, today: hospitalDate(now) });
    for (const aid of new Set(view.notes.map((n) => n.admissionId))) await recordAccess(tx, "admission", aid);
    return { replayed: out.replayed, status: out.status, handover: view };
  });
}

// ---- Reading one handover, the oversight list, the chart section
/** GET /handovers/:id -> { handover } with its notes and addenda; one ACCESS event per patient shown. */
export async function getHandover({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const found = await repo.handoverById(tx, id);
    if (!found) throw problems.notFound();
    unitAccess(caller, found.unitId);
    const view = await handoverView(tx, found, { now, today: hospitalDate(now) });
    for (const aid of new Set(view.notes.map((n) => n.admissionId))) await recordAccess(tx, "admission", aid);
    return { handover: view };
  });
}

/** GET /handovers?unitId=&flagged=true -> { asOf, handoverFirstDate, rows } (oversee): the last 3 days, newest shift first. */
export async function oversight({ prisma, ctx, caller, query, now }) {
  const scope = scopeOf(caller, OVERSEE);
  if (!scope) throw problems.forbidden();
  return withTx(prisma, ctx, async (tx) => {
    let units = (await repo.wardUnits(tx)).filter((u) => inScope(scope, u.id));
    if (query.unitId) {
      units = units.filter((u) => u.id === query.unitId);
      if (units.length === 0) throw problems.notFound();
    }
    const handovers = await repo.handoversSince(tx, units.map((u) => u.id), flagShifts(now).map((b) => b.date).reduce((a, d) => (d < a ? d : a), lookbackFromDate(now)));
    const { flags, handoverFirstDate } = await flagsOf(tx, units, now, { handovers });
    const counts = await repo.noteCounts(tx, handovers.map((h) => h.id));
    const flagBy = new Map(flags.map((f) => [`${f.unitId}|${f.date}|${f.shift}`, f]));
    const rows = new Map();
    const from = lookbackFromDate(now);
    const flagKeys = new Set(flagShifts(now).map((x) => `${x.date}|${x.shift}`));
    for (const h of handovers) {
      if (h.shiftDate < from && !flagKeys.has(`${h.shiftDate}|${h.shift}`)) continue; // read back for the flags only
      const b = shiftBounds(keyOf(h));
      rows.set(`${h.unitId}|${h.shiftDate}|${h.shift}`, {
        unitId: h.unitId, unitName: h.unitName, date: h.shiftDate, shift: h.shift, start: b.start, end: b.end, handoverId: h.id, status: h.status,
        submittedAt: iso(h.submittedAt), submittedBy: person(h.submittedById, h.submittedByName), acceptedAt: iso(h.acceptedAt), acceptedBy: person(h.acceptedById, h.acceptedByName),
        closedAt: iso(h.closedAt), closedBy: person(h.closedById, h.closedByName), closeReason: h.closeReason ?? null, flag: flagBy.get(`${h.unitId}|${h.shiftDate}|${h.shift}`)?.flag ?? null, noteCount: counts.get(h.id) ?? 0,
      });
    }
    for (const f of flags) {
      const k = `${f.unitId}|${f.date}|${f.shift}`;
      if (!rows.has(k)) rows.set(k, { unitId: f.unitId, unitName: f.unitName, date: f.date, shift: f.shift, start: f.start, end: f.end, handoverId: null, status: null, submittedAt: null, submittedBy: null, acceptedAt: null, acceptedBy: null, closedAt: null, closedBy: null, closeReason: null, flag: f.flag, noteCount: 0 });
    }
    let list = [...rows.values()].sort((a, b) => Date.parse(b.end) - Date.parse(a.end) || a.unitName.localeCompare(b.unitName));
    if (query.flagged) list = list.filter((r) => r.flag !== null);
    return { asOf: iso(now), handoverFirstDate, rows: list };
  });
}

/** The handover part of a unit's My ward row, or null for a caller without the write permission for the unit: the status of the shift in progress. */
export async function unitSummary(db, caller, unit, now) {
  const w = scopeOf(caller, WRITE);
  if (!w || !inScope(w, unit.id)) return null;
  const currentKey = shiftKeyOf(now);
  const current = shiftBounds(currentKey);
  const previous = previousShift(current);
  const [cur, prev] = await Promise.all([repo.handoverOf(db, unit.id, current), repo.handoverOf(db, unit.id, previous)]);
  const { flags } = await flagsOf(db, [unit], now);
  const waiting = [prev, cur].find((h) => h?.status === "SUBMITTED") ?? null;
  const refusal = waiting ? acceptRefusal({ staffId: caller.staffId, submittedBy: waiting.submittedById, noteAuthorIds: await authorsOf(db, waiting.id) }) : null;
  return {
    status: cur?.status ?? null,
    statusText: cur ? HANDOVER_STATUS_LABELS[cur.status] : HANDOVER_NOT_STARTED_TEXT,
    handoverId: cur?.id ?? null,
    shift: current,
    waiting: waiting ? { handoverId: waiting.id, status: waiting.status, date: waiting.shiftDate, shift: waiting.shift, statusText: HANDOVER_STATUS_LABELS[waiting.status] } : null,
    flags,
    youCan: { write: !cur || cur.status === "DRAFT", accept: !!waiting && refusal === null && canAcceptAt(keyOf(waiting), now) },
  };
}

/** GET /admissions/:id/handover-notes (the chart section; the caller was checked for the chart). */
export async function chartNotes(db, admissionId, now) {
  const today = hospitalDate(now);
  const from = lookbackFromDate(now);
  const rows = await repo.notesOfAdmission(db, admissionId, from);
  const addenda = await repo.addendaOf(db, rows.map((r) => r.id));
  return {
    admissionId,
    from,
    notes: rows.map((r) => ({ handoverId: r.handoverId, unitName: r.unitName, date: r.shiftDate, shift: r.shift, status: r.handoverStatus, note: toNote(r, addenda, today) })),
  };
}
