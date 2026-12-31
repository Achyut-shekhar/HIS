// The complaints SQL (slice 35, E5): raw SQL, as the incidents are. The guards (HIS43, migration feedback_complaints) are the backstop for every rule the service checks first.
// The rules written once more in SQL here (a complaint is overdue when it is OPEN and its reply due date is before the hospital date: the due date itself is not overdue) mirror
// shared/src/feedback-rules.js (isComplaintOverdue), and complaints.test.js proves the two agree at the edges. Who may see what is complaints.scope.js, applied by the service and as scopeSql.
import { Prisma } from "@prisma/client";

export const LOCK_TIMEOUT = "5s";
export const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

const D = (col) => Prisma.raw(`to_char(${col}, 'YYYY-MM-DD')`);

/** The hospital date by the database's clock (the guards judge by it, so the service decides by the same date). */
export async function dbToday(db) {
  const [r] = await db.$queryRaw`SELECT to_char(public.hospital_today(), 'YYYY-MM-DD') AS today`;
  return r.today;
}

// ---- Lookups
export const activeDepartments = (db) => db.$queryRaw`SELECT id::text AS id, name FROM department WHERE active ORDER BY name, id`;
export const activeDepartment = async (db, id) => (await db.$queryRaw`SELECT id::text AS id, name FROM department WHERE id = ${id}::uuid AND active`)[0] ?? null;
export const departmentName = async (db, id) => (await db.$queryRaw`SELECT name FROM department WHERE id = ${id}::uuid`)[0]?.name ?? null;

/** The visit or stay a recorded complaint is about, or null: { patientId, departmentId }. */
export async function sourceOf(db, source) {
  const [r] =
    source.kind === "OPD_VISIT"
      ? await db.$queryRaw`SELECT patient_id::text AS "patientId", department_id::text AS "departmentId" FROM encounter WHERE id = ${source.encounterId}::uuid AND type = 'OPD'`
      : await db.$queryRaw`SELECT patient_id::text AS "patientId", department_id::text AS "departmentId" FROM admission WHERE id = ${source.admissionId}::uuid`;
  return r ?? null;
}

// ---- Writes
/** Inserts a complaint recorded by staff (the guard checks the recorder is the signed-in person). The id. */
export async function insertRecorded(tx, c) {
  const [r] = await tx.$queryRaw`
    INSERT INTO qa_complaint (number, source, received_via, department_id, patient_id, encounter_id, admission_id, response_id, category, text, wants_contact, contact_number, recorded_by_staff_id, received_on, reply_due_on)
    VALUES (${c.number}, 'RECORDED', ${c.receivedVia}, ${c.departmentId}::uuid, ${c.patientId}::uuid, ${c.encounterId}::uuid, ${c.admissionId}::uuid, NULL, ${c.category}, ${c.text}, ${c.wantsContact},
            ${c.contactNumber}, ${c.recordedByStaffId}::uuid, ${c.receivedOn}::date, ${c.replyDueOn}::date)
    RETURNING id::text AS id`;
  return r.id;
}

export const insertEvent = (tx, { complaintId, kind, byStaffId, note = null }) =>
  tx.$executeRaw`INSERT INTO qa_complaint_event (complaint_id, kind, by_staff_id, note) VALUES (${complaintId}::uuid, ${kind}, ${byStaffId}::uuid, ${note})`;

/** The complaint locked FOR UPDATE (waits up to the lock timeout), or null. */
export async function lockComplaint(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT c.id::text AS id, c.number, c.status, c.version, c.wants_contact AS "wantsContact", c.department_id::text AS "departmentId",
           to_char(c.received_on, 'YYYY-MM-DD') AS "receivedOn", to_char(c.reply_due_on, 'YYYY-MM-DD') AS "replyDueOn"
      FROM qa_complaint c WHERE c.id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** Each step returns the number of rows changed (0 when the version has moved). */
export const reply = (tx, { id, version, byId, method, text }) => tx.$executeRaw`
  UPDATE qa_complaint SET status = 'REPLIED', version = version + 1, replied_at = now(), replied_by_staff_id = ${byId}::uuid, reply_method = ${method}, reply_text = ${text}
   WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'OPEN'`;
export const close = (tx, { id, version, byId, outcome, note }) => tx.$executeRaw`
  UPDATE qa_complaint SET status = 'CLOSED', version = version + 1, closed_at = now(), closed_by_staff_id = ${byId}::uuid, outcome = ${outcome}, close_note = ${note}
   WHERE id = ${id}::uuid AND version = ${version}::int AND status IN ('OPEN', 'REPLIED')`;
export const reassign = (tx, { id, version, departmentId }) => tx.$executeRaw`
  UPDATE qa_complaint SET version = version + 1, department_id = ${departmentId}::uuid WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'OPEN'`;
export const changeDue = (tx, { id, version, dueOn }) => tx.$executeRaw`
  UPDATE qa_complaint SET version = version + 1, reply_due_on = ${dueOn}::date WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'OPEN'`;
export const withdraw = (tx, { id, version, byId, reason }) => tx.$executeRaw`
  UPDATE qa_complaint SET status = 'WITHDRAWN', version = version + 1, withdrawn_at = now(), withdrawn_by_staff_id = ${byId}::uuid, withdrawn_reason = ${reason}
   WHERE id = ${id}::uuid AND version = ${version}::int AND status IN ('OPEN', 'REPLIED')`;

// ---- Reads
const ROW = Prisma.sql`
  c.id::text AS id, c.number, c.status, c.source, c.received_via AS "receivedVia", c.category, c.department_id::text AS "departmentId", d.name AS "departmentName",
  ${D("c.received_on")} AS "receivedOn", ${D("c.reply_due_on")} AS "replyDueOn", c.wants_contact AS "wantsContact",
  p.uhid AS "patientUhid", p.full_name AS "patientName"`;
const FROM = Prisma.sql`FROM qa_complaint c JOIN department d ON d.id = c.department_id LEFT JOIN patient p ON p.id = c.patient_id`;

/** The tab as SQL (OVERDUE mirrors isComplaintOverdue: OPEN and the due date before the hospital date). */
export const tabSql = (tab) =>
  tab === "OVERDUE" ? Prisma.sql`c.status = 'OPEN' AND c.reply_due_on < public.hospital_today()` : Prisma.sql`c.status = ${tab}`;

/** A page of complaints, newest received first: the scope condition (complaints.scope.js scopeSql) and the filters are ANDed; the cursor is { k: received date, id }. */
export function searchRows(db, { scope, f, after, limit }) {
  const parts = [scope, tabSql(f.tab)];
  if (f.departmentId) parts.push(Prisma.sql`c.department_id = ${f.departmentId}::uuid`);
  if (f.category) parts.push(Prisma.sql`c.category = ${f.category}`);
  if (f.source) parts.push(Prisma.sql`c.source = ${f.source}`);
  if (f.from) parts.push(Prisma.sql`c.received_on BETWEEN ${f.from}::date AND ${f.to}::date`);
  if (after) parts.push(Prisma.sql`(c.received_on, c.id) < (${after.k}::date, ${after.id}::uuid)`);
  return db.$queryRaw`SELECT ${ROW} ${FROM} WHERE ${Prisma.join(parts, " AND ")} ORDER BY c.received_on DESC, c.id DESC LIMIT ${limit}::int`;
}

/** The menu numbers over the scope: { open, overdue }. */
export async function counts(db, scope) {
  const [r] = await db.$queryRaw`
    SELECT count(*) FILTER (WHERE c.status = 'OPEN')::int AS open,
           count(*) FILTER (WHERE c.status = 'OPEN' AND c.reply_due_on < public.hospital_today())::int AS overdue
      FROM qa_complaint c WHERE ${scope}`;
  return r;
}

/** One complaint, whole, or null. */
export async function viewRow(db, id) {
  const [r] = await db.$queryRaw`
    SELECT ${ROW}, c.version, c.text, c.contact_number AS "contactNumber", c.patient_id::text AS "patientId", p.mobile AS "patientPhone",
           c.encounter_id::text AS "encounterId", c.admission_id::text AS "admissionId", c.recorded_by_staff_id::text AS "recordedById",
           c.replied_at AS "repliedAt", c.replied_by_staff_id::text AS "repliedById", rb.full_name AS "repliedByName", c.reply_method AS "replyMethod", c.reply_text AS "replyText",
           c.closed_at AS "closedAt", c.closed_by_staff_id::text AS "closedById", cb.full_name AS "closedByName", c.outcome, c.close_note AS "closeNote", c.withdrawn_reason AS "withdrawnReason",
           r.overall AS "responseOverall", r.channel AS "responseChannel", ${D("r.received_on")} AS "responseReceivedOn"
      ${FROM}
      LEFT JOIN staff rb ON rb.id = c.replied_by_staff_id
      LEFT JOIN staff cb ON cb.id = c.closed_by_staff_id
      LEFT JOIN qa_feedback_response r ON r.id = c.response_id
     WHERE c.id = ${id}::uuid`;
  return r ?? null;
}

export function eventsOf(db, complaintId) {
  return db.$queryRaw`
    SELECT e.id::text AS id, e.kind, e.at, e.by_staff_id::text AS "byId", s.full_name AS "byName", e.note
      FROM qa_complaint_event e LEFT JOIN staff s ON s.id = e.by_staff_id WHERE e.complaint_id = ${complaintId}::uuid ORDER BY e.at, e.created_at, e.id`;
}

// ---- The intake job: complaints the patient page made have no alert yet.
/** OPEN complaints made through the patient page that have no ALERT_RAISED event, oldest first (candidates; each is locked and judged again in its own transaction). */
export function intakeCandidates(db, limit) {
  return db.$queryRaw`
    SELECT c.id::text AS id FROM qa_complaint c
     WHERE c.status = 'OPEN' AND c.received_via = 'ONLINE_FORM'
       AND NOT EXISTS (SELECT 1 FROM qa_complaint_event e WHERE e.complaint_id = c.id AND e.kind = 'ALERT_RAISED')
     ORDER BY c.created_at, c.id LIMIT ${limit}::int`;
}

/** The complaint locked FOR UPDATE SKIP LOCKED and judged again: still OPEN, still no ALERT_RAISED event. null when another transaction holds it, or it moved on. */
export async function lockForIntake(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT c.id::text AS id, c.number, c.department_id::text AS "departmentId", d.name AS "departmentName"
      FROM qa_complaint c JOIN department d ON d.id = c.department_id
     WHERE c.id = ${id}::uuid AND c.status = 'OPEN' AND c.received_via = 'ONLINE_FORM'
       AND NOT EXISTS (SELECT 1 FROM qa_complaint_event e WHERE e.complaint_id = c.id AND e.kind = 'ALERT_RAISED')
       FOR UPDATE OF c SKIP LOCKED`;
  return r ?? null;
}

/** Whether the complaint has its ALERT_RAISED event, read in a statement of its own after the lock (a run that committed in between is seen: READ COMMITTED takes a new snapshot per statement). */
export async function hasAlertEvent(tx, id) {
  const [r] = await tx.$queryRaw`SELECT EXISTS (SELECT 1 FROM qa_complaint_event WHERE complaint_id = ${id}::uuid AND kind = 'ALERT_RAISED') AS yes`;
  return r.yes === true;
}
