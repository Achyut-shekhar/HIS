// The other ways a stay ends (slice 25): raw SQL for the end records and their details. The guards (HIS33) are the backstop for every rule the services
// check first. A record's `version` is its row version: every write that changes it sends the one the screen read.
import { Prisma } from "@prisma/client";
import { ADMISSION_COLUMNS, ADMISSION_FROM } from "../../internal/views.js";

const RECORD_COLUMNS = Prisma.sql`
  r.id::text AS "endRecordId", r.kind, r.status AS "recordStatus", r.version AS "recordVersion", r.event_at AS "eventAt", r.recorded_at AS "recordedAt", r.ended_at AS "endedAt",
  r.balance_paise::text AS "balancePaise", r.dues_status AS "duesStatus", r.recorded_by_staff_id::text AS "recordedById", rb.full_name AS "recordedByName",
  r.withdrawn_at AS "withdrawnAt", r.withdrawn_by_staff_id::text AS "withdrawnById", wb.full_name AS "withdrawnByName", r.withdraw_reason AS "withdrawReason",
  ae.recorded_by_staff_id::text AS "endedById", es.full_name AS "endedByName",
  r.voided_at AS "voidedAt", r.voided_by_staff_id::text AS "voidedById", vb.full_name AS "voidedByName", r.void_reason AS "voidReason", r.void_approval_request_id::text AS "voidApprovalRequestId"`;
const RECORD_JOINS = Prisma.sql`
  JOIN ip_end_record r ON r.admission_id = a.id JOIN staff rb ON rb.id = r.recorded_by_staff_id
  LEFT JOIN staff wb ON wb.id = r.withdrawn_by_staff_id LEFT JOIN staff vb ON vb.id = r.voided_by_staff_id
  LEFT JOIN admission_end ae ON ae.end_record_id = r.id LEFT JOIN staff es ON es.id = ae.recorded_by_staff_id`;

/** An end record joined with its admission row (ADMISSION_COLUMNS, the patient and the bed) as the screens read it, or null. */
export async function endRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${ADMISSION_COLUMNS}, ${RECORD_COLUMNS} ${ADMISSION_FROM} ${RECORD_JOINS} WHERE r.id = ${id}::uuid`;
  return r ?? null;
}

/** The admission's live end record (RECORDED or ENDED) joined as endRow does, or null. */
export async function liveEndRow(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT ${ADMISSION_COLUMNS}, ${RECORD_COLUMNS} ${ADMISSION_FROM} ${RECORD_JOINS} WHERE a.id = ${admissionId}::uuid AND r.status IN ('RECORDED', 'ENDED')`;
  return r ?? null;
}

/** The id of the admission's live end record, or null. */
export async function liveRecordId(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM ip_end_record WHERE admission_id = ${admissionId}::uuid AND status IN ('RECORDED', 'ENDED')`;
  return r?.id ?? null;
}

/** The end record locked FOR UPDATE: { id, admissionId, kind, status, version, eventAt, recordedById }, or null. */
export async function lockRecord(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, admission_id::text AS "admissionId", kind, status, version, event_at AS "eventAt", recorded_by_staff_id::text AS "recordedById", patient_id::text AS "patientId"
      FROM ip_end_record WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** The admission an end record belongs to, or null. */
export async function admissionOfRecord(db, id) {
  const [r] = await db.$queryRaw`SELECT admission_id::text AS id FROM ip_end_record WHERE id = ${id}::uuid`;
  return r?.id ?? null;
}

// ---- Inserts (the database computes the balance and the dues status; they are never typed)
export async function insertRecord(tx, { admissionId, patientId, kind, eventAt, staffId }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_end_record (admission_id, patient_id, kind, event_at, recorded_by_staff_id, balance_paise, dues_status)
    VALUES (${admissionId}::uuid, ${patientId}::uuid, ${kind}, ${new Date(eventAt)}::timestamptz, ${staffId}::uuid, 0, 'SETTLED')
    RETURNING id::text AS id`;
  return r.id;
}

export async function insertLama(tx, id, b, counselledById) {
  await tx.$executeRaw`
    INSERT INTO ip_lama_detail (end_record_id, counselling_done, counselled_by_staff_id, risks_explained, reason_category, reason_text, form_signed_by, patient_unable_to_sign,
                                signer_name, signer_relation, patient_age_years, witness_staff_id, form_signed_at, paper_form_no)
    VALUES (${id}::uuid, ${b.counsellingDone}, ${counselledById}::uuid, ${b.risksExplained}, ${b.reasonCategory}, ${b.reasonText}, ${b.formSignedBy}, ${b.patientUnableToSign},
            ${b.signerName}, ${b.signerRelation}, 0, ${b.witnessStaffId}::uuid, ${new Date(b.formSignedAt)}::timestamptz, ${b.paperFormNo})`;
}

export async function insertReferral(tx, id, b) {
  await tx.$executeRaw`
    INSERT INTO ip_referral_detail (end_record_id, reason_category, reason_text, receiving_hospital, accepted_by_name, accepted_by_department, accepted_by_phone,
                                    acceptance_confirmed, acceptance_confirmed_at, summary_sent_via, transport, escort, condition)
    VALUES (${id}::uuid, ${b.reasonCategory}, ${b.reasonText}, ${b.receivingHospital}, ${b.acceptedByName}, ${b.acceptedByDepartment}, ${b.acceptedByPhone},
            ${b.acceptanceConfirmed}, ${b.acceptanceConfirmedAt ? new Date(b.acceptanceConfirmedAt) : null}::timestamptz, ${b.summarySentVia}, ${b.transport}, ${b.escort}, ${b.condition})`;
}

export async function insertAbscond(tx, id, b) {
  await tx.$executeRaw`
    INSERT INTO ip_abscond_detail (end_record_id, noticed_at, last_seen_at, search_done, ms_informed_at, relatives_informed, relative_name, relative_relation, relative_informed_at,
                                   security_informed, police_informed, police_station, police_reference, police_not_informed_reason)
    VALUES (${id}::uuid, ${new Date(b.noticedAt)}::timestamptz, ${new Date(b.lastSeenAt)}::timestamptz, ${b.searchDone}, ${new Date(b.msInformedAt)}::timestamptz, ${b.relativesInformed},
            ${b.relativeName}, ${b.relativeRelation}, ${b.relativeInformedAt ? new Date(b.relativeInformedAt) : null}::timestamptz, ${b.securityInformed}, ${b.policeInformed},
            ${b.policeStation}, ${b.policeReference}, ${b.policeNotInformedReason})`;
}

// ---- State moves (each from `version`; the rows changed)
export function markEnded(tx, { id, version }) {
  return tx.$executeRaw`UPDATE ip_end_record SET status = 'ENDED', version = version + 1 WHERE id = ${id}::uuid AND version = ${version} AND status = 'RECORDED'`;
}
export function markWithdrawn(tx, { id, version, staffId, reason }) {
  return tx.$executeRaw`
    UPDATE ip_end_record SET status = 'WITHDRAWN', withdrawn_by_staff_id = ${staffId}::uuid, withdraw_reason = ${reason}, withdrawn_at = now(), version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'RECORDED'`;
}
export function acknowledgeAbscond(tx, { id, staffId, note }) {
  return tx.$executeRaw`
    UPDATE ip_abscond_detail SET acknowledged_by_staff_id = ${staffId}::uuid, acknowledge_note = ${note}, acknowledged_at = now() WHERE end_record_id = ${id}::uuid AND acknowledged_at IS NULL`;
}

// ---- The details as the views read them
export async function lamaOf(db, id) {
  const [r] = await db.$queryRaw`
    SELECT d.counselling_done AS "counsellingDone", d.counselled_by_staff_id::text AS "counselledById", cb.full_name AS "counselledByName", d.risks_explained AS "risksExplained",
           d.reason_category AS "reasonCategory", d.reason_text AS "reasonText", d.form_signed_by AS "formSignedBy", d.patient_unable_to_sign AS "patientUnableToSign",
           d.signer_name AS "signerName", d.signer_relation AS "signerRelation", d.patient_age_years AS "patientAgeYears", d.witness_staff_id::text AS "witnessId",
           wi.full_name AS "witnessName", d.form_signed_at AS "formSignedAt", d.paper_form_no AS "paperFormNo"
      FROM ip_lama_detail d JOIN staff cb ON cb.id = d.counselled_by_staff_id JOIN staff wi ON wi.id = d.witness_staff_id WHERE d.end_record_id = ${id}::uuid`;
  return r ?? null;
}
export async function referralOf(db, id) {
  const [r] = await db.$queryRaw`
    SELECT reason_category AS "reasonCategory", reason_text AS "reasonText", receiving_hospital AS "receivingHospital", accepted_by_name AS "acceptedByName",
           accepted_by_department AS "acceptedByDepartment", accepted_by_phone AS "acceptedByPhone", acceptance_confirmed AS "acceptanceConfirmed",
           acceptance_confirmed_at AS "acceptanceConfirmedAt", summary_sent_via AS "summarySentVia", transport, escort, condition
      FROM ip_referral_detail WHERE end_record_id = ${id}::uuid`;
  return r ?? null;
}
export async function abscondOf(db, id) {
  const [r] = await db.$queryRaw`
    SELECT d.noticed_at AS "noticedAt", d.last_seen_at AS "lastSeenAt", d.search_done AS "searchDone", d.ms_informed_at AS "msInformedAt", d.relatives_informed AS "relativesInformed",
           d.relative_name AS "relativeName", d.relative_relation AS "relativeRelation", d.relative_informed_at AS "relativeInformedAt", d.security_informed AS "securityInformed",
           d.police_informed AS "policeInformed", d.police_station AS "policeStation", d.police_reference AS "policeReference", d.police_not_informed_reason AS "policeNotInformedReason",
           d.acknowledged_at AS "acknowledgedAt", d.acknowledged_by_staff_id::text AS "acknowledgedById", ab.full_name AS "acknowledgedByName", d.acknowledge_note AS "acknowledgeNote"
      FROM ip_abscond_detail d LEFT JOIN staff ab ON ab.id = d.acknowledged_by_staff_id WHERE d.end_record_id = ${id}::uuid`;
  return r ?? null;
}

// ---- Facts the views and the departure read
/** Whether the latest version of the admission's discharge summary is signed. */
export async function latestSummarySigned(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT coalesce((SELECT v.status = 'SIGNED' FROM ip_discharge_summary_version v WHERE v.admission_id = ${admissionId}::uuid ORDER BY v.version_no DESC LIMIT 1), false) AS ok`;
  return r.ok === true;
}

/** Whether a LAMA, referral or death end record is live (RECORDED): the summary may be signed without a live advice. */
export async function recordedEndNeedsSummary(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM ip_end_record WHERE admission_id = ${admissionId}::uuid AND status = 'RECORDED' AND kind IN ('LAMA', 'REFERRED', 'DEATH')) AS yes`;
  return r.yes === true;
}

/** Writes VOID on the admission's VALID gate pass (the stay ends another way). The rows changed (0 or 1). */
export function voidValidPass(tx, admissionId) {
  return tx.$executeRaw`UPDATE ip_gate_pass SET status = 'VOID', version = version + 1 WHERE admission_id = ${admissionId}::uuid AND status = 'VALID'`;
}

// ---- Orders that follow the end of the stay (SE5)
/**
 * The ORDERED lab and imaging items of the encounter that have not started (no sample collected or received, no study checked in, started or finished) and
 * carry no paid charge, locked FOR UPDATE: { id, version, bookingBooked }.
 */
export function pendingItemsLocked(tx, encounterId) {
  return tx.$queryRaw`
    SELECT i.id::text AS id, i.version
      FROM clinical_order_item i
     WHERE i.encounter_id = ${encounterId}::uuid AND i.status = 'ORDERED'
       AND NOT EXISTS (SELECT 1 FROM lab_sample_item x JOIN lab_sample s ON s.id = x.sample_id WHERE x.order_item_id = i.id AND s.status IN ('COLLECTED', 'RECEIVED'))
       AND NOT EXISTS (SELECT 1 FROM rad_booking b WHERE b.order_item_id = i.id AND b.status IN ('CHECKED_IN', 'STARTED', 'FINISHED'))
       AND NOT EXISTS (SELECT 1 FROM charge c JOIN receipt_allocation a ON a.charge_id = c.id WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = i.id AND c.entry_type = 'CHARGE')
     ORDER BY i.id FOR UPDATE OF i`;
}

/** The OT bookings of the admission that have no case yet (BOOKED or CONFIRMED), locked FOR UPDATE: { id, version }. */
export function pendingOtBookingsLocked(tx, admissionId) {
  return tx.$queryRaw`
    SELECT b.id::text AS id, b.version FROM ot_booking b
     WHERE b.admission_id = ${admissionId}::uuid AND b.status IN ('BOOKED', 'CONFIRMED') AND NOT EXISTS (SELECT 1 FROM ot_case c WHERE c.booking_id = b.id)
     ORDER BY b.id FOR UPDATE OF b`;
}

/** Whether the admission is a panel admission (dues are billed to the payer). */
export async function openTransferExists(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM transfer WHERE admission_id = ${admissionId}::uuid AND status IN ('REQUESTED', 'BED_HELD')) AS yes`;
  return r.yes === true;
}

/** The staff member (active or on notice) with this id: { id, fullName }, or null. */
export async function servingStaff(db, id) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, full_name AS "fullName" FROM staff WHERE id = ${id}::uuid AND status IN ('ACTIVE', 'NOTICE')`;
  return r ?? null;
}

/** ip_departure_may: whether the user may end the stay of the admission now (the nurse of the unit for a LAMA, a referral or a discharge; the recording nurse for an absconding). */
export async function departureMay(db, { admissionId, userId }) {
  const [r] = await db.$queryRaw`SELECT ip_departure_may(${admissionId}::uuid, ${userId}::uuid) AS ok`;
  return r?.ok === true;
}

/** The unit-scoped nurse rule of the database for a permission on the admission's open stay (a hospital-wide grant counts), or false. */
export async function nurseMay(db, { admissionId, userId, permission }) {
  const [r] = await db.$queryRaw`SELECT ipd_nurse_may(${admissionId}::uuid, ${userId}::uuid, ${permission}) AS ok`;
  return r?.ok === true;
}
/** The doctor rule of the database for a permission on the admission's encounter. */
export async function doctorMay(db, { admissionId, userId, permission }) {
  const [r] = await db.$queryRaw`SELECT ipd_doctor_may(a.encounter_id, ${userId}::uuid, ${permission}) AS ok FROM admission a WHERE a.id = ${admissionId}::uuid`;
  return r?.ok === true;
}
/** The hospital-wide holder rule of the database (the medical superintendent's acknowledgement). */
export async function wideMay(db, { userId, permission }) {
  const [r] = await db.$queryRaw`SELECT ipd_pharmacist_may(${userId}::uuid, ${permission}) AS ok`;
  return r?.ok === true;
}

/** The latest signed discharge summary version of the admission (as the referral letter prints it): { sections, frozen, versionNo, signedAt } or null. */
export async function latestSignedSummary(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT v.version_no AS "versionNo", v.sections, v.frozen, v.signed_at AS "signedAt", sb.full_name AS "signedByName", v.signed_by_staff_id::text AS "signedById"
      FROM ip_discharge_summary_version v LEFT JOIN staff sb ON sb.id = v.signed_by_staff_id
     WHERE v.admission_id = ${admissionId}::uuid AND v.status = 'SIGNED' ORDER BY v.version_no DESC LIMIT 1`;
  return r ?? null;
}

/** The admission's live discharge advice locked FOR UPDATE: { id, version }, or null. */
export async function liveAdviceLocked(tx, admissionId) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, version FROM ip_discharge_advice WHERE admission_id = ${admissionId}::uuid AND status = 'LIVE' FOR UPDATE`;
  return r ?? null;
}

/** The end of the stay for the other kinds: the admission_end row naming the end record (the guard checks who, which kind and what has happened). */
export async function insertAdmissionEnd(tx, { admissionId, patientId, kind, endRecordId, staffId }) {
  await tx.$executeRaw`
    INSERT INTO admission_end (admission_id, patient_id, kind, end_record_id, recorded_by_staff_id)
    VALUES (${admissionId}::uuid, ${patientId}::uuid, ${kind}::admission_end_kind, ${endRecordId}::uuid, ${staffId}::uuid)`;
}

/**
 * The live end records the Stay ends page may list (the ids and admission ids, newest first): recorded in the last `days` days, or recorded and not yet ended, or with a step that
 * the database can see is open (a death with no certificate, handover or registrar report; an absconding not acknowledged). The page then applies the shared rule (stayEndListed)
 * to each. At most `limit`.
 */
export function listableRecords(db, { days, limit }) {
  return db.$queryRaw`
    SELECT r.id::text AS id, r.admission_id::text AS "admissionId"
      FROM ip_end_record r
     WHERE r.status IN ('RECORDED', 'ENDED')
       AND (r.recorded_at >= now() - make_interval(days => ${days}::int) OR r.status = 'RECORDED'
            OR (r.kind = 'DEATH' AND (NOT EXISTS (SELECT 1 FROM ip_death_registration g WHERE g.end_record_id = r.id)
                                      OR NOT EXISTS (SELECT 1 FROM ip_death_certificate c WHERE c.end_record_id = r.id)
                                      OR NOT EXISTS (SELECT 1 FROM ip_body_handover h WHERE h.end_record_id = r.id)
                                      OR NOT coalesce((SELECT v.status = 'SIGNED' FROM ip_discharge_summary_version v WHERE v.admission_id = r.admission_id ORDER BY v.version_no DESC LIMIT 1), false)))
            OR (r.kind = 'ABSCONDED' AND EXISTS (SELECT 1 FROM ip_abscond_detail x WHERE x.end_record_id = r.id AND x.acknowledged_at IS NULL)))
     ORDER BY r.recorded_at DESC, r.id LIMIT ${limit}`;
}

/** Serving staff for the witness and counselled-by pickers: [{ staffId, fullName }] by name, at most `limit`. */
export function servingStaffList(db, limit, q = null) {
  if (q !== null) {
    const like = `${q.replace(/[\\%_]/g, "\\$&")}%`;
    return db.$queryRaw`SELECT id::text AS "staffId", full_name AS "fullName" FROM staff WHERE status IN ('ACTIVE', 'NOTICE') AND full_name ILIKE ${like} ORDER BY full_name, id LIMIT ${Math.min(limit, 50)}`;
  }
  return db.$queryRaw`SELECT id::text AS "staffId", full_name AS "fullName" FROM staff WHERE status IN ('ACTIVE', 'NOTICE') ORDER BY full_name, id LIMIT ${limit}`;
}
