// The SQL of the scores, comments and complaint-times reports (slice 35, E6). It only groups and filters; the numbers (averages, shares, the doctor minimum, overdue, replied on time, the median) are worked out in
// feedback.reports.service.js with the shared rules (shared/src/feedback-rules.js), so SQL and rules cannot disagree. Who may see which department is complaints.scope.js (reportScopeOf, scopeSql).
// Nothing here returns a patient, a doctor's id with a visit, a token or a UHID.
import { Prisma } from "@prisma/client";

const D = (col) => Prisma.raw(`to_char(${col}, 'YYYY-MM-DD')`);

/** The departments the caller may filter by: every active one, or the one id. */
export const departmentsFor = (db, scope) => db.$queryRaw`SELECT id::text AS id, name FROM department WHERE active AND ${scope} ORDER BY name, id`;

const inRange = (from, to) => Prisma.sql`r.received_on BETWEEN ${from}::date AND ${to}::date`;
const onlyDepartment = (id) => (id ? Prisma.sql`AND r.department_id = ${id}::uuid` : Prisma.empty);

/** Overall scores as a histogram per department, doctor and channel: { departmentId, departmentName, doctorId, doctorName, channel, overall, n }. */
export function overallRows(db, { scope, from, to, departmentId }) {
  return db.$queryRaw`
    SELECT r.department_id::text AS "departmentId", d.name AS "departmentName", r.doctor_staff_id::text AS "doctorId", s.full_name AS "doctorName", r.channel, r.overall::int AS overall, count(*)::int AS n
      FROM qa_feedback_response r JOIN department d ON d.id = r.department_id LEFT JOIN staff s ON s.id = r.doctor_staff_id
     WHERE ${inRange(from, to)} AND ${scope} ${onlyDepartment(departmentId)}
     GROUP BY 1, 2, 3, 4, 5, 6`;
}

/** Aspect scores as a histogram per department, doctor and aspect: { departmentId, doctorId, aspect, score, n } (an unanswered aspect is not a row). */
export function aspectRows(db, { scope, from, to, departmentId }) {
  return db.$queryRaw`
    SELECT r.department_id::text AS "departmentId", r.doctor_staff_id::text AS "doctorId", a.aspect, a.score::int AS score, count(*)::int AS n
      FROM qa_feedback_response r
     CROSS JOIN LATERAL (VALUES ('doctorCare', r.doctor_care), ('waitingTime', r.waiting_time), ('frontDesk', r.front_desk), ('cleanliness', r.cleanliness),
                                ('nursingCare', r.nursing_care), ('food', r.food), ('billingDischarge', r.billing_discharge)) AS a(aspect, score)
     WHERE ${inRange(from, to)} AND ${scope} ${onlyDepartment(departmentId)} AND a.score IS NOT NULL
     GROUP BY 1, 2, 3, 4`;
}

/**
 * Slips per department: made = links made in the range (the hospital date of the time made) that were not replaced by a reprint (a reprint voids the earlier link, which is the same slip);
 * answered = those the patient used, or whose form was answered on paper instead (PAPER_ENTERED).
 */
export function slipRows(db, { scope, from, to, departmentId }) {
  const dept = departmentId ? Prisma.sql`AND k.department_id = ${departmentId}::uuid` : Prisma.empty;
  return db.$queryRaw`
    SELECT k.department_id::text AS "departmentId", d.name AS "departmentName", count(*)::int AS made,
           count(*) FILTER (WHERE k.status = 'USED' OR k.void_reason = 'PAPER_ENTERED')::int AS answered
      FROM qa_feedback_link k JOIN department d ON d.id = k.department_id
     WHERE public.hospital_date(k.made_at) BETWEEN ${from}::date AND ${to}::date AND k.void_reason IS DISTINCT FROM 'REPRINTED' AND ${scope} ${dept}
     GROUP BY 1, 2`;
}

/** The comments, newest first, keyed by (received date, id). No patient, doctor or visit. */
export function commentRows(db, { scope, from, to, departmentId, maxOverall, after, limit }) {
  const parts = [inRange(from, to), scope, Prisma.sql`r.comment IS NOT NULL`];
  if (departmentId) parts.push(Prisma.sql`r.department_id = ${departmentId}::uuid`);
  if (maxOverall) parts.push(Prisma.sql`r.overall <= ${maxOverall}::int`);
  if (after) parts.push(Prisma.sql`(r.received_on, r.id) < (${after.k}::date, ${after.id}::uuid)`);
  return db.$queryRaw`
    SELECT r.id::text AS id, r.department_id::text AS "departmentId", d.name AS "departmentName", ${D("r.received_on")} AS "receivedOn", r.overall::int AS overall, r.channel, r.kind, r.comment
      FROM qa_feedback_response r JOIN department d ON d.id = r.department_id
     WHERE ${Prisma.join(parts, " AND ")} ORDER BY r.received_on DESC, r.id DESC LIMIT ${limit}::int`;
}

/** The complaints received in the range that were not withdrawn, in their current department: what the times report counts. */
export function complaintTimeRows(db, { scope, from, to, departmentId }) {
  const dept = departmentId ? Prisma.sql`AND c.department_id = ${departmentId}::uuid` : Prisma.empty;
  return db.$queryRaw`
    SELECT c.department_id::text AS "departmentId", d.name AS "departmentName", c.status, ${D("c.received_on")} AS "receivedOn", ${D("c.reply_due_on")} AS "replyDueOn", c.replied_at AS "repliedAt"
      FROM qa_complaint c JOIN department d ON d.id = c.department_id
     WHERE c.received_on BETWEEN ${from}::date AND ${to}::date AND c.status <> 'WITHDRAWN' AND ${scope} ${dept}`;
}
