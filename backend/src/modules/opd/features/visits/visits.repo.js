// OPD visits (table encounter). The trigger encounter_guard (HIS11) is the
// backstop for every rule here: a new visit is REGISTERED or WAITING with its
// department, consultation, doctor and list agreeing; the status moves only
// along its states; the database stamps every time.
import { Prisma } from "@prisma/client";
import { toDbDate } from "#platform/db/dates.js";
import { VISIT_COLUMNS, VISIT_FROM } from "../../internal/visit-view.js";

/** Departments with at least one active CONSULTATION service, by name. */
export async function departmentsWithConsultations(db) {
  return db.$queryRaw`
    SELECT d.id::text AS id, d.code, d.name FROM department d
     WHERE d.active AND EXISTS (SELECT 1 FROM billable_service s WHERE s.department_id = d.id AND s.active AND s.category = 'CONSULTATION')
     ORDER BY d.name, d.code`;
}

/** An active department { id, code, name }, or null. */
export async function activeDepartment(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, code, name FROM department WHERE id = ${id}::uuid AND active`;
  return row ?? null;
}

/** The department's active CONSULTATION services, by name. */
export async function consultations(db, departmentId) {
  return db.$queryRaw`
    SELECT s.id::text AS id, s.code, s.name FROM billable_service s
     WHERE s.department_id = ${departmentId}::uuid AND s.active AND s.category = 'CONSULTATION'
     ORDER BY s.name, s.code`;
}

/** Active panels (non-CASH price lists), by name. */
export async function activePanels(db) {
  return db.$queryRaw`
    SELECT p.id::text AS id, p.code, p.name, p.payer_type::text AS "payerType" FROM price_list p
     WHERE p.payer_type <> 'CASH' AND p.active ORDER BY p.name, p.code`;
}

/** The CASH price list's id. */
export async function cashListId(db) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM price_list WHERE payer_type = 'CASH'`;
  if (!row) throw new Error("The CASH price list is missing"); // the billing migration creates it
  return row.id;
}

/** The patient { id, status }, or null. */
export async function patientStatus(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, status::text AS status FROM patient WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** The patient's visit with this doctor on this date that is not cancelled: its id, or null. */
export async function openVisitOf(db, { patientId, doctorStaffId, serviceDate }) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id FROM encounter
     WHERE patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND doctor_staff_id = ${doctorStaffId}::uuid
       AND service_date = ${serviceDate}::date AND status <> 'CANCELLED' AND type = 'OPD'`;
  return row?.id ?? null;
}

/** Whether a visit number is taken. */
export async function visitNoTaken(db, visitNo) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM encounter WHERE visit_no = ${visitNo}) AS taken`;
  return row.taken === true;
}

/** Writes a new visit; its id. The database sets the version and the token time. */
export async function insertVisit(tx, v) {
  const row = await tx.encounter.create({
    data: {
      visitNo: v.visitNo,
      type: v.type ?? "OPD",
      status: v.status,
      patientId: v.patientId,
      departmentId: v.departmentId,
      doctorStaffId: v.doctorStaffId,
      consultationServiceId: v.serviceId,
      visitType: v.visitType,
      payerKind: v.payerKind,
      priceListId: v.priceListId,
      panelReference: v.panelReference,
      serviceDate: toDbDate(v.serviceDate),
      tokenNo: v.tokenNo,
      referralId: v.referralId ?? null,
    },
    select: { id: true },
  });
  return row.id;
}

/**
 * The visit, locked FOR UPDATE until the transaction ends, or null:
 * { id, status, version, patientId, doctorStaffId, serviceDate, payerKind, priceListId }.
 * With `doctorStaffId`, only that doctor's visit (anyone else's is null).
 */
export async function lockVisit(tx, id, { doctorStaffId = null } = {}) {
  const mine = doctorStaffId === null ? Prisma.empty : Prisma.sql`AND doctor_staff_id = ${doctorStaffId}::uuid`;
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, version, patient_id::text AS "patientId",
           doctor_staff_id::text AS "doctorStaffId", service_date::text AS "serviceDate", payer_kind::text AS "payerKind",
           price_list_id::text AS "priceListId", type::text AS "encounterType",
           (SELECT c.departed_at IS NOT NULL FROM ed_case c WHERE c.encounter_id = encounter.id) AS "edDeparted"
      FROM encounter WHERE id = ${id}::uuid ${mine}
     FOR UPDATE`;
  return row ?? null;
}

/** Moves a locked visit to `status` (with the token or the reason), from `version`; the rows changed. */
export async function moveVisit(tx, { id, version, status, tokenNo, cancelReason, notSeenReason, notSeenById }) {
  const data = { status, version: { increment: 1 } };
  if (tokenNo !== undefined) data.tokenNo = tokenNo;
  if (cancelReason !== undefined) data.cancelReason = cancelReason;
  if (notSeenReason !== undefined) {
    data.notSeenReason = notSeenReason; // the database stamps not_seen_at
    data.notSeenById = notSeenById;
  }
  const { count } = await tx.encounter.updateMany({ where: { id, version }, data });
  return count;
}

/**
 * A patient's visits (and those of records merged into it) from `since`, newest
 * first, at most `limit`, as rows of VISIT_COLUMNS.
 */
export async function visitsOfPatient(db, { patientId, since, limit }) {
  return db.$queryRaw`
    SELECT ${VISIT_COLUMNS} ${VISIT_FROM}
     WHERE e.patient_id = ANY(patient_family_ids(${patientId}::uuid))
       AND e.service_date >= ${since}::date AND e.type = 'OPD'
     ORDER BY e.service_date DESC, e.created_at DESC, e.id DESC
     LIMIT ${limit}`;
}

/** The latest visit that was not cancelled, per department, at any time: [{ departmentId, departmentName, serviceDate, visitId }]. */
export async function lastVisitPerDepartment(db, patientId) {
  return db.$queryRaw`
    SELECT DISTINCT ON (e.department_id) e.department_id::text AS "departmentId", d.name AS "departmentName",
           e.service_date::text AS "serviceDate", e.id::text AS "visitId"
      FROM encounter e JOIN department d ON d.id = e.department_id
     WHERE e.patient_id = ANY(patient_family_ids(${patientId}::uuid))
       AND e.status <> 'CANCELLED' AND e.type = 'OPD'
     ORDER BY e.department_id, e.service_date DESC, e.created_at DESC, e.id DESC`;
}

/**
 * Visits left open (slice 9): REGISTERED, WAITING or IN_CONSULTATION with a service date before `today`, oldest day
 * first, then oldest created, keyset-paged by `after` { date, at, id }. No clinical data; feePaid: a receipt exists.
 */
export async function leftOpenVisits(db, { today, after, limit }) {
  const page = after === null ? Prisma.empty : Prisma.sql`AND (e.service_date, e.created_at, e.id) > (${after.date}::date, ${after.at}::timestamptz, ${after.id}::uuid)`;
  return db.$queryRaw`
    SELECT e.id::text AS id, e.version, e.service_date::text AS "serviceDate", e.status::text AS status, e.token_no AS "tokenNo",
           to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdText",
           p.id::text AS "patientId", p.full_name AS "patientName", p.uhid,
           st.full_name AS "doctorName", d.name AS "departmentName",
           EXISTS (SELECT 1 FROM receipt r WHERE r.encounter_id = e.id) AS "feePaid"
      FROM encounter e
      JOIN patient p ON p.id = e.patient_id
      JOIN department d ON d.id = e.department_id
      JOIN staff st ON st.id = e.doctor_staff_id
     WHERE e.service_date < ${today}::date AND e.status IN ('REGISTERED', 'WAITING', 'IN_CONSULTATION') AND e.type = 'OPD' ${page}
     ORDER BY e.service_date, e.created_at, e.id
     LIMIT ${limit}`;
}

/** Today's REGISTERED cash visits, oldest first, as rows of VISIT_COLUMNS. */
export async function registeredCashVisits(db, serviceDate, limit) {
  return db.$queryRaw`
    SELECT ${VISIT_COLUMNS} ${VISIT_FROM}
     WHERE e.service_date = ${serviceDate}::date AND e.status = 'REGISTERED' AND e.payer_kind = 'CASH' AND e.type = 'OPD'
     ORDER BY e.created_at, e.id
     LIMIT ${limit}`;
}

