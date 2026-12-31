// The OT booking's reads and writes (slice 22, O3 and O4): theatres, bookings, the pre-anaesthetic check, the procedure consent and the
// lists built on them. The database repeats every rule (HIS30; 23P01 for an overlap in one theatre).
import { Prisma } from "@prisma/client";
import { BOOKING_COLUMNS, BOOKING_FROM } from "../../internal/ot-view.js";

const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
const MAX_SEARCH_WORDS = 6;

// ---- Admission, people, services, items, theatres
/** The admission as a booking needs it: { id, status, patientId, encounterId, departmentId }, or null. */
export async function admissionOf(db, id) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id, status::text AS status, patient_id::text AS "patientId", encounter_id::text AS "encounterId", department_id::text AS "departmentId"
      FROM admission WHERE id = ${id}::uuid`;
  return r ?? null;
}

/** The active operation procedures of the catalogue (OT-PROC-*), by name: [{ serviceId, code, name }]. */
export function procedures(db) {
  return db.$queryRaw`
    SELECT id::text AS "serviceId", code, name FROM billable_service WHERE category = 'PROCEDURE' AND active AND code LIKE 'OT-PROC-%' ORDER BY name, code`;
}

export async function procedureById(db, id) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS "serviceId", code, name FROM billable_service WHERE id = ${id}::uuid AND category = 'PROCEDURE' AND active AND code LIKE 'OT-PROC-%'`;
  return r ?? null;
}

/** Active staff of a department holding `permission` hospital-wide (the live grant, as the database reads it): [{ staffId, fullName }]. */
export function staffHolding(db, { departmentId, permission }) {
  const dept = departmentId === null ? Prisma.empty : Prisma.sql`AND s.department_id = ${departmentId}::uuid`;
  return db.$queryRaw`
    SELECT DISTINCT s.id::text AS "staffId", s.full_name AS "fullName"
      FROM staff s JOIN app_user u ON u.staff_id = s.id
     WHERE s.status IN ('ACTIVE', 'NOTICE') ${dept} AND ipd_unit_may(NULL, u.id, ${permission})
     ORDER BY s.full_name, "staffId"`;
}

/** Whether this staff member holds `permission` hospital-wide now (and is of `departmentId` when it is given). */
export async function staffMayHold(db, { staffId, permission, departmentId = null }) {
  const dept = departmentId === null ? Prisma.empty : Prisma.sql`AND s.department_id = ${departmentId}::uuid`;
  const [r] = await db.$queryRaw`
    SELECT 1 AS ok FROM staff s JOIN app_user u ON u.staff_id = s.id
     WHERE s.id = ${staffId}::uuid AND s.status IN ('ACTIVE', 'NOTICE') ${dept} AND ipd_unit_may(NULL, u.id, ${permission}) LIMIT 1`;
  return r !== undefined;
}

/** Active theatres of OT units: [{ id, code, name, unitId }] (all, or those of these units). */
export function theatres(db, { unitIds = null } = {}) {
  const only = unitIds === null ? Prisma.empty : Prisma.sql`AND t.unit_id = ANY(${unitIds}::uuid[])`;
  return db.$queryRaw`
    SELECT t.id::text AS id, t.code, t.name, t.unit_id::text AS "unitId" FROM ot_theatre t WHERE t.active ${only} ORDER BY t.code`;
}

export async function theatreById(db, id) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, code, name, unit_id::text AS "unitId", active FROM ot_theatre WHERE id = ${id}::uuid`;
  return r ?? null;
}

/** The IMPLANT items among these ids with their state: Map id -> { active }. */
export async function implantItems(db, ids) {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT id::text AS id, active FROM drug_item WHERE id = ANY(${ids}::uuid[]) AND kind = 'IMPLANT'`;
  return new Map(rows.map((r) => [r.id, r]));
}

/** Active implant items matching `q` (words of the code or name), by name: [{ itemId, code, name, unitWord }]. */
export function searchImplants(db, { q, limit }) {
  const words = q === null ? [] : q.split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS);
  const each = words.map((w) => {
    const e = escapeLike(w);
    return Prisma.sql`(i.code LIKE upper(${e}) || '%' ESCAPE '\\' OR i.brand_name ILIKE '%' || ${e} || '%' ESCAPE '\\')`;
  });
  const text = each.length === 0 ? Prisma.empty : Prisma.sql`AND ${Prisma.join(each, " AND ")}`;
  return db.$queryRaw`
    SELECT i.id::text AS "itemId", i.code, i.brand_name AS name, i.unit_word AS "unitWord" FROM drug_item i
     WHERE i.kind = 'IMPLANT' AND i.active ${text} ORDER BY i.brand_name, i.code LIMIT ${limit}`;
}

// ---- The booking
export async function insertBooking(tx, c) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ot_booking (admission_id, patient_id, procedure_service_id, procedure_text, side, surgeon_staff_id, assistant_text, anaesthetist_staff_id,
                            planned_anaesthesia, theatre_id, start_at, duration_min, end_at, implants_note, notes)
    VALUES (${c.admissionId}::uuid, ${c.patientId}::uuid, ${c.procedureServiceId}::uuid, ${c.procedureText}, ${c.side}, ${c.surgeonStaffId}::uuid, ${c.assistantText},
            ${c.anaesthetistStaffId}::uuid, ${c.plannedAnaesthesia}, ${c.theatreId}::uuid, ${c.startAt}::timestamptz, ${c.durationMin},
            ${c.startAt}::timestamptz + ${c.durationMin} * interval '1 minute', ${c.implantsNote}, ${c.notes})
    RETURNING id::text AS id`;
  return r.id;
}

export async function insertImplantNeed(tx, { bookingId, itemId, quantity }) {
  await tx.$executeRaw`INSERT INTO ot_booking_implant (booking_id, item_id, quantity) VALUES (${bookingId}::uuid, ${itemId}::uuid, ${quantity})`;
}

/** The booking locked FOR UPDATE: { id, version, status, startAt, theatreId, admissionId }, or null. */
export async function lockBooking(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, version, status, start_at AS "startAt", end_at AS "endAt", theatre_id::text AS "theatreId", admission_id::text AS "admissionId"
      FROM ot_booking WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** Moves the slot (and the status the check and consent now give) from `version`; the guard sets the end. */
export async function reschedule(tx, { id, version, theatreId, startAt, durationMin, reason, status }) {
  const n = await tx.$executeRaw`
    UPDATE ot_booking SET theatre_id = ${theatreId}::uuid, start_at = ${startAt}::timestamptz, duration_min = ${durationMin}, reschedule_reason = ${reason},
           status = ${status}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}`;
  if (n !== 1) throw new Error("ot booking: the locked booking did not change");
}

export async function setStatus(tx, { id, version, status }) {
  const n = await tx.$executeRaw`UPDATE ot_booking SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}`;
  if (n !== 1) throw new Error("ot booking: the locked booking did not change");
}

export async function cancel(tx, { id, version, reason }) {
  const n = await tx.$executeRaw`
    UPDATE ot_booking SET status = 'CANCELLED', cancel_reason = ${reason}, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}`;
  if (n !== 1) throw new Error("ot booking: the locked booking did not change");
}

// ---- Check and consent
export async function nextPacVersion(tx, bookingId) {
  const [r] = await tx.$queryRaw`SELECT coalesce(max(version), 0)::int + 1 AS v FROM ot_pac WHERE booking_id = ${bookingId}::uuid`;
  return r.v;
}

export async function insertPac(tx, bookingId, version, p) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ot_pac (booking_id, version, asa_class, emergency, mallampati, airway_notes, history, investigations, fitness, conditions, fasting_advice, planned_anaesthesia)
    VALUES (${bookingId}::uuid, ${version}, ${p.asaClass}, ${p.emergency}, ${p.mallampati}, ${p.airwayNotes}, ${p.history}, ${p.investigations}, ${p.fitness},
            ${p.conditions}, ${p.fastingAdvice}, ${p.plannedAnaesthesia})
    RETURNING id::text AS id`;
  return r.id;
}

export async function insertConsent(tx, bookingId, c) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ot_procedure_consent (booking_id, form_no, signer_kind, signer_name, signer_relationship, signer_phone, language, signed_at, anaesthesia_included)
    VALUES (${bookingId}::uuid, ${c.formNo}, ${c.signer.kind}, ${c.signer.name ?? null}, ${c.signer.relationship ?? null}, ${c.signer.phone ?? null},
            ${c.language}, ${c.signedAt}::timestamptz, ${c.anaesthesiaIncluded})
    RETURNING id::text AS id`;
  return r.id;
}

/** The consent locked FOR UPDATE of this booking: { id, voidedAt }, or null. */
export async function lockConsent(tx, { id, bookingId }) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, voided_at AS "voidedAt" FROM ot_procedure_consent WHERE id = ${id}::uuid AND booking_id = ${bookingId}::uuid FOR UPDATE`;
  return r ?? null;
}

export async function voidConsent(tx, { id, reason }) {
  const n = await tx.$executeRaw`UPDATE ot_procedure_consent SET void_reason = ${reason} WHERE id = ${id}::uuid AND voided_at IS NULL`;
  if (n !== 1) throw new Error("ot consent: the locked consent did not change");
}

// ---- Lists
/** The bookings starting in [from, to) that are not cancelled, by theatre and start, filtered by scope: department (doctors, HOD) or units. */
export async function scheduleRows(db, { from, to, theatreId, departmentId, unitIds }) {
  const th = theatreId === null ? Prisma.empty : Prisma.sql`AND b.theatre_id = ${theatreId}::uuid`;
  const dept = departmentId === null ? Prisma.empty : Prisma.sql`AND a.department_id = ${departmentId}::uuid`;
  const units = unitIds === null ? Prisma.empty : Prisma.sql`AND t.unit_id = ANY(${unitIds}::uuid[])`;
  return db.$queryRaw`
    SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM}
     WHERE b.start_at >= ${from}::timestamptz AND b.start_at < ${to}::timestamptz AND b.status <> 'CANCELLED' ${th} ${dept} ${units}
     ORDER BY t.code, b.start_at, b.id`;
}

/** The bookings of one admission, newest first. */
export function admissionRows(db, admissionId) {
  return db.$queryRaw`SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} WHERE b.admission_id = ${admissionId}::uuid ORDER BY b.start_at DESC, b.id`;
}

/** BOOKED or CONFIRMED bookings that have not ended, soonest first: the anaesthetist's queue (the service decides who still needs a check). */
export function pacQueueRows(db, { now, limit }) {
  return db.$queryRaw`
    SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM}
     WHERE b.status IN ('BOOKED', 'CONFIRMED') AND b.end_at > ${now}::timestamptz ORDER BY b.start_at, b.id LIMIT ${limit}`;
}

/** The active bookings of a theatre overlapping [from, to): [{ startAt, endAt }], by start. */
export function busyIn(db, { theatreId, from, to }) {
  return db.$queryRaw`
    SELECT start_at AS "startAt", end_at AS "endAt" FROM ot_booking
     WHERE theatre_id = ${theatreId}::uuid AND status IN ('BOOKED', 'CONFIRMED', 'IN_PROGRESS') AND start_at < ${to}::timestamptz AND end_at > ${from}::timestamptz
     ORDER BY start_at`;
}
