// The scores, comments and complaint-times reports (slice 35, E6). Shapes: shared/src/contracts/feedback.js (the header lists the routes and the exact answers). Readers: quality.feedback.read sees every
// department; a head of department (quality.complaint.handle) only the own one, and naming another department is 404 (complaints.scope.js reportScopeOf: the one place). The numbers come from the shared
// rules: scoreStats and aspectStats (averages and shares to 1 decimal), doctorScoreShown (a doctor's score from 5 answers, FC16: exactly 5 is enough, 4 is not), responseRatePercent, and for the complaint times
// isComplaintOverdue, isRepliedOnTime, daysToReply and medianDaysToReply. The comments carry no patient, doctor or visit (FC18). Nothing here logs a comment or a name.
import {
  DOCTOR_MIN_ANSWERS,
  FEEDBACK_ASPECT_KEYS,
  FEEDBACK_ASPECT_LABELS,
  FEEDBACK_RANGE_DAYS,
  aspectStats,
  daysToReply,
  doctorScoreShown,
  feedbackAspectList,
  isComplaintOverdue,
  isRepliedOnTime,
  medianDaysToReply,
  responseRatePercent,
  scoreStats,
} from "@his/shared/feedback-rules";
import { problems } from "#platform/http/problem.js";
import { dbToday } from "./feedback.repo.js";
import { reportScopeOf, scopeSql } from "../complaints/complaints.scope.js";
import * as repo from "./feedback.reports.repo.js";

export const COMMENT_PAGE = 50;

const KEY = /^\d{4}-\d\d-\d\d$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const encodeCursor = (k, id) => Buffer.from(JSON.stringify({ k, id }), "utf8").toString("base64url");
function decodeCursor(cursor) {
  if (cursor === undefined || cursor === null) return null;
  try {
    const { k, id } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof k === "string" && typeof id === "string" && KEY.test(k) && UUID.test(id)) return { k, id };
  } catch {
    // fall through
  }
  throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
}

/** The scope of a report and the department it is limited to: 403 for a caller who reads no reports; 404 for a head naming another department. Returns { sql, departmentId }. */
async function reportScope(db, caller, requested) {
  const scope = await reportScopeOf(db, caller);
  if (scope.none) throw problems.forbidden();
  if (requested && !scope.all && scope.own !== requested) throw problems.notFound();
  return { sql: scopeSql(scope, "r.department_id"), sqlComplaint: scopeSql(scope, "c.department_id"), sqlDepartment: scopeSql(scope, "id"), sqlLink: scopeSql(scope, "k.department_id"), departmentId: requested ?? null };
}

/** GET /quality/feedback/lookups [quality.feedback.read, or quality.complaint.handle for the own department]. */
export async function lookups({ prisma, caller }) {
  const s = await reportScope(prisma, caller, null);
  return {
    departments: await repo.departmentsFor(prisma, s.sqlDepartment),
    aspects: { OPD_VISIT: feedbackAspectList("OPD_VISIT"), DISCHARGE: feedbackAspectList("DISCHARGE") },
    minCount: DOCTOR_MIN_ANSWERS,
    rangeDays: FEEDBACK_RANGE_DAYS,
  };
}

const expand = (rows, valueOf = (r) => r.overall) => rows.flatMap((r) => Array(r.n).fill(valueOf(r)));
const aspectsOf = (rows) =>
  FEEDBACK_ASPECT_KEYS.map((aspect) => ({ aspect, label: FEEDBACK_ASPECT_LABELS[aspect], ...aspectStats(expand(rows.filter((r) => r.aspect === aspect), (r) => r.score)) })).filter((a) => a.count > 0);
const rate = (made, answered) => ({ slipsMade: made, slipsAnswered: answered, responseRatePercent: responseRatePercent(made, answered) });
const groupBy = (rows, keyOf) => {
  const m = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
};

/** POST /quality/feedback/scores -> scoresAnswer. */
export async function scores({ prisma, caller, body }) {
  const s = await reportScope(prisma, caller, body.departmentId);
  const args = { scope: s.sql, from: body.from, to: body.to, departmentId: s.departmentId };
  const [overall, aspects, slips] = await Promise.all([repo.overallRows(prisma, args), repo.aspectRows(prisma, args), repo.slipRows(prisma, { ...args, scope: s.sqlLink })]);
  const names = new Map();
  for (const r of overall) names.set(r.departmentId, r.departmentName);
  for (const r of slips) names.set(r.departmentId, r.departmentName);
  const overallBy = groupBy(overall, (r) => r.departmentId);
  const aspectBy = groupBy(aspects, (r) => r.departmentId);
  const slipBy = new Map(slips.map((r) => [r.departmentId, r]));
  const departments = [...names]
    .map(([departmentId, departmentName]) => {
      const rows = overallBy.get(departmentId) ?? [];
      const aRows = aspectBy.get(departmentId) ?? [];
      const doctors = [...groupBy(rows.filter((r) => r.doctorId), (r) => r.doctorId)]
        .map(([staffId, dRows]) => {
          const count = dRows.reduce((a, r) => a + r.n, 0);
          const enough = doctorScoreShown(count);
          return {
            staffId,
            fullName: dRows[0].doctorName,
            count,
            enough,
            stats: enough ? scoreStats(expand(dRows)) : null,
            aspects: enough ? aspectsOf(aRows.filter((a) => a.doctorId === staffId)) : null,
          };
        })
        .sort((a, b) => a.fullName.localeCompare(b.fullName) || a.staffId.localeCompare(b.staffId));
      const slip = slipBy.get(departmentId) ?? { made: 0, answered: 0 };
      return {
        departmentId,
        departmentName,
        stats: scoreStats(expand(rows)),
        online: rows.filter((r) => r.channel === "ONLINE").reduce((a, r) => a + r.n, 0),
        paper: rows.filter((r) => r.channel === "PAPER").reduce((a, r) => a + r.n, 0),
        aspects: aspectsOf(aRows),
        ...rate(slip.made, slip.answered),
        doctors,
      };
    })
    .sort((a, b) => a.departmentName.localeCompare(b.departmentName) || a.departmentId.localeCompare(b.departmentId));
  const made = departments.reduce((a, d) => a + d.slipsMade, 0);
  const answered = departments.reduce((a, d) => a + d.slipsAnswered, 0);
  return { from: body.from, to: body.to, minCount: DOCTOR_MIN_ANSWERS, departments, totals: { ...scoreStats(expand(overall)), ...rate(made, answered) } };
}

/** POST /quality/feedback/comments -> commentsAnswer: only responses with a comment, newest first, no patient identity. */
export async function comments({ prisma, caller, body }) {
  const s = await reportScope(prisma, caller, body.departmentId);
  const rows = await repo.commentRows(prisma, { scope: s.sql, from: body.from, to: body.to, departmentId: s.departmentId, maxOverall: body.maxOverall ?? null, after: decodeCursor(body.cursor), limit: COMMENT_PAGE + 1 });
  const shown = rows.slice(0, COMMENT_PAGE);
  return { rows: shown, nextCursor: rows.length > COMMENT_PAGE ? encodeCursor(shown.at(-1).receivedOn, shown.at(-1).id) : null };
}

const timesOf = (rows, today) => {
  const replied = rows.filter((r) => r.repliedAt);
  return {
    received: rows.length,
    open: rows.filter((r) => r.status === "OPEN").length,
    overdue: rows.filter((r) => isComplaintOverdue(r, today)).length,
    repliedOnTime: replied.filter((r) => isRepliedOnTime(r.repliedAt, r.replyDueOn)).length,
    medianDaysToReply: medianDaysToReply(replied.map((r) => daysToReply(r.receivedOn, r.repliedAt))),
  };
};

/** POST /quality/feedback/complaints-report -> complaintsReportAnswer: complaints received in the range (not withdrawn), per department; open and overdue as of today (IST). */
export async function complaintsReport({ prisma, caller, body }) {
  const s = await reportScope(prisma, caller, null);
  const [rows, today] = await Promise.all([repo.complaintTimeRows(prisma, { scope: s.sqlComplaint, from: body.from, to: body.to, departmentId: null }), dbToday(prisma)]);
  const by = groupBy(rows, (r) => r.departmentId);
  const departments = [...by]
    .map(([departmentId, dRows]) => ({ departmentId, departmentName: dRows[0].departmentName, ...timesOf(dRows, today) }))
    .sort((a, b) => a.departmentName.localeCompare(b.departmentName) || a.departmentId.localeCompare(b.departmentId));
  return { from: body.from, to: body.to, departments, totals: timesOf(rows, today) };
}
