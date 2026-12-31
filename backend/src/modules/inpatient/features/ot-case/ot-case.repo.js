// The OT case's reads and writes (slice 22, O5, O6 and O8): the case and its times, the checklist, the anaesthesia record and the operation note
// with their addenda. The database repeats every rule (HIS30). Instants are selected as timestamps and turned to ISO strings by the view.
import { Prisma } from "@prisma/client";
import { BOOKING_COLUMNS, BOOKING_FROM } from "../../internal/ot-view.js";

const CASE_COLUMNS = Prisma.sql`
  c.id::text AS id, c.booking_id::text AS "bookingId", c.patient_id::text AS "patientId", c.version, c.status,
  c.in_ot_at AS "inOtAt", c.anaesthesia_start_at AS "anaesthesiaStartAt", c.incision_at AS "incisionAt", c.closure_at AS "closureAt",
  c.anaesthesia_end_at AS "anaesthesiaEndAt", c.out_ot_at AS "outOtAt", c.out_to AS "outTo", c.out_to_text AS "outToText",
  c.created_at AS "checkedInAt", his_user_staff_id(c.created_by_id)::text AS "checkedInByStaffId", his_user_staff_name(c.created_by_id) AS "checkedInByName",
  c.closed_at AS "closedAt", his_user_staff_id(c.closed_by_id)::text AS "closedByStaffId", his_user_staff_name(c.closed_by_id) AS "closedByName"`;

/** The case row (CASE_COLUMNS), or null. */
export async function caseRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${CASE_COLUMNS} FROM ot_case c WHERE c.id = ${id}::uuid`;
  return r ?? null;
}

/** The case of a booking, or null. */
export async function caseOfBooking(db, bookingId) {
  const [r] = await db.$queryRaw`SELECT ${CASE_COLUMNS} FROM ot_case c WHERE c.booking_id = ${bookingId}::uuid`;
  return r ?? null;
}

/** Several cases by their bookings: Map booking id -> row. */
export async function casesOfBookings(db, bookingIds) {
  if (bookingIds.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT ${CASE_COLUMNS} FROM ot_case c WHERE c.booking_id = ANY(${bookingIds}::uuid[])`;
  return new Map(rows.map((r) => [r.bookingId, r]));
}

/** The case locked FOR UPDATE: the same columns, or null. Lock order: Idempotency-Key, the booking (check-in and close only), the case, then stock (the items part). */
export async function lockCase(tx, id) {
  const [r] = await tx.$queryRaw`SELECT ${CASE_COLUMNS} FROM ot_case c WHERE c.id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** The booking of a case locked FOR UPDATE (the close): { id, version, status }, or null. */
export async function lockBookingOfCase(tx, caseId) {
  const [r] = await tx.$queryRaw`
    SELECT b.id::text AS id, b.version, b.status FROM ot_booking b JOIN ot_case c ON c.booking_id = b.id WHERE c.id = ${caseId}::uuid FOR UPDATE OF b`;
  return r ?? null;
}

export async function insertCase(tx, { bookingId, patientId }) {
  const [r] = await tx.$queryRaw`INSERT INTO ot_case (booking_id, patient_id, in_ot_at) VALUES (${bookingId}::uuid, ${patientId}::uuid, NULL) RETURNING id::text AS id`;
  return r.id;
}

export async function admissionStatusOf(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT status::text AS status FROM admission WHERE id = ${admissionId}::uuid`;
  return r?.status ?? null;
}

/**
 * Sets the times given (null keeps the time as it is: a time is never cleared, and an unchanged one is never rewritten, so its microseconds
 * stay as the database holds them) and where the patient went, from `version` (the guard checks each); the version moves.
 */
export async function updateTimes(tx, { id, version, times, outTo, outToText }) {
  const n = await tx.$executeRaw`
    UPDATE ot_case SET in_ot_at = coalesce(${times.inOtAt}::timestamptz, in_ot_at), anaesthesia_start_at = coalesce(${times.anaesthesiaStartAt}::timestamptz, anaesthesia_start_at),
           incision_at = coalesce(${times.incisionAt}::timestamptz, incision_at), closure_at = coalesce(${times.closureAt}::timestamptz, closure_at),
           anaesthesia_end_at = coalesce(${times.anaesthesiaEndAt}::timestamptz, anaesthesia_end_at), out_ot_at = coalesce(${times.outOtAt}::timestamptz, out_ot_at),
           out_to = ${outTo}, out_to_text = ${outToText}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}`;
  if (n !== 1) throw new Error("ot case: the locked case did not change");
}

export async function closeCase(tx, { id, version }) {
  const n = await tx.$executeRaw`UPDATE ot_case SET status = 'CLOSED', version = version + 1 WHERE id = ${id}::uuid AND version = ${version}`;
  if (n !== 1) throw new Error("ot case: the locked case did not close");
}

export async function closeBooking(tx, { id, version }) {
  const n = await tx.$executeRaw`UPDATE ot_booking SET status = 'CLOSED', version = version + 1 WHERE id = ${id}::uuid AND version = ${version}`;
  if (n !== 1) throw new Error("ot booking: the locked booking did not close");
}

export async function startBooking(tx, { id, version }) {
  const n = await tx.$executeRaw`UPDATE ot_booking SET status = 'IN_PROGRESS', version = version + 1 WHERE id = ${id}::uuid AND version = ${version}`;
  if (n !== 1) throw new Error("ot booking: the locked booking did not start");
}

// ---- Checklist
/** The completed phases of these cases with their answers: Map case id -> [{ phase, completedAt, completedByStaffId, completedByName, items: [{ code, answer, reason }] }] in phase order. */
export async function phasesOfCases(db, caseIds) {
  if (caseIds.length === 0) return new Map();
  const phases = await db.$queryRaw`
    SELECT p.id::text AS id, p.case_id::text AS "caseId", p.phase, p.completed_at AS "completedAt", his_user_staff_id(p.created_by_id)::text AS "staffId",
           his_user_staff_name(p.created_by_id) AS "staffName"
      FROM ot_checklist_phase p WHERE p.case_id = ANY(${caseIds}::uuid[]) ORDER BY p.completed_at, p.id`;
  const answers = phases.length === 0
    ? []
    : await db.$queryRaw`
        SELECT a.phase_id::text AS "phaseId", a.item_code AS code, a.answer, a.reason FROM ot_checklist_answer a WHERE a.phase_id = ANY(${phases.map((p) => p.id)}::uuid[])`;
  const byPhase = new Map();
  for (const a of answers) byPhase.set(a.phaseId, [...(byPhase.get(a.phaseId) ?? []), { code: a.code, answer: a.answer, reason: a.reason ?? null }]);
  const out = new Map();
  for (const p of phases) {
    out.set(p.caseId, [...(out.get(p.caseId) ?? []), { phase: p.phase, completedAt: p.completedAt, staffId: p.staffId, staffName: p.staffName, items: byPhase.get(p.id) ?? [] }]);
  }
  return out;
}

export async function insertPhase(tx, { caseId, phase, items }) {
  const [r] = await tx.$queryRaw`INSERT INTO ot_checklist_phase (case_id, phase) VALUES (${caseId}::uuid, ${phase}) RETURNING id::text AS id`;
  for (const i of items) {
    await tx.$executeRaw`INSERT INTO ot_checklist_answer (phase_id, item_code, answer, reason) VALUES (${r.id}::uuid, ${i.code}, ${i.answer}, ${i.reason})`;
  }
  return r.id;
}

// ---- Anaesthesia record
const AN_COLUMNS = Prisma.sql`
  r.id::text AS id, r.case_id::text AS "caseId", r.version, r.anaesthesia_type AS "anaesthesiaType", r.asa_class AS "asaClass", r.airway_device AS "airwayDevice",
  r.drugs_and_doses AS "drugsAndDoses", r.fluids_and_blood AS "fluidsAndBlood", r.estimated_blood_loss_ml AS "estimatedBloodLossMl", r.events, r.status,
  his_user_staff_id(coalesce(r.updated_by_id, r.created_by_id))::text AS "savedByStaffId", his_user_staff_name(coalesce(r.updated_by_id, r.created_by_id)) AS "savedByName",
  r.updated_at AS "savedAt", r.signed_at AS "signedAt", his_user_staff_id(r.signed_by_id)::text AS "signedByStaffId", his_user_staff_name(r.signed_by_id) AS "signedByName"`;

export async function anaesthesiaOfCases(db, caseIds) {
  if (caseIds.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT ${AN_COLUMNS} FROM ot_anaesthesia_record r WHERE r.case_id = ANY(${caseIds}::uuid[])`;
  return new Map(rows.map((r) => [r.caseId, r]));
}

export async function lockAnaesthesia(tx, caseId) {
  const [r] = await tx.$queryRaw`SELECT ${AN_COLUMNS} FROM ot_anaesthesia_record r WHERE r.case_id = ${caseId}::uuid FOR UPDATE`;
  return r ?? null;
}

export async function insertAnaesthesia(tx, caseId, b) {
  await tx.$executeRaw`
    INSERT INTO ot_anaesthesia_record (case_id, anaesthesia_type, asa_class, airway_device, drugs_and_doses, fluids_and_blood, estimated_blood_loss_ml, events)
    VALUES (${caseId}::uuid, ${b.anaesthesiaType}, ${b.asaClass}, ${b.airwayDevice}, ${b.drugsAndDoses}, ${b.fluidsAndBlood}, ${b.estimatedBloodLossMl}, ${b.events})`;
}

export async function updateAnaesthesia(tx, { id, version, b }) {
  const n = await tx.$executeRaw`
    UPDATE ot_anaesthesia_record SET anaesthesia_type = ${b.anaesthesiaType}, asa_class = ${b.asaClass}, airway_device = ${b.airwayDevice}, drugs_and_doses = ${b.drugsAndDoses},
           fluids_and_blood = ${b.fluidsAndBlood}, estimated_blood_loss_ml = ${b.estimatedBloodLossMl}, events = ${b.events}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'DRAFT'`;
  if (n !== 1) throw new Error("ot anaesthesia record: the locked record did not change");
}

export async function signAnaesthesia(tx, { id, version }) {
  const n = await tx.$executeRaw`UPDATE ot_anaesthesia_record SET status = 'SIGNED', version = version + 1 WHERE id = ${id}::uuid AND version = ${version} AND status = 'DRAFT'`;
  if (n !== 1) throw new Error("ot anaesthesia record: the locked record did not sign");
}

export async function insertAnaesthesiaAddendum(tx, { recordId, text }) {
  await tx.$executeRaw`INSERT INTO ot_anaesthesia_addendum (record_id, text) VALUES (${recordId}::uuid, ${text})`;
}

export async function anaesthesiaAddenda(db, recordIds) {
  if (recordIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT a.id::text AS id, a.record_id::text AS "ownerId", a.text, a.created_at AS "writtenAt", his_user_staff_id(a.created_by_id)::text AS "staffId", his_user_staff_name(a.created_by_id) AS "staffName"
      FROM ot_anaesthesia_addendum a WHERE a.record_id = ANY(${recordIds}::uuid[]) ORDER BY a.created_at, a.id`;
  return groupBy(rows);
}

// ---- Operation note
const NOTE_COLUMNS = Prisma.sql`
  n.id::text AS id, n.case_id::text AS "caseId", n.version, n.procedure_service_id::text AS "procedureServiceId", ps.code AS "procedureCode", ps.name AS "procedureName",
  n.procedure_text AS "procedureText", n.side, n.findings, n.steps, n.specimens, n.estimated_blood_loss_ml AS "estimatedBloodLossMl", n.complications,
  n.post_op_instructions AS "postOpInstructions", n.status,
  his_user_staff_id(coalesce(n.updated_by_id, n.created_by_id))::text AS "savedByStaffId", his_user_staff_name(coalesce(n.updated_by_id, n.created_by_id)) AS "savedByName",
  n.updated_at AS "savedAt", n.signed_at AS "signedAt", his_user_staff_id(n.signed_by_id)::text AS "signedByStaffId", his_user_staff_name(n.signed_by_id) AS "signedByName"`;

export async function notesOfCases(db, caseIds) {
  if (caseIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT ${NOTE_COLUMNS} FROM ot_operation_note n LEFT JOIN billable_service ps ON ps.id = n.procedure_service_id WHERE n.case_id = ANY(${caseIds}::uuid[])`;
  return new Map(rows.map((r) => [r.caseId, r]));
}

export async function lockNote(tx, caseId) {
  const [r] = await tx.$queryRaw`
    SELECT ${NOTE_COLUMNS} FROM ot_operation_note n LEFT JOIN billable_service ps ON ps.id = n.procedure_service_id WHERE n.case_id = ${caseId}::uuid FOR UPDATE OF n`;
  return r ?? null;
}

export async function procedureServiceOk(db, id) {
  const [r] = await db.$queryRaw`SELECT 1 AS ok FROM billable_service WHERE id = ${id}::uuid AND category = 'PROCEDURE' AND active`;
  return r !== undefined;
}

export async function insertNote(tx, caseId, b) {
  await tx.$executeRaw`
    INSERT INTO ot_operation_note (case_id, procedure_service_id, procedure_text, side, findings, steps, specimens, estimated_blood_loss_ml, complications, post_op_instructions)
    VALUES (${caseId}::uuid, ${b.procedureServiceId}::uuid, ${b.procedureText}, ${b.side}, ${b.findings}, ${b.steps}, ${b.specimens}, ${b.estimatedBloodLossMl}, ${b.complications}, ${b.postOpInstructions})`;
}

export async function updateNote(tx, { id, version, b }) {
  const n = await tx.$executeRaw`
    UPDATE ot_operation_note SET procedure_service_id = ${b.procedureServiceId}::uuid, procedure_text = ${b.procedureText}, side = ${b.side}, findings = ${b.findings}, steps = ${b.steps},
           specimens = ${b.specimens}, estimated_blood_loss_ml = ${b.estimatedBloodLossMl}, complications = ${b.complications}, post_op_instructions = ${b.postOpInstructions}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'DRAFT'`;
  if (n !== 1) throw new Error("ot operation note: the locked note did not change");
}

export async function signNote(tx, { id, version }) {
  const n = await tx.$executeRaw`UPDATE ot_operation_note SET status = 'SIGNED', version = version + 1 WHERE id = ${id}::uuid AND version = ${version} AND status = 'DRAFT'`;
  if (n !== 1) throw new Error("ot operation note: the locked note did not sign");
}

export async function insertNoteAddendum(tx, { noteId, text }) {
  await tx.$executeRaw`INSERT INTO ot_operation_note_addendum (note_id, text) VALUES (${noteId}::uuid, ${text})`;
}

export async function noteAddenda(db, noteIds) {
  if (noteIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT a.id::text AS id, a.note_id::text AS "ownerId", a.text, a.created_at AS "writtenAt", his_user_staff_id(a.created_by_id)::text AS "staffId", his_user_staff_name(a.created_by_id) AS "staffName"
      FROM ot_operation_note_addendum a WHERE a.note_id = ANY(${noteIds}::uuid[]) ORDER BY a.created_at, a.id`;
  return groupBy(rows);
}

function groupBy(rows) {
  const out = new Map();
  for (const r of rows) out.set(r.ownerId, [...(out.get(r.ownerId) ?? []), r]);
  return out;
}

// ---- Close: what the charges need
/** The services the three charges of a case use, by code: Map code -> id (active ones). */
export async function servicesByCode(db, codes) {
  const rows = await db.$queryRaw`SELECT id::text AS id, code FROM billable_service WHERE code = ANY(${codes}::text[]) AND active`;
  return new Map(rows.map((r) => [r.code, r.id]));
}

/** What the close posts against: the case's admission visit, its price list and patient, the surgeon, the booking's procedure, the signer of the anaesthesia record. */
export async function chargeContext(tx, caseId) {
  // Slice 28 (BI-M3): the admission FOR SHARE first, in its own statement (as ot-items chargeTarget does), so a payer change that is deciding at the same moment either commits before this reads
  // the visit's price list or waits for the close; the close never prices on a payer that is being replaced (a plain 409 for the change, never HIS12 for the close).
  await tx.$queryRaw`SELECT a.id FROM ot_case c JOIN ot_booking b ON b.id = c.booking_id JOIN admission a ON a.id = b.admission_id WHERE c.id = ${caseId}::uuid FOR SHARE OF a`;
  const [r] = await tx.$queryRaw`
    SELECT e.id::text AS "encounterId", e.price_list_id::text AS "priceListId", c.patient_id::text AS "patientId", b.surgeon_staff_id::text AS "surgeonStaffId",
           b.procedure_service_id::text AS "procedureServiceId", r.anaesthesia_type AS "anaesthesiaType", his_user_staff_id(r.signed_by_id)::text AS "anaesthetistStaffId",
           c.in_ot_at AS "inOtAt", c.out_ot_at AS "outOtAt", hospital_today()::text AS today
      FROM ot_case c JOIN ot_booking b ON b.id = c.booking_id JOIN admission a ON a.id = b.admission_id JOIN encounter e ON e.id = a.encounter_id
      LEFT JOIN ot_anaesthesia_record r ON r.case_id = c.id
     WHERE c.id = ${caseId}::uuid`;
  return r ?? null;
}

// ---- The nurse's day
/** The bookings of the day (CONFIRMED, IN_PROGRESS, CLOSED) in the theatres of these units (null: every unit), by start: BOOKING_COLUMNS rows. */
export function dayRows(db, { from, to, unitIds }) {
  const units = unitIds === null ? Prisma.empty : Prisma.sql`AND t.unit_id = ANY(${unitIds}::uuid[])`;
  return db.$queryRaw`
    SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM}
     WHERE b.start_at >= ${from}::timestamptz AND b.start_at < ${to}::timestamptz AND b.status IN ('CONFIRMED', 'IN_PROGRESS', 'CLOSED') ${units}
     ORDER BY b.start_at, t.code, b.id`;
}

/** The booking locked FOR UPDATE (the check-in's first lock, before the case exists): { id, version, status, startAt, theatreId, admissionId }, or null. */
export async function lockBooking(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, version, status, start_at AS "startAt", end_at AS "endAt", theatre_id::text AS "theatreId", admission_id::text AS "admissionId"
      FROM ot_booking WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}
