// Releases of copies (slice 26, E9): raw SQL. The patient search finds patients with ended stays; a release request, its stays and its states are written here. Nothing here
// reads the restricted medico-legal record: records_stay_medico_legal answers yes or no only. The guards (HIS34) are the backstop for every rule the service checks first.
import { Prisma } from "@prisma/client";

const likeOf = (text) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ---- The patient search for a new request: ended stays across the whole family of a record
/**
 * Patients (the record that stays, not a merged one) with at least one ended stay in their family, matched by UHID (exact) or name (words), in UHID order after `after` (a UHID).
 * Returns the patient rows; the stays are read by staysOfPatients.
 */
export function searchPatients(db, { text, after, limit }) {
  const upper = text.trim().toUpperCase();
  return db.$queryRaw`
    SELECT p.id::text AS id, p.uhid, p.full_name AS "fullName", p.sex::text AS sex, p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated",
           p.deceased_at IS NOT NULL AS deceased
      FROM patient p
     WHERE p.merged_into_id IS NULL AND (p.uhid = ${upper} OR p.full_name ILIKE ${likeOf(text.trim())} ESCAPE '\\')
       AND ${after === null ? Prisma.sql`true` : Prisma.sql`p.uhid > ${after}`}
       AND EXISTS (SELECT 1 FROM admission a LEFT JOIN admission_end e ON e.admission_id = a.id WHERE a.patient_id = ANY(patient_family_ids(p.id))
                   AND ((a.status = 'ENDED' AND e.kind IS NOT NULL) OR (a.status IN ('STARTED', 'ALLOTTED', 'IN_WARD') AND EXISTS (SELECT 1 FROM ins_case ic WHERE ic.admission_id = a.id AND ic.status <> 'CANCELLED'))))
     ORDER BY p.uhid LIMIT ${limit}`;
}

/** The ended stays of each patient's family (with what documents exist for each), newest end first. */
export function staysOfPatients(db, patientIds) {
  if (patientIds.length === 0) return [];
  return db.$queryRaw`
    SELECT p.id::text AS "patientId", a.id::text AS "admissionId", a.admission_no AS "ipNo", e.kind::text AS "endKind", e.ended_at AS "endedAt", d.id::text AS "departmentId", d.name AS "departmentName",
           records_stay_medico_legal(a.id) AS "medicoLegal",
           coalesce((SELECT v.status = 'SIGNED' FROM ip_discharge_summary_version v WHERE v.admission_id = a.id ORDER BY v.version_no DESC LIMIT 1), false) AS "summary",
           EXISTS (SELECT 1 FROM lab_result lr WHERE lr.encounter_id = a.encounter_id AND lr.status = 'RELEASED') AS "lab",
           EXISTS (SELECT 1 FROM rad_booking rb JOIN rad_report_version rv ON rv.booking_id = rb.id WHERE rb.encounter_id = a.encounter_id) AS "radiology",
           EXISTS (SELECT 1 FROM ot_booking b JOIN ot_case c ON c.booking_id = b.id JOIN ot_operation_note n ON n.case_id = c.id AND n.status = 'SIGNED' WHERE b.admission_id = a.id) AS "operation",
           EXISTS (SELECT 1 FROM ip_end_record r JOIN ip_death_certificate x ON x.end_record_id = r.id WHERE r.admission_id = a.id AND r.status IN ('RECORDED', 'ENDED')) AS "certificate",
           EXISTS (SELECT 1 FROM ip_end_record r JOIN ip_referral_detail x ON x.end_record_id = r.id WHERE r.admission_id = a.id AND r.status IN ('RECORDED', 'ENDED')) AS "referral",
           EXISTS (SELECT 1 FROM ip_end_record r JOIN ip_lama_detail x ON x.end_record_id = r.id WHERE r.admission_id = a.id AND r.status IN ('RECORDED', 'ENDED')) AS "lama"
      FROM patient p
      JOIN admission a ON a.patient_id = ANY(patient_family_ids(p.id))
      LEFT JOIN admission_end e ON e.admission_id = a.id JOIN department d ON d.id = a.department_id
     WHERE p.id = ANY(${patientIds}::uuid[])
       AND ((a.status = 'ENDED' AND e.kind IS NOT NULL) OR (a.status IN ('STARTED', 'ALLOTTED', 'IN_WARD') AND EXISTS (SELECT 1 FROM ins_case ic WHERE ic.admission_id = a.id AND ic.status <> 'CANCELLED')))
     ORDER BY e.ended_at DESC NULLS FIRST, a.id`;
}

// ---- A new request
export async function patientRow(db, id) {
  const [r] = await db.$queryRaw`
    SELECT p.id::text AS id, p.uhid, p.full_name AS "fullName", p.sex::text AS sex, p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated",
           p.merged_into_id::text AS "mergedIntoId", p.deceased_at IS NOT NULL AS deceased
      FROM patient p WHERE p.id = ${id}::uuid`;
  return r ?? null;
}

/** The stays of `admissionIds` that are ENDED (for an insurer's release: or still open, as the cashless claim runs before the end) and belong to the patient's family: { id, endKind, medicoLegal } (a stay not listed is not one). */
export function familyStays(db, { patientId, admissionIds, insurer = false }) {
  return db.$queryRaw`
    SELECT a.id::text AS id, e.kind::text AS "endKind", records_stay_medico_legal(a.id) AS "medicoLegal"
      FROM admission a LEFT JOIN admission_end e ON e.admission_id = a.id
     WHERE a.id = ANY(${admissionIds}::uuid[]) AND ((a.status = 'ENDED' AND e.kind IS NOT NULL) OR (${insurer}::boolean AND a.status IN ('STARTED', 'ALLOTTED', 'IN_WARD') AND EXISTS (SELECT 1 FROM ins_case ic WHERE ic.admission_id = a.id AND ic.status <> 'CANCELLED'))) AND a.patient_id = ANY(patient_family_ids(${patientId}::uuid))`;
}

export async function insertRelease(tx, r) {
  const [row] = await tx.$queryRaw`
    INSERT INTO record_release (number, patient_id, requester_kind, requester_name, relation, id_proof_type, id_proof_last4, purpose, legal_basis,
                                evidence_reference, evidence_date, evidence_authority, evidence_officer, needs_ms, requested_by_staff_id)
    VALUES (${r.number}, ${r.patientId}::uuid, ${r.requesterKind}, ${r.requesterName}, ${r.relation}, ${r.idProof?.type ?? null}, ${r.idProof?.last4 ?? null}, ${r.purpose}, ${r.legalBasis},
            ${r.evidence.reference}, ${r.evidence.date}::date, ${r.evidence.authority}, ${r.evidence.officer}, ${r.needsMs}, ${r.staffId}::uuid)
    RETURNING id::text AS id`;
  return row.id;
}
export function insertItem(tx, { releaseId, admissionId, documents }) {
  return tx.$executeRaw`INSERT INTO record_release_item (release_id, admission_id, documents) VALUES (${releaseId}::uuid, ${admissionId}::uuid, ${documents}::text[])`;
}
/** Attaches the approval request (once). Rows changed. */
export function attachApproval(tx, { id, approvalRequestId }) {
  return tx.$executeRaw`UPDATE record_release SET approval_request_id = ${approvalRequestId}::uuid, version = version + 1 WHERE id = ${id}::uuid AND approval_request_id IS NULL AND status = 'REQUESTED'`;
}

// ---- Reading
const RELEASE_SELECT = Prisma.sql`
  r.id::text AS id, r.number, r.status, r.origin, r.version, r.requester_kind AS "requesterKind", r.requester_name AS "requesterName", r.relation, r.id_proof_type AS "idProofType",
  r.id_proof_last4 AS "idProofLast4", r.purpose, r.legal_basis AS "legalBasis", r.evidence_reference AS "evidenceReference", r.evidence_date::text AS "evidenceDate",
  r.evidence_authority AS "evidenceAuthority", r.evidence_officer AS "evidenceOfficer", r.needs_ms AS "needsMs", r.requested_by_staff_id::text AS "requestedById", rb.full_name AS "requestedByName",
  r.created_at AS "requestedAt", r.approval_request_id::text AS "approvalRequestId", r.decided_by_staff_id::text AS "decidedById", db.full_name AS "decidedByName", r.decided_at AS "decidedAt",
  r.decision_note AS "decisionNote", r.cancelled_by_staff_id::text AS "cancelledById", cb.full_name AS "cancelledByName", r.cancelled_at AS "cancelledAt", r.cancel_reason AS "cancelReason",
  r.released_by_staff_id::text AS "releasedById", lb.full_name AS "releasedByName", r.released_at AS "releasedAt", r.release_mode AS "releaseMode", r.release_copies AS "releaseCopies",
  r.received_by AS "receivedBy", r.received_id_type AS "receivedIdType", r.received_id_last4 AS "receivedIdLast4",
  to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdKey",
  p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated"`;
const RELEASE_FROM = Prisma.sql`
  FROM record_release r JOIN patient p ON p.id = r.patient_id JOIN staff rb ON rb.id = r.requested_by_staff_id
  LEFT JOIN staff db ON db.id = r.decided_by_staff_id LEFT JOIN staff cb ON cb.id = r.cancelled_by_staff_id LEFT JOIN staff lb ON lb.id = r.released_by_staff_id`;

export async function releaseRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${RELEASE_SELECT} ${RELEASE_FROM} WHERE r.id = ${id}::uuid`;
  return r ?? null;
}

/** The release locked FOR UPDATE: { id, status, version, needsMs, requestedById, approvalRequestId, idProofType, idProofLast4 } or null. */
export async function lockRelease(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.status, r.version, r.needs_ms AS "needsMs", r.requested_by_staff_id::text AS "requestedById", r.approval_request_id::text AS "approvalRequestId",
           r.id_proof_type AS "idProofType", r.id_proof_last4 AS "idProofLast4"
      FROM record_release r WHERE r.id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

export function itemsOf(db, releaseIds) {
  if (releaseIds.length === 0) return [];
  return db.$queryRaw`
    SELECT i.release_id::text AS "releaseId", a.id::text AS "admissionId", a.admission_no AS "ipNo", e.kind::text AS "endKind", e.ended_at AS "endedAt", i.documents,
           records_stay_medico_legal(a.id) AS "medicoLegal"
      FROM record_release_item i JOIN admission a ON a.id = i.admission_id LEFT JOIN admission_end e ON e.admission_id = a.id
     WHERE i.release_id = ANY(${releaseIds}::uuid[]) ORDER BY e.ended_at NULLS LAST, a.id`;
}

/** Locks (shared) the patients of a release's stays, so a merge or its reversal in progress finishes before the family check (merges lock patients by id too). */
export async function lockItemPatients(tx, releaseId) {
  await tx.$queryRaw`SELECT p.id FROM patient p WHERE p.id IN (SELECT a.patient_id FROM record_release_item i JOIN admission a ON a.id = i.admission_id WHERE i.release_id = ${releaseId}::uuid) ORDER BY p.id FOR SHARE`;
}

/** Whether every stay of the release is still of the release patient's family (a merge reversed since the request makes a stay another person's). */
export async function allItemsInFamily(db, releaseId) {
  const [r] = await db.$queryRaw`
    SELECT NOT EXISTS (SELECT 1 FROM record_release_item i JOIN admission a ON a.id = i.admission_id JOIN record_release r ON r.id = i.release_id
                        WHERE r.id = ${releaseId}::uuid AND NOT (a.patient_id = ANY(patient_family_ids(r.patient_id)))) AS ok`;
  return r.ok === true;
}

/** The stays of one release whose medico-legal flag is set now (the approval checks again at decision time). */
export async function anyMedicoLegalNow(db, releaseId) {
  const [r] = await db.$queryRaw`SELECT coalesce(bool_or(records_stay_medico_legal(i.admission_id)), false) AS yes FROM record_release_item i WHERE i.release_id = ${releaseId}::uuid`;
  return r.yes === true;
}

/** The release log page: filters and a keyset (newest first). */
export function searchReleases(db, { statuses, patientText, requesterKind, requestedFrom, requestedTo, after, limit }) {
  const text = patientText ? patientText.trim() : null;
  return db.$queryRaw`
    SELECT ${RELEASE_SELECT} ${RELEASE_FROM}
     WHERE ${statuses ? Prisma.sql`r.status = ANY(${statuses}::text[])` : Prisma.sql`true`}
       AND ${text ? Prisma.sql`(p.uhid = ${text.toUpperCase()} OR p.full_name ILIKE ${likeOf(text)} ESCAPE '\\')` : Prisma.sql`true`}
       AND ${requesterKind ? Prisma.sql`r.requester_kind = ${requesterKind}` : Prisma.sql`true`}
       AND ${requestedFrom ? Prisma.sql`(r.created_at AT TIME ZONE 'Asia/Kolkata')::date >= ${requestedFrom}::date` : Prisma.sql`true`}
       AND ${requestedTo ? Prisma.sql`(r.created_at AT TIME ZONE 'Asia/Kolkata')::date <= ${requestedTo}::date` : Prisma.sql`true`}
       AND ${after ? Prisma.sql`(r.created_at, r.id) < (${after.key}::timestamptz, ${after.id}::uuid)` : Prisma.sql`true`}
     ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit}`;
}

// ---- The states
function moved(n) {
  return n === 1;
}
/** APPROVED, by the approver (the guard checks the approval and who decided). */
export async function setApproved(tx, { id, staffId, note }) {
  return moved(await tx.$executeRaw`UPDATE record_release SET status = 'APPROVED', decided_by_staff_id = ${staffId}::uuid, decision_note = ${note}, version = version + 1 WHERE id = ${id}::uuid AND status = 'REQUESTED'`);
}
export async function setRefused(tx, { id, staffId, note }) {
  return moved(await tx.$executeRaw`UPDATE record_release SET status = 'REFUSED', decided_by_staff_id = ${staffId}::uuid, decision_note = ${note}, version = version + 1 WHERE id = ${id}::uuid AND status = 'REQUESTED'`);
}
export async function setCancelled(tx, { id, staffId, reason }) {
  return moved(await tx.$executeRaw`UPDATE record_release SET status = 'CANCELLED', cancelled_by_staff_id = ${staffId}::uuid, cancel_reason = ${reason}, version = version + 1 WHERE id = ${id}::uuid AND status = 'REQUESTED'`);
}
export async function setReleased(tx, { id, version, staffId, mode, copies, receivedBy, receivedIdProof }) {
  return moved(await tx.$executeRaw`
    UPDATE record_release SET status = 'RELEASED', released_by_staff_id = ${staffId}::uuid, release_mode = ${mode}, release_copies = ${copies}, received_by = ${receivedBy},
           received_id_type = ${receivedIdProof?.type ?? null}, received_id_last4 = ${receivedIdProof?.last4 ?? null}, version = version + 1
     WHERE id = ${id}::uuid AND status = 'APPROVED' AND version = ${version}`);
}

export async function staffOfUser(db, userId) {
  const [r] = await db.$queryRaw`SELECT staff_id::text AS id FROM app_user WHERE id = ${userId}::uuid`;
  return r?.id ?? null;
}
