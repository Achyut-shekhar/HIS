// Death (slice 25, E6): raw SQL for the death detail, the certificate versions, the body handover, the registrar report and the void proposals. The guards (HIS33)
// are the backstop for every rule the service checks first. Times are instants; the dates are read as text (YYYY-MM-DD).

// ---- Inserts
export async function insertDeathDetail(tx, id, b) {
  const c = b.cause;
  await tx.$executeRaw`
    INSERT INTO ip_death_detail (end_record_id, resuscitation_attempted, resuscitation_note, cause_immediate, cause_immediate_interval, cause_b, cause_b_interval,
                                 cause_c, cause_c_interval, underlying_line, underlying_text, other_conditions, manner_of_death, medico_legal, medico_legal_auto, medico_legal_note)
    VALUES (${id}::uuid, ${b.resuscitationAttempted}, ${b.resuscitationNote}, ${c.immediate.text}, ${c.immediate.interval}, ${c.antecedentB?.text ?? null}, ${c.antecedentB?.interval ?? null},
            ${c.antecedentC?.text ?? null}, ${c.antecedentC?.interval ?? null}, 'A', ${c.immediate.text}, ${c.otherConditions}, ${c.mannerOfDeath}, ${b.medicoLegal}, false, ${b.medicoLegalNote})`;
}

/** A certificate version (the guard derives the underlying cause and stamps the time): version 1 copies the recorded cause, later ones are amendments. */
export async function insertCertificate(tx, { endRecordId, versionNo, cause, amendmentReason, staffId }) {
  const c = cause;
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_death_certificate (end_record_id, version_no, cause_immediate, cause_immediate_interval, cause_b, cause_b_interval, cause_c, cause_c_interval, underlying_line, underlying_text,
                                      other_conditions, manner_of_death, amendment_reason, signed_by_staff_id)
    VALUES (${endRecordId}::uuid, ${versionNo}, ${c.immediate.text}, ${c.immediate.interval ?? null}, ${c.antecedentB?.text ?? null}, ${c.antecedentB?.interval ?? null},
            ${c.antecedentC?.text ?? null}, ${c.antecedentC?.interval ?? null}, 'A', ${c.immediate.text}, ${c.otherConditions ?? null}, ${c.mannerOfDeath}, ${amendmentReason}, ${staffId}::uuid)
    RETURNING id::text AS id`;
  return r.id;
}

export async function insertHandover(tx, { endRecordId, h, staffId }) {
  const rel = h.handedTo === "RELATIVES";
  await tx.$executeRaw`
    INSERT INTO ip_body_handover (end_record_id, handed_to, handed_at, handed_by_staff_id, witness_staff_id, relative_name, relative_relation, id_proof_type, id_proof_last4, relative_phone,
                                  officer_name, officer_rank, badge_no, police_station, police_reference)
    VALUES (${endRecordId}::uuid, ${h.handedTo}, ${new Date(h.handedAt)}::timestamptz, ${staffId}::uuid, ${h.witnessStaffId}::uuid,
            ${rel ? h.relativeName : null}, ${rel ? h.relativeRelation : null}, ${rel ? h.idProofType : null}, ${rel ? h.idProofLast4 : null}, ${rel ? h.relativePhone : null},
            ${rel ? null : h.officerName}, ${rel ? null : h.officerRank}, ${rel ? null : h.badgeNo}, ${rel ? null : h.policeStation}, ${rel ? null : h.policeReference})`;
}

export async function insertRegistration(tx, { endRecordId, b, staffId }) {
  await tx.$executeRaw`
    INSERT INTO ip_death_registration (end_record_id, reported_on, registration_reference, certificate_copy_sent, recorded_by_staff_id)
    VALUES (${endRecordId}::uuid, ${b.reportedOn}::date, ${b.registrationReference}, ${b.certificateCopySent}, ${staffId}::uuid)`;
}

export async function insertVoidProposal(tx, { endRecordId, reason, staffId }) {
  const [r] = await tx.$queryRaw`INSERT INTO ip_death_void_proposal (end_record_id, reason, proposed_by_staff_id) VALUES (${endRecordId}::uuid, ${reason}, ${staffId}::uuid) RETURNING id::text AS id`;
  return r.id;
}

// ---- Updates of the detail (each set once; the guard checks who and when)
export function setRelativesInformed(tx, { endRecordId, b, informedById }) {
  return tx.$executeRaw`
    UPDATE ip_death_detail SET relatives_recorded_at = now(), relatives_informed_by_staff_id = ${informedById}::uuid, relatives_none_known = ${b.noRelativeKnown},
           relatives_name = ${b.name}, relatives_relation = ${b.relation}, relatives_phone = ${b.phone}, relatives_informed_at = ${b.informedAt ? new Date(b.informedAt) : null}::timestamptz,
           relatives_note = ${b.note}
     WHERE end_record_id = ${endRecordId}::uuid AND relatives_recorded_at IS NULL`;
}
export function setBodyLeft(tx, { endRecordId, leftAt, destination, staffId }) {
  return tx.$executeRaw`
    UPDATE ip_death_detail SET body_left_at = ${new Date(leftAt)}::timestamptz, body_destination = ${destination}, body_left_by_staff_id = ${staffId}::uuid
     WHERE end_record_id = ${endRecordId}::uuid AND body_left_at IS NULL`;
}
/** The void: RECORDED -> VOIDED on the approved proposal, by the decider (the guard reads the approval). */
export function voidRecord(tx, { id, version, staffId, reason, approvalRequestId }) {
  return tx.$executeRaw`
    UPDATE ip_end_record SET status = 'VOIDED', voided_by_staff_id = ${staffId}::uuid, void_reason = ${reason}, void_approval_request_id = ${approvalRequestId}::uuid, voided_at = now(), version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'RECORDED'`;
}

// ---- Reads
/** The death detail of an end record with the names it shows, or null. */
export async function deathOf(db, id) {
  const [r] = await db.$queryRaw`
    SELECT d.resuscitation_attempted AS "resuscitationAttempted", d.resuscitation_note AS "resuscitationNote",
           d.cause_immediate AS "causeImmediate", d.cause_immediate_interval AS "causeImmediateInterval", d.cause_b AS "causeB", d.cause_b_interval AS "causeBInterval",
           d.cause_c AS "causeC", d.cause_c_interval AS "causeCInterval", d.underlying_line AS "underlyingLine", d.underlying_text AS "underlyingText", d.other_conditions AS "otherConditions",
           d.manner_of_death AS "mannerOfDeath", d.medico_legal AS "medicoLegal", d.medico_legal_auto AS "medicoLegalAuto", d.medico_legal_note AS "medicoLegalNote",
           d.relatives_recorded_at AS "relativesRecordedAt", d.relatives_informed_by_staff_id::text AS "relativesInformedById", ri.full_name AS "relativesInformedByName",
           d.relatives_none_known AS "relativesNoneKnown", d.relatives_name AS "relativesName", d.relatives_relation AS "relativesRelation", d.relatives_phone AS "relativesPhone",
           d.relatives_informed_at AS "relativesInformedAt", d.relatives_note AS "relativesNote",
           d.body_left_at AS "bodyLeftAt", d.body_destination AS "bodyDestination", d.body_left_by_staff_id::text AS "bodyLeftById", bl.full_name AS "bodyLeftByName"
      FROM ip_death_detail d LEFT JOIN staff ri ON ri.id = d.relatives_informed_by_staff_id LEFT JOIN staff bl ON bl.id = d.body_left_by_staff_id
     WHERE d.end_record_id = ${id}::uuid`;
  return r ?? null;
}

/** The certificate versions, newest first, with who signed. */
export function certificatesOf(db, id) {
  return db.$queryRaw`
    SELECT c.id::text AS id, c.version_no AS "versionNo", c.cause_immediate AS "causeImmediate", c.cause_immediate_interval AS "causeImmediateInterval", c.cause_b AS "causeB",
           c.cause_b_interval AS "causeBInterval", c.cause_c AS "causeC", c.cause_c_interval AS "causeCInterval", c.underlying_line AS "underlyingLine", c.underlying_text AS "underlyingText",
           c.other_conditions AS "otherConditions", c.manner_of_death AS "mannerOfDeath", c.amendment_reason AS "amendmentReason", c.signed_at AS "signedAt",
           c.signed_by_staff_id::text AS "signedById", s.full_name AS "signedByName"
      FROM ip_death_certificate c JOIN staff s ON s.id = c.signed_by_staff_id WHERE c.end_record_id = ${id}::uuid ORDER BY c.version_no DESC`;
}

export async function handoverOf(db, id) {
  const [r] = await db.$queryRaw`
    SELECT h.handed_to AS "handedTo", h.handed_at AS "handedAt", h.handed_by_staff_id::text AS "handedById", hb.full_name AS "handedByName",
           h.witness_staff_id::text AS "witnessId", w.full_name AS "witnessName", h.relative_name AS "relativeName", h.relative_relation AS "relativeRelation",
           h.id_proof_type AS "idProofType", h.id_proof_last4 AS "idProofLast4", h.relative_phone AS "relativePhone", h.officer_name AS "officerName", h.officer_rank AS "officerRank",
           h.badge_no AS "badgeNo", h.police_station AS "policeStation", h.police_reference AS "policeReference"
      FROM ip_body_handover h JOIN staff hb ON hb.id = h.handed_by_staff_id JOIN staff w ON w.id = h.witness_staff_id WHERE h.end_record_id = ${id}::uuid`;
  return r ?? null;
}

export async function registrationOf(db, id) {
  const [r] = await db.$queryRaw`
    SELECT g.reported_on::text AS "reportedOn", g.registration_reference AS "reference", g.certificate_copy_sent AS "certificateCopySent", g.recorded_at AS "recordedAt",
           g.recorded_by_staff_id::text AS "recordedById", s.full_name AS "recordedByName"
      FROM ip_death_registration g JOIN staff s ON s.id = g.recorded_by_staff_id WHERE g.end_record_id = ${id}::uuid`;
  return r ?? null;
}

/** The latest SIGNED summary version of the admission (the death summary): its id, or null. */
export async function signedSummaryId(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT v.id::text AS id FROM ip_discharge_summary_version v WHERE v.admission_id = ${admissionId}::uuid AND v.status = 'SIGNED' ORDER BY v.version_no DESC LIMIT 1`;
  return r?.id ?? null;
}

/** The latest void proposal of the record with its approval's status: { proposalId, approvalRequestId, status } or null. */
export async function latestVoidProposal(db, endRecordId) {
  const [r] = await db.$queryRaw`
    SELECT p.id::text AS "proposalId", a.id::text AS "approvalRequestId", a.status::text AS status
      FROM ip_death_void_proposal p JOIN approval_request a ON a.kind = 'inpatient.death_void' AND a.subject_id = p.id
     WHERE p.end_record_id = ${endRecordId}::uuid ORDER BY p.created_at DESC, p.id DESC LIMIT 1`;
  return r ?? null;
}

/** The pending void proposal of the record (its approval waits), or null. */
export async function pendingVoidProposal(db, endRecordId) {
  const [r] = await db.$queryRaw`
    SELECT p.id::text AS "proposalId", a.id::text AS "approvalRequestId"
      FROM ip_death_void_proposal p JOIN approval_request a ON a.kind = 'inpatient.death_void' AND a.subject_id = p.id AND a.status = 'PENDING'
     WHERE p.end_record_id = ${endRecordId}::uuid LIMIT 1`;
  return r ?? null;
}

export async function proposalById(db, id) {
  const [r] = await db.$queryRaw`
    SELECT p.id::text AS id, p.end_record_id::text AS "endRecordId", p.reason, p.proposed_by_staff_id::text AS "proposedById", s.full_name AS "proposedByName", p.created_at AS "proposedAt"
      FROM ip_death_void_proposal p JOIN staff s ON s.id = p.proposed_by_staff_id WHERE p.id = ${id}::uuid`;
  return r ?? null;
}

// ---- Who may (the database's own functions)
export async function doctorMay(db, { admissionId, userId, permission }) {
  const [r] = await db.$queryRaw`SELECT ip_death_doctor_may(${admissionId}::uuid, ${userId}::uuid, ${permission}) AS ok`;
  return r?.ok === true;
}
export async function nurseMay(db, { admissionId, userId }) {
  const [r] = await db.$queryRaw`SELECT ip_death_nurse_may(${admissionId}::uuid, ${userId}::uuid) AS ok`;
  return r?.ok === true;
}
export async function admissionIsMlc(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT ip_admission_is_mlc(${admissionId}::uuid) AS yes`;
  return r?.yes === true;
}

/** The record with the facts the void apply and the proposal read: { id, admissionId, patientId, kind, status, version, eventAt, recordedById, recordedByName, admissionNo, bodyLeftAt, uhid, patientName }. */
export async function voidFacts(db, endRecordId) {
  const [r] = await db.$queryRaw`
    SELECT r.id::text AS id, r.admission_id::text AS "admissionId", r.patient_id::text AS "patientId", r.kind, r.status, r.version, r.event_at AS "eventAt", r.recorded_at AS "recordedAt",
           r.recorded_by_staff_id::text AS "recordedById", rb.full_name AS "recordedByName", a.admission_no AS "admissionNo", d.body_left_at AS "bodyLeftAt", p.uhid, p.full_name AS "patientName"
      FROM ip_end_record r JOIN admission a ON a.id = r.admission_id JOIN patient p ON p.id = r.patient_id JOIN staff rb ON rb.id = r.recorded_by_staff_id
      LEFT JOIN ip_death_detail d ON d.end_record_id = r.id WHERE r.id = ${endRecordId}::uuid`;
  return r ?? null;
}

/** The staff id of an app user. */
export async function staffOfUser(db, userId) {
  const [r] = await db.$queryRaw`SELECT staff_id::text AS id FROM app_user WHERE id = ${userId}::uuid`;
  return r?.id ?? null;
}

/** The hospital-wide holder rule of the database for the registrar report (the medical records officer). */
export async function registrarMay(db, userId) {
  const [r] = await db.$queryRaw`SELECT ipd_pharmacist_may(${userId}::uuid, 'inpatient.death.registrar') AS ok`;
  return r?.ok === true;
}
