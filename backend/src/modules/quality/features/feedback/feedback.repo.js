// The feedback slip and paper form SQL (slice 35, E2): raw SQL, as the incidents are. The guards (HIS43, migration feedback_complaints) are the backstop for every rule the service checks first.
// The token is never here: the caller hashes it (SHA-256) and only the hash reaches a statement. Nothing here decides who may see what: the service does (feedback.service.js).
export const LOCK_TIMEOUT = "5s";
export const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

/** The hospital date by the database's clock: the guards (HIS43) judge the slip window, the link's life and the form date by it, so the service decides by the same date. */
export async function dbToday(db) {
  const [r] = await db.$queryRaw`SELECT to_char(public.hospital_today(), 'YYYY-MM-DD') AS today`;
  return r.today;
}

/** The department's name by id (or null). */
export const departmentName = async (db, id) => (await db.$queryRaw`SELECT name FROM department WHERE id = ${id}::uuid`)[0]?.name ?? null;

/**
 * The visit or stay of a source, or null. An OPD visit: { kind, encounterId, status, patientId, departmentId, departmentName, doctorStaffId, serviceDate } (null for an emergency or
 * inpatient encounter: not a visit that gets a slip). A stay: { kind, admissionId, status, endKind (null while it has not ended), endedOn, ..., unitId } where `unitId` is the unit of the last
 * bed (a ward nurse's scope) and `endedOn` the hospital date the stay ended.
 */
export async function findSource(db, source) {
  if (source.kind === "OPD_VISIT") {
    const [r] = await db.$queryRaw`
      SELECT e.id::text AS "encounterId", e.status::text AS status, e.patient_id::text AS "patientId", e.department_id::text AS "departmentId", d.name AS "departmentName",
             e.doctor_staff_id::text AS "doctorStaffId", to_char(e.service_date, 'YYYY-MM-DD') AS "serviceDate"
        FROM encounter e JOIN department d ON d.id = e.department_id
       WHERE e.id = ${source.encounterId}::uuid AND e.type = 'OPD'`;
    return r ? { kind: "OPD_VISIT", ...r } : null;
  }
  const [r] = await db.$queryRaw`
    SELECT a.id::text AS "admissionId", a.status::text AS status, a.patient_id::text AS "patientId", a.department_id::text AS "departmentId", d.name AS "departmentName",
           a.consultant_staff_id::text AS "doctorStaffId", x.kind::text AS "endKind", to_char(public.hospital_date(x.ended_at), 'YYYY-MM-DD') AS "endedOn",
           (SELECT b.unit_id::text FROM bed_stay s JOIN bed b ON b.id = s.bed_id WHERE s.admission_id = a.id AND s.voided_at IS NULL ORDER BY s.started_at DESC LIMIT 1) AS "unitId"
      FROM admission a JOIN department d ON d.id = a.department_id LEFT JOIN admission_end x ON x.admission_id = a.id
     WHERE a.id = ${source.admissionId}::uuid`;
  return r ? { kind: "DISCHARGE", ...r } : null;
}

/** The response of a source as { id, channel, receivedOn }, or null. */
export async function responseOf(db, src) {
  const [r] =
    src.kind === "OPD_VISIT"
      ? await db.$queryRaw`SELECT id::text AS id, channel, to_char(received_on, 'YYYY-MM-DD') AS "receivedOn" FROM qa_feedback_response WHERE encounter_id = ${src.encounterId}::uuid`
      : await db.$queryRaw`SELECT id::text AS id, channel, to_char(received_on, 'YYYY-MM-DD') AS "receivedOn" FROM qa_feedback_response WHERE admission_id = ${src.admissionId}::uuid`;
  return r ?? null;
}

/** The OPEN link of a source as { id, expiresOn }, or null; `lock` takes it FOR UPDATE (waits up to the lock timeout), the link before anything else of the source. */
export async function openLinkOf(db, src, { lock = false } = {}) {
  const [r] =
    src.kind === "OPD_VISIT"
      ? lock
        ? await db.$queryRaw`SELECT id::text AS id, to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn" FROM qa_feedback_link WHERE encounter_id = ${src.encounterId}::uuid AND status = 'OPEN' FOR UPDATE`
        : await db.$queryRaw`SELECT id::text AS id, to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn" FROM qa_feedback_link WHERE encounter_id = ${src.encounterId}::uuid AND status = 'OPEN'`
      : lock
        ? await db.$queryRaw`SELECT id::text AS id, to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn" FROM qa_feedback_link WHERE admission_id = ${src.admissionId}::uuid AND status = 'OPEN' FOR UPDATE`
        : await db.$queryRaw`SELECT id::text AS id, to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn" FROM qa_feedback_link WHERE admission_id = ${src.admissionId}::uuid AND status = 'OPEN'`;
  return r ?? null;
}

/** Voids a link (REPRINTED or PAPER_ENTERED); the guard sets the time. */
export const voidLink = (tx, id, reason) => tx.$executeRaw`UPDATE qa_feedback_link SET status = 'VOID', void_reason = ${reason} WHERE id = ${id}::uuid AND status = 'OPEN'`;

/** Inserts a link by the SHA-256 of its token (a Buffer of 32 bytes). The guard sets the time made and checks the source. The id. */
export async function insertLink(tx, { tokenHash, src, expiresOn, madeByStaffId }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO qa_feedback_link (token_hash, kind, encounter_id, admission_id, patient_id, department_id, doctor_staff_id, service_date, expires_on, made_by_staff_id)
    VALUES (${tokenHash}, ${src.kind}, ${src.encounterId ?? null}::uuid, ${src.admissionId ?? null}::uuid, ${src.patientId}::uuid, ${src.departmentId}::uuid, ${src.doctorStaffId}::uuid,
            ${src.kind === "OPD_VISIT" ? src.serviceDate : src.endedOn}::date, ${expiresOn}::date, ${madeByStaffId}::uuid)
    RETURNING id::text AS id`;
  return r.id;
}

/** The link as the answer shows it: { id, expiresOn, serviceDate, kind, departmentName }, or null. */
export async function linkView(db, id) {
  const [r] = await db.$queryRaw`
    SELECT k.id::text AS id, to_char(k.expires_on, 'YYYY-MM-DD') AS "expiresOn", to_char(k.service_date, 'YYYY-MM-DD') AS "serviceDate", k.kind, d.name AS "departmentName"
      FROM qa_feedback_link k JOIN department d ON d.id = k.department_id WHERE k.id = ${id}::uuid`;
  return r ?? null;
}

/** Inserts a PAPER response. The id. */
export async function insertPaperResponse(tx, { src, answers, receivedOn }) {
  const a = answers.aspects ?? {};
  const [r] = await tx.$queryRaw`
    INSERT INTO qa_feedback_response (link_id, kind, encounter_id, admission_id, patient_id, department_id, doctor_staff_id, service_date, channel, overall,
                                      doctor_care, waiting_time, front_desk, cleanliness, nursing_care, food, billing_discharge, comment, wants_contact, received_on)
    VALUES (NULL, ${src.kind}, ${src.encounterId ?? null}::uuid, ${src.admissionId ?? null}::uuid, ${src.patientId}::uuid, ${src.departmentId}::uuid, ${src.doctorStaffId}::uuid,
            ${src.kind === "OPD_VISIT" ? src.serviceDate : src.endedOn}::date, 'PAPER', ${answers.overall}::smallint,
            ${a.doctorCare ?? null}::smallint, ${a.waitingTime ?? null}::smallint, ${a.frontDesk ?? null}::smallint, ${a.cleanliness ?? null}::smallint,
            ${a.nursingCare ?? null}::smallint, ${a.food ?? null}::smallint, ${a.billingDischarge ?? null}::smallint, ${answers.comment ?? null}, ${answers.wantsContact === true}, ${receivedOn}::date)
    RETURNING id::text AS id`;
  return r.id;
}

/** The complaint number of a response, or null. */
export async function complaintNumberOf(db, responseId) {
  const [r] = await db.$queryRaw`SELECT number FROM qa_complaint WHERE response_id = ${responseId}::uuid`;
  return r?.number ?? null;
}

/** Opens the complaint a paper response made (the guard checks it says what the response says). The id. */
export async function insertPaperComplaint(tx, { number, source, text, src, responseId, wantsContact, receivedOn, replyDueOn, recordedByStaffId }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO qa_complaint (number, source, received_via, department_id, patient_id, encounter_id, admission_id, response_id, category, text, wants_contact, recorded_by_staff_id, received_on, reply_due_on)
    VALUES (${number}, ${source}, 'PAPER_FORM', ${src.departmentId}::uuid, ${src.patientId}::uuid, ${src.encounterId ?? null}::uuid, ${src.admissionId ?? null}::uuid, ${responseId}::uuid, 'OTHER',
            ${text}, ${wantsContact}, ${recordedByStaffId}::uuid, ${receivedOn}::date, ${replyDueOn}::date)
    RETURNING id::text AS id`;
  return r.id;
}

export const insertComplaintEvent = (tx, { complaintId, kind, byStaffId, note = null }) =>
  tx.$executeRaw`INSERT INTO qa_complaint_event (complaint_id, kind, by_staff_id, note) VALUES (${complaintId}::uuid, ${kind}, ${byStaffId}::uuid, ${note})`;
