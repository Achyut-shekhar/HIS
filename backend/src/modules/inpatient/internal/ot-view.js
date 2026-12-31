// The OT booking as the screens read it (slice 22, O3 and O4): one place builds the Booking of the contract header (shared/src/contracts/ot.js),
// so every write answers what GET answers. Instants are ISO strings; no money is ever in an answer. Scope (O1): ot.schedule.read is read per
// OT unit (a unit-scoped grant: an OT nurse) or hospital-wide, and a hospital-wide holder is narrowed to the DEPARTMENT of the admission when
// the caller is a doctor or a head of department (ot.booking.write or inpatient.rounds.oversee, no anaesthetist or superintendent grant);
// writes (ot.booking.write, ot.operation_note.write) are always for the admission's own department. Anything outside the scope is a 404.
//
// For the builders of the case (part 2) and the items (part 3): BOOKING_COLUMNS and BOOKING_FROM are the one booking query; add the case
// to the FROM (a LEFT JOIN on ot_case) and `caseId` below when the table exists.
import { Prisma } from "@prisma/client";
import { hospitalDate } from "@his/shared/dates";
import {
  BOOKING_CHANGEABLE_STATUSES,
  BOOKING_STATUS_LABELS,
  CONFIRMING_FITNESS,
  checkInOpen,
  checkInOpensAt,
  confirmationMissing,
  pacValidAt,
} from "@his/shared/ot-rules";
import { holds, iso, patientView, person, recordsReader, scopeOf } from "./common.js";
import { departmentOfStaff } from "./views.js";

/** The permissions of the OT features (shared/src/permissions.js). */
export const OT = Object.freeze({
  SCHEDULE: "ot.schedule.read",
  BOOK: "ot.booking.write",
  PAC: "ot.pac.record",
  CASE: "ot.case.run",
  NOTE: "ot.operation_note.write",
});

export const BOOKING_COLUMNS = Prisma.sql`
  b.id::text AS id, b.version, b.admission_id::text AS "admissionId", a.admission_no AS "ipNo", a.status::text AS "admissionStatus", a.department_id::text AS "departmentId", d.name AS "departmentName",
  p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate",
  p.birth_date_estimated AS "birthDateEstimated", p.is_unknown AS "isUnknown", wu.name AS "wardName",
  ps.id::text AS "procedureServiceId", ps.code AS "procedureCode", ps.name AS "procedureName", b.procedure_text AS "procedureText", b.side,
  b.surgeon_staff_id::text AS "surgeonId", sg.full_name AS "surgeonName", b.assistant_text AS "assistantText",
  b.anaesthetist_staff_id::text AS "anaesthetistId", an.full_name AS "anaesthetistName", b.planned_anaesthesia AS "plannedAnaesthesia",
  t.id::text AS "theatreId", t.code AS "theatreCode", t.name AS "theatreName", t.unit_id::text AS "theatreUnitId",
  b.start_at AS "startAt", b.duration_min AS "durationMin", b.end_at AS "endAt", b.implants_note AS "implantsNote", b.notes, b.status,
  b.cancel_reason AS "cancelReason", b.cancelled_at AS "cancelledAt", his_user_staff_id(b.cancelled_by_id)::text AS "cancelledByStaffId",
  his_user_staff_name(b.cancelled_by_id) AS "cancelledByName", his_user_staff_id(b.created_by_id)::text AS "bookedByStaffId",
  his_user_staff_name(b.created_by_id) AS "bookedByName", b.created_at AS "bookedAt", oc.id::text AS "caseId", oc.status AS "caseStatus"`;

export const BOOKING_FROM = Prisma.sql`
  FROM ot_booking b
  JOIN admission a ON a.id = b.admission_id
  JOIN department d ON d.id = a.department_id
  JOIN patient p ON p.id = b.patient_id
  JOIN billable_service ps ON ps.id = b.procedure_service_id
  JOIN staff sg ON sg.id = b.surgeon_staff_id
  LEFT JOIN staff an ON an.id = b.anaesthetist_staff_id
  JOIN ot_theatre t ON t.id = b.theatre_id
  LEFT JOIN ot_case oc ON oc.booking_id = b.id
  LEFT JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
  LEFT JOIN bed bd ON bd.id = st.bed_id
  LEFT JOIN unit wu ON wu.id = bd.unit_id`;

/** One booking row (BOOKING_COLUMNS), or null. */
export async function bookingRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} WHERE b.id = ${id}::uuid`;
  return r ?? null;
}

/** The caller's staff department (a doctor's own), once per request: { departmentId }. */
export async function otCaller(db, caller) {
  return { ...caller, departmentId: await departmentOfStaff(db, caller.staffId) };
}

/** A doctor or head of department: the hospital-wide schedule grant is narrowed to the department of the admission. */
export const narrowsToDepartment = (caller) =>
  (holds(caller, OT.BOOK) || holds(caller, "inpatient.rounds.oversee")) && !holds(caller, OT.PAC) && !holds(caller, "inpatient.operations.read");

/** Whether the caller may read a booking row (BOOKING_COLUMNS) under ot.schedule.read. */
export function bookingVisible(caller, r) {
  const scope = scopeOf(caller, OT.SCHEDULE);
  if (!scope) return false;
  if (scope.all) return narrowsToDepartment(caller) ? caller.departmentId !== null && r.departmentId === caller.departmentId : true;
  return scope.units.has(r.theatreUnitId);
}

/** Slice 26 (MR-A2): the medical records department reads the booking and case of an ENDED stay (reads only: every write checks its own permission and scope). */
export const recordsMayRead = (caller, r) => recordsReader(caller) && r.admissionStatus === "ENDED";

/** Whether the caller writes bookings of this row's admission: ot.booking.write (hospital-wide) and the same department. */
export const mayBookFor = (caller, r) => scopeOf(caller, OT.BOOK)?.all === true && caller.departmentId !== null && r.departmentId === caller.departmentId;
/** Whether the caller is the booking's own surgeon (a doctor of the department who is named as the surgeon): slice 22, O1, O5.3, OT11. */
export const maySurgeonOf = (caller, r) => mayBookFor(caller, r) && caller.staffId !== undefined && caller.staffId !== null && r.surgeonId === caller.staffId;
/** Whether the caller writes the operation note for this row's admission (the doctors of the department). */
export const mayNoteFor = (caller, r) => scopeOf(caller, OT.NOTE)?.all === true && caller.departmentId !== null && r.departmentId === caller.departmentId;
/** Whether the caller runs cases of this row's theatre unit (the OT nurse): ot.case.run for the unit or hospital-wide. */
export const mayRunCase = (caller, r) => {
  const s = scopeOf(caller, OT.CASE);
  return s !== null && (s.all || s.units.has(r.theatreUnitId));
};
export const mayRecordPac = (caller) => scopeOf(caller, OT.PAC)?.all === true;

const pl = (r, today) => (({ id, uhid, fullName, sex, ageText }) => ({ id, uhid, fullName, sex, ageText }))(patientView(r, today));
export const patientLine = pl;

// ---- Pre-anaesthetic checks and consents
const PAC_COLUMNS = Prisma.sql`
  p.id::text AS id, p.booking_id::text AS "bookingId", p.version, p.asa_class AS "asaClass", p.emergency, p.mallampati, p.airway_notes AS "airwayNotes",
  p.history, p.investigations, p.fitness, p.conditions, p.fasting_advice AS "fastingAdvice", p.planned_anaesthesia AS "plannedAnaesthesia",
  p.signed_at AS "signedAt", his_user_staff_id(p.created_by_id)::text AS "signedByStaffId", his_user_staff_name(p.created_by_id) AS "signedByName"`;

/** The latest pre-anaesthetic check of each of these bookings: Map booking id -> row. */
export async function latestPacs(db, bookingIds) {
  if (bookingIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT DISTINCT ON (p.booking_id) ${PAC_COLUMNS} FROM ot_pac p WHERE p.booking_id = ANY(${bookingIds}::uuid[]) ORDER BY p.booking_id, p.version DESC`;
  return new Map(rows.map((r) => [r.bookingId, r]));
}

export async function pacById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${PAC_COLUMNS} FROM ot_pac p WHERE p.id = ${id}::uuid`;
  return r ?? null;
}

export const pacView = (r) =>
  r === undefined || r === null
    ? null
    : {
        id: r.id,
        bookingId: r.bookingId,
        asaClass: r.asaClass,
        emergency: r.emergency,
        mallampati: r.mallampati,
        airwayNotes: r.airwayNotes ?? null,
        history: r.history,
        investigations: r.investigations ?? null,
        fitness: r.fitness,
        conditions: r.conditions ?? null,
        fastingAdvice: r.fastingAdvice ?? null,
        plannedAnaesthesia: r.plannedAnaesthesia,
        signedBy: person(r.signedByStaffId, r.signedByName),
        signedAt: iso(r.signedAt),
      };

const CONSENT_COLUMNS = Prisma.sql`
  c.id::text AS id, c.booking_id::text AS "bookingId", c.form_no AS "formNo", c.signer_kind AS "signerKind", c.signer_name AS "signerName",
  c.signer_relationship AS "signerRelationship", c.signer_phone AS "signerPhone", c.language, c.signed_at AS "signedAt",
  c.anaesthesia_included AS "anaesthesiaIncluded", c.voided_at AS "voidedAt", c.void_reason AS "voidReason",
  his_user_staff_id(c.created_by_id)::text AS "recordedByStaffId", his_user_staff_name(c.created_by_id) AS "recordedByName", c.created_at AS "recordedAt",
  his_user_staff_id(c.voided_by_id)::text AS "voidedByStaffId", his_user_staff_name(c.voided_by_id) AS "voidedByName"`;

/** The live consent of each of these bookings: Map booking id -> row. */
export async function liveConsents(db, bookingIds) {
  if (bookingIds.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT ${CONSENT_COLUMNS} FROM ot_procedure_consent c WHERE c.booking_id = ANY(${bookingIds}::uuid[]) AND c.voided_at IS NULL`;
  return new Map(rows.map((r) => [r.bookingId, r]));
}

export async function consentById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${CONSENT_COLUMNS} FROM ot_procedure_consent c WHERE c.id = ${id}::uuid`;
  return r ?? null;
}

export const consentView = (r) =>
  r === undefined || r === null
    ? null
    : {
        id: r.id,
        bookingId: r.bookingId,
        formNo: r.formNo,
        signer: { kind: r.signerKind, name: r.signerName ?? null, relationship: r.signerRelationship ?? null, phone: r.signerPhone ?? null },
        language: r.language,
        signedAt: iso(r.signedAt),
        anaesthesiaIncluded: r.anaesthesiaIncluded,
        recordedBy: person(r.recordedByStaffId, r.recordedByName),
        recordedAt: iso(r.recordedAt),
        voidedAt: r.voidedAt === null || r.voidedAt === undefined ? null : iso(r.voidedAt),
        voidedBy: r.voidedAt ? person(r.voidedByStaffId, r.voidedByName) : null,
        voidReason: r.voidReason ?? null,
      };

/** The status a booking settles at: CONFIRMED when the latest check says fit, is valid at the start and a live consent exists, else BOOKED. */
export function settledStatus({ pac, consent, startAt }) {
  return confirmationMissing({ pac: pac ? { fitness: pac.fitness, signedAt: iso(pac.signedAt) } : null, consentRecorded: consent !== null && consent !== undefined, startAt: iso(startAt) }).length === 0
    ? "CONFIRMED"
    : "BOOKED";
}

// ---- The booking
async function implantsNeeded(db, bookingIds) {
  if (bookingIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT n.booking_id::text AS "bookingId", i.id::text AS "itemId", i.brand_name AS "itemName", n.quantity
      FROM ot_booking_implant n JOIN drug_item i ON i.id = n.item_id WHERE n.booking_id = ANY(${bookingIds}::uuid[]) ORDER BY i.brand_name, n.id`;
  const out = new Map();
  for (const r of rows) out.set(r.bookingId, [...(out.get(r.bookingId) ?? []), { itemId: r.itemId, itemName: r.itemName, quantity: r.quantity }]);
  return out;
}

/**
 * The Booking of the contract header for each row (BOOKING_COLUMNS), in the order given; `caller` is otCaller(...). The caller's
 * powers (youCan) are the caller's own: no price, no money, ever.
 */
export async function bookingViews(db, rows, { caller, now }) {
  const ids = rows.map((r) => r.id);
  const [pacs, consents, implants] = await Promise.all([latestPacs(db, ids), liveConsents(db, ids), implantsNeeded(db, ids)]);
  const today = hospitalDate(now);
  return rows.map((r) => {
    const pac = pacs.get(r.id) ?? null;
    const consent = consents.get(r.id) ?? null;
    const startAt = iso(r.startAt);
    const missing = confirmationMissing({ pac: pac ? { fitness: pac.fitness, signedAt: iso(pac.signedAt) } : null, consentRecorded: consent !== null, startAt });
    const changeable = BOOKING_CHANGEABLE_STATUSES.includes(r.status);
    const doctor = mayBookFor(caller, r);
    return {
      id: r.id,
      version: r.version,
      admissionId: r.admissionId,
      ipNo: r.ipNo,
      patient: pl(r, today),
      wardName: r.wardName ?? null,
      departmentName: r.departmentName,
      procedure: { serviceId: r.procedureServiceId, code: r.procedureCode, name: r.procedureName },
      procedureText: r.procedureText,
      side: r.side,
      surgeon: person(r.surgeonId, r.surgeonName),
      assistantText: r.assistantText ?? null,
      anaesthetist: r.anaesthetistId ? person(r.anaesthetistId, r.anaesthetistName) : null,
      plannedAnaesthesia: r.plannedAnaesthesia ?? null,
      theatre: { id: r.theatreId, code: r.theatreCode, name: r.theatreName },
      startAt,
      durationMin: r.durationMin,
      endAt: iso(r.endAt),
      implantsNeeded: implants.get(r.id) ?? [],
      implantsNote: r.implantsNote ?? null,
      notes: r.notes ?? null,
      status: r.status,
      statusText: BOOKING_STATUS_LABELS[r.status],
      cancelReason: r.cancelReason ?? null,
      cancelledBy: r.cancelledAt ? person(r.cancelledByStaffId, r.cancelledByName) : null,
      cancelledAt: r.cancelledAt ? iso(r.cancelledAt) : null,
      bookedBy: person(r.bookedByStaffId, r.bookedByName),
      bookedAt: iso(r.bookedAt),
      pac: pacView(pac),
      pacValid: pac !== null && pacValidAt(iso(pac.signedAt), startAt),
      consent: consentView(consent),
      confirmationMissing: missing,
      caseId: r.caseId ?? null,
      youCan: {
        reschedule: doctor && changeable,
        cancel: changeable && (doctor || mayRunCase(caller, r)),
        recordConsent: doctor && changeable && consent === null,
        voidConsent: doctor && changeable && consent !== null,
        recordPac: mayRecordPac(caller) && changeable,
        checkIn: mayRunCase(caller, r) && r.status === "CONFIRMED" && checkInOpen(startAt, now),
        writeNote: mayNoteFor(caller, r) && (r.status === "IN_PROGRESS" || r.status === "CLOSED"),
      },
    };
  });
}

/** A pre-anaesthetic check that says fit and is valid at the start: the tick of the schedule. */
export const pacTick = (pac, startAt) => pac !== null && pac !== undefined && CONFIRMING_FITNESS.includes(pac.fitness) && pacValidAt(iso(pac.signedAt), iso(startAt));
export { checkInOpensAt };
