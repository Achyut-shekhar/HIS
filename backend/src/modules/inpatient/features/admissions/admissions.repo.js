// Admissions (tables admission, admission_estimate, admission_consent, wristband_print, nursing_assessment). The HIS23 guards are the
// backstop for every rule the service checks first.
import { Prisma } from "@prisma/client";
import { toDbDate } from "#platform/db/dates.js";
import { toDbPaise } from "#platform/db/money.js";
import { CURSOR_AT } from "../../internal/cursor.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM } from "../../internal/views.js";

/** The request locked FOR UPDATE with what an admission copies from it and from its source visit, or null. */
export async function lockRequest(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT q.id::text AS id, q.status::text AS status, q.patient_id::text AS "patientId", q.ward_type::text AS "wardType", q.urgency::text AS urgency,
           q.department_id::text AS "departmentId", q.consultant_staff_id::text AS "consultantId", q.source_encounter_id::text AS "sourceEncounterId",
           e.type::text AS "sourceType", e.payer_kind::text AS "payerKind", e.price_list_id::text AS "priceListId", e.panel_reference AS "panelReference"
      FROM admission_request q JOIN encounter e ON e.id = q.source_encounter_id WHERE q.id = ${id}::uuid FOR UPDATE OF q`;
  return row ?? null;
}

export async function patientStatus(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, status::text AS status FROM patient WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** Whether the patient (or a record merged into theirs) has an admission in progress. */
export async function hasLiveAdmission(db, patientId) {
  const [row] = await db.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM admission a WHERE a.patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND a.status NOT IN ('CANCELLED', 'ENDED')) AS yes`;
  return row.yes === true;
}

/** The id of the patient's (or a merged record's) admission in progress, or null. */
export async function liveAdmissionIdOfPatient(db, patientId) {
  const [row] = await db.$queryRaw`
    SELECT a.id::text AS id FROM admission a WHERE a.patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND a.status NOT IN ('CANCELLED', 'ENDED') ORDER BY a.started_at DESC LIMIT 1`;
  return row?.id ?? null;
}

export async function activeDepartment(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM department WHERE id = ${id}::uuid AND active`;
  return row ?? null;
}

export async function consultantServing(db, staffId, departmentId) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id FROM staff s WHERE s.id = ${staffId}::uuid AND s.department_id = ${departmentId}::uuid AND s.status IN ('ACTIVE', 'NOTICE')`;
  return row ?? null;
}

export async function activePanel(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM price_list WHERE id = ${id}::uuid AND payer_type <> 'CASH' AND active`;
  return row ?? null;
}

export async function cashListId(db) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM price_list WHERE payer_type = 'CASH'`;
  if (!row) throw new Error("The CASH price list is missing");
  return row.id;
}

/** The consultation service the inpatient encounter points at: the department's own, else any active consultation. */
export async function consultationServiceFor(db, departmentId) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id FROM billable_service s WHERE s.active AND s.category = 'CONSULTATION'
     ORDER BY (s.department_id = ${departmentId}::uuid) DESC NULLS LAST, s.code LIMIT 1`;
  return row?.id ?? null;
}

export async function visitNoTaken(db, visitNo) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM encounter WHERE visit_no = ${visitNo}) AS taken`;
  return row.taken === true;
}

/** The inpatient encounter (type IPD, WAITING, no token); its id. */
export async function insertEncounter(tx, v) {
  const row = await tx.encounter.create({
    data: {
      visitNo: v.visitNo,
      type: "IPD",
      status: "WAITING",
      patientId: v.patientId,
      departmentId: v.departmentId,
      doctorStaffId: v.consultantStaffId,
      consultationServiceId: v.serviceId,
      visitType: "NEW",
      payerKind: v.payerKind,
      priceListId: v.priceListId,
      panelReference: v.panelReference,
      serviceDate: toDbDate(v.serviceDate),
      tokenNo: null,
    },
    select: { id: true },
  });
  return row.id;
}

export async function insertAdmission(tx, a) {
  const row = await tx.admission.create({
    data: {
      admissionNo: a.admissionNo,
      admissionRequestId: a.requestId,
      patientId: a.patientId,
      encounterId: a.encounterId,
      departmentId: a.departmentId,
      consultantStaffId: a.consultantStaffId,
      priceListId: a.priceListId,
      payerKind: a.payerKind,
      panelReference: a.panelReference,
      isEmergency: a.isEmergency,
      requestedWardType: a.wardType,
      urgency: a.urgency,
    },
    select: { id: true },
  });
  return row.id;
}

// ---- Estimate
export async function bedClassService(db, code) {
  const [row] = await db.$queryRaw`
    SELECT c.service_id::text AS "serviceId", c.name FROM bed_class c WHERE c.code = ${code}::inpatient_ward_type AND c.active`;
  return row ?? null;
}

/** The active services among `ids`: Map id -> { id, category }. */
export async function activeServices(db, ids) {
  const rows = await db.$queryRaw`SELECT id::text AS id, category::text AS category FROM billable_service WHERE id = ANY(${ids}::uuid[]) AND active`;
  return new Map(rows.map((r) => [r.id, r]));
}

export async function nextEstimateNo(tx, admissionId) {
  const [row] = await tx.$queryRaw`SELECT coalesce(max(version_no), 0)::int + 1 AS n FROM admission_estimate WHERE admission_id = ${admissionId}::uuid`;
  return row.n;
}

export async function insertEstimate(tx, e) {
  const [row] = await tx.$queryRaw`
    INSERT INTO admission_estimate (admission_id, version_no, bed_class, expected_days, price_list_id, total_paise)
    VALUES (${e.admissionId}::uuid, ${e.versionNo}, ${e.bedClass}::inpatient_ward_type, ${e.expectedDays}, ${e.priceListId}::uuid, ${toDbPaise(e.totalPaise)})
    RETURNING id::text AS id`;
  for (const [i, l] of e.lines.entries()) {
    await tx.$executeRaw`
      INSERT INTO admission_estimate_line (estimate_id, line_no, service_id, kind, quantity, unit_price_paise, line_total_paise)
      VALUES (${row.id}::uuid, ${i + 1}, ${l.serviceId}::uuid, ${l.kind}, ${l.quantity},
              ${l.unitPricePaise === null ? null : toDbPaise(l.unitPricePaise)}, ${l.lineTotalPaise === null ? null : toDbPaise(l.lineTotalPaise)})`;
  }
  return row.id;
}

// ---- Consent
export async function liveConsent(db, admissionId) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM admission_consent WHERE admission_id = ${admissionId}::uuid AND kind = 'GENERAL' AND voided_at IS NULL`;
  return row ?? null;
}

export async function insertConsent(tx, c) {
  const [row] = await tx.$queryRaw`
    INSERT INTO admission_consent (admission_id, kind, form_no, signer_kind, signer_name, signer_relationship, signer_phone, language, signed_at)
    VALUES (${c.admissionId}::uuid, 'GENERAL', ${c.formNo}, ${c.signer.kind}, ${c.signer.name ?? null}, ${c.signer.relationship ?? null}, ${c.signer.phone ?? null},
            ${c.language}, ${c.signedAt}::timestamptz)
    RETURNING id::text AS id`;
  return row.id;
}

export async function lockConsent(tx, admissionId, consentId) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id, voided_at AS "voidedAt" FROM admission_consent WHERE id = ${consentId}::uuid AND admission_id = ${admissionId}::uuid FOR UPDATE`;
  return row ?? null;
}

export async function voidConsent(tx, consentId, reason) {
  const changed = await tx.$executeRaw`UPDATE admission_consent SET void_reason = ${reason} WHERE id = ${consentId}::uuid AND voided_at IS NULL`;
  if (changed !== 1) throw new Error("consent: the locked consent did not change");
}

// ---- Reservation, stay
export async function insertReservation(tx, { bedId, admissionId, classDifferenceReason = null }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO bed_reservation (bed_id, admission_id, class_difference_reason)
    VALUES (${bedId}::uuid, ${admissionId}::uuid, ${classDifferenceReason}) RETURNING id::text AS id`;
  return row.id;
}

export async function reservationRow(db, id) {
  const [row] = await db.$queryRaw`
    SELECT r.id::text AS id, r.bed_id::text AS "bedId", r.admission_id::text AS "admissionId", r.transfer_id::text AS "transferId",
           r.reserved_at AS "reservedAt", r.expires_at AS "expiresAt", r.released_at AS "releasedAt",
           b.id::text AS "bedId2", b.code AS "bedCode", u.id::text AS "bedUnitId", u.name AS "bedUnitName", c.code::text AS "bedClass", c.name AS "bedClassName"
      FROM bed_reservation r JOIN bed b ON b.id = r.bed_id JOIN unit u ON u.id = b.unit_id JOIN bed_class c ON c.id = b.bed_class_id WHERE r.id = ${id}::uuid`;
  return row ? { ...row, bedId: row.bedId2 } : null;
}

export async function openStay(db, admissionId) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id, s.bed_id::text AS "bedId" FROM bed_stay s WHERE s.admission_id = ${admissionId}::uuid AND s.ended_at IS NULL AND s.voided_at IS NULL`;
  return row ?? null;
}

export async function insertStay(tx, { admissionId, bedId, bedClassId, classDifferenceReason }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO bed_stay (admission_id, bed_id, bed_class_id, class_difference_reason)
    VALUES (${admissionId}::uuid, ${bedId}::uuid, ${bedClassId}::uuid, ${classDifferenceReason}) RETURNING id::text AS id`;
  return row.id;
}

export async function voidStay(tx, stayId, reason) {
  const changed = await tx.$executeRaw`UPDATE bed_stay SET void_reason = ${reason} WHERE id = ${stayId}::uuid AND ended_at IS NULL AND voided_at IS NULL`;
  if (changed !== 1) throw new Error("stay: the open stay did not change");
}

export async function liveReservationOf(tx, admissionId) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id, bed_id::text AS "bedId" FROM bed_reservation WHERE admission_id = ${admissionId}::uuid AND released_at IS NULL`;
  return row ?? null;
}

// ---- Wristband and assessment
export async function printCount(db, admissionId) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM wristband_print WHERE admission_id = ${admissionId}::uuid`;
  return row.n;
}

export async function insertPrint(tx, { admissionId, kind, reason }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO wristband_print (admission_id, kind, reason) VALUES (${admissionId}::uuid, ${kind}, ${reason})
    RETURNING id::text AS id`;
  const [p] = await tx.$queryRaw`
    SELECT w.id::text AS id, w.kind, w.printed_at AS "printedAt", w.reason, his_user_staff_id(w.created_by_id)::text AS "staffId", his_user_staff_name(w.created_by_id) AS "staffName"
      FROM wristband_print w WHERE w.id = ${row.id}::uuid`;
  return p;
}

export async function patientFacts(db, patientId) {
  const [row] = await db.$queryRaw`
    SELECT p.full_name AS "fullName", p.uhid, p.sex::text AS sex, p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated", p.is_unknown AS "isUnknown"
      FROM patient p WHERE p.id = ${patientId}::uuid`;
  return row;
}

export async function activeRanges(db, today) {
  const [setRow] = await db.$queryRaw`
    SELECT id::text AS id FROM vital_range_set WHERE effective_from <= ${today}::date
     ORDER BY effective_from DESC, CASE WHEN status = 'APPROVED' THEN 0 ELSE 1 END, version DESC LIMIT 1`;
  if (!setRow) return [];
  return db.$queryRaw`
    SELECT measure::text AS measure, age_min_years AS "ageMinYears", age_max_years AS "ageMaxYears", low_scaled AS "lowScaled", high_scaled AS "highScaled"
      FROM vital_range WHERE range_set_id = ${setRow.id}::uuid`;
}

export async function insertAssessment(tx, a) {
  const [row] = await tx.$queryRaw`
    INSERT INTO nursing_assessment (admission_id, version_no, temperature_tenths, pulse, bp_systolic, bp_diastolic, respiratory_rate, spo2, pain, flags,
                                    consciousness, mobility, fall_risk, pressure_risk, diet, diet_note, belongings, identity_checked, allergies_reviewed)
    VALUES (${a.admissionId}::uuid, 1, ${a.temperatureTenths}, ${a.pulse}, ${a.systolic}, ${a.diastolic}, ${a.respiratoryRate}, ${a.spo2}, ${a.pain},
            ${JSON.stringify(a.flags)}::jsonb, ${a.consciousness}, ${a.mobility}, ${a.fallRisk}, ${a.pressureRisk}, ${a.diet}, ${a.dietNote}, ${a.belongings},
            ${a.identityChecked}, ${a.allergiesReviewed})
    RETURNING id::text AS id`;
  return row.id;
}

export async function assessmentRow(db, id) {
  const [row] = await db.$queryRaw`
    SELECT n.id::text AS id, n.version_no AS "versionNo", n.temperature_tenths AS "temperatureTenths", n.pulse, n.bp_systolic AS systolic, n.bp_diastolic AS diastolic,
           n.respiratory_rate AS "respiratoryRate", n.spo2, n.pain, n.flags, n.consciousness, n.mobility, n.fall_risk AS "fallRisk", n.pressure_risk AS "pressureRisk",
           n.diet, n.diet_note AS "dietNote", n.belongings, n.identity_checked AS "identityChecked", n.allergies_reviewed AS "allergiesReviewed", n.created_at AS "recordedAt",
           his_user_staff_id(n.created_by_id)::text AS "staffId", his_user_staff_name(n.created_by_id) AS "staffName"
      FROM nursing_assessment n WHERE n.id = ${id}::uuid`;
  return row;
}

// ---- Search
/** Admissions newest first, as rows of ADMISSION_COLUMNS plus transfer status and cursor time; `scope` narrows (see service). */
export async function searchRows(db, { statuses, unitId, departmentId, text, cursor, units, departmentOnly, alsoUnits = null, limit }) {
  const filters = [Prisma.sql`TRUE`];
  if (statuses?.length) filters.push(Prisma.sql`a.status = ANY(${statuses}::admission_status[])`);
  if (unitId) filters.push(Prisma.sql`(sb.unit_id = ${unitId}::uuid OR hb.unit_id = ${unitId}::uuid)`);
  if (departmentId) filters.push(Prisma.sql`a.department_id = ${departmentId}::uuid`);
  if (departmentOnly && alsoUnits) filters.push(Prisma.sql`(a.department_id = ${departmentOnly}::uuid OR sb.unit_id = ANY(${alsoUnits}::uuid[]))`);
  else if (departmentOnly) filters.push(Prisma.sql`a.department_id = ${departmentOnly}::uuid`);
  if (units) filters.push(Prisma.sql`(sb.unit_id = ANY(${units}::uuid[]) OR hb.unit_id = ANY(${units}::uuid[]))`);
  if (text) {
    const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    filters.push(Prisma.sql`(a.admission_no = upper(${text}) OR p.uhid = upper(${text}) OR p.full_name ILIKE ${like})`);
  }
  if (cursor) filters.push(Prisma.sql`(a.started_at, a.id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`);
  return db.$queryRaw`
    SELECT ${ADMISSION_COLUMNS}, ${Prisma.raw(CURSOR_AT("a.started_at"))} AS "cursorAt",
           (SELECT t.status::text FROM transfer t WHERE t.admission_id = a.id AND t.status IN ('REQUESTED', 'BED_HELD')) AS "transferStatus"
      ${ADMISSION_FROM} WHERE ${Prisma.join(filters, " AND ")}
     ORDER BY a.started_at DESC, a.id DESC LIMIT ${limit}`;
}
