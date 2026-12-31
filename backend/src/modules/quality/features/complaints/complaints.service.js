// Complaints (slice 35, E5): recording one, the lists and the view per viewer, and every step of the machine. Shapes: shared/src/contracts/complaints.js (the header lists the routes).
// The refusals come from the shared rules (complaintRefusal, dueDateProblem, paperDateProblem, replyDueOn), checked here first; the database (HIS43) refuses the same as a backstop. WHO MAY SEE WHAT is
// complaints.scope.js, used by every path here: a complaint outside the caller's scope, or an unknown id, is 404 on every route (never 403), so a head of department learns nothing of another department.
// The hospital date every rule here uses is the DATABASE's (dbToday), as the guards judge by it. Lock order: the complaint row FOR UPDATE, then the alert; the number counter is taken after the checks
// of a record (it is held to commit). The patient's phone is in a view only when the patient wanted contact. Nothing here logs a text, a name or a UHID.
import { ALERT_KINDS } from "@his/shared/alert-rules";
import { financialYearLabel } from "@his/shared/dates";
import {
  COMPLAINT_LIMITS,
  COMPLAINT_OUTCOME_LABELS,
  COMPLAINT_OUTCOMES,
  COMPLAINT_CATEGORIES,
  COMPLAINT_CATEGORY_LABELS,
  COMPLAINT_SOURCES,
  COMPLAINT_SOURCE_LABELS,
  RECORDABLE_RECEIVED_VIA,
  COMPLAINT_RECEIVED_VIA_LABELS,
  REPLY_DUE_DAYS,
  REPLY_DUE_MAX_DAYS,
  REPLY_METHOD_LABELS,
  REPLY_METHODS,
  complaintDaysOverdue,
  complaintRefusal,
  complaintYouCan,
  dueDateProblem,
  isComplaintOverdue,
  paperDateProblem,
  replyDueOn,
} from "@his/shared/feedback-rules";
import { PROBLEM } from "@his/shared/problems";
import { cancelAlerts, raiseAlert, settleAlerts } from "#platform/alerts/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/series.js";
import { patientIdByUhid } from "#modules/patients/index.js";
import * as repo from "./complaints.repo.js";
import { alertTitle } from "./complaints.job.js";
import { HANDLE, MANAGE, READ, canRecord, isHeadOf, isManager, requireReader, scopeOf, scopeSql, sees } from "./complaints.scope.js";

export const RECORD_SCOPE = "quality.complaint_record";
export const NOTE_SCOPE = "quality.complaint_note";
export const COMPLAINT_NUMBER_SERIES = "quality.complaint";
export const PAGE = 30;

const validation = (field, message) => problems.validation([{ field, message }]);
const notFound = () => problems.notFound();
const stale = () => new HttpProblem(409, PROBLEM.CONFLICT, "Someone changed this since you opened it: reload and try again");
const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const person = (id, name) => (id ? { staffId: id, fullName: name } : null);

/** The staff id of the session; 403 no_staff_record when the login has none (the staff id is never taken from a request). */
export function ownStaffId(caller) {
  if (!caller.staffId) throw new HttpProblem(403, PROBLEM.NO_STAFF_RECORD, "This login is not linked to a staff record");
  return caller.staffId;
}

// ---- Cursors: base64url of { k, id }; the key is a hospital date this server made.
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
  throw validation("cursor", "Not a valid page");
}

// ---- Refusals as problems
function refusalProblem(refusal) {
  switch (refusal) {
    case "NOT_OPEN":
      return new HttpProblem(409, PROBLEM.COMPLAINT_NOT_OPEN, "This complaint is closed or withdrawn, so it no longer changes");
    case "REPLY_FIRST":
      return new HttpProblem(409, PROBLEM.COMPLAINT_REPLY_FIRST, "Reply to the patient before closing this complaint");
    case "WRONG_STATE":
      return new HttpProblem(409, PROBLEM.COMPLAINT_WRONG_STATE, "This complaint has moved on: reload it");
    default:
      return problems.forbidden();
  }
}

// ---- The complaint as each viewer sees it, built in ONE place (the read, every step's answer)
const rowShape = (r, today) => {
  const overdue = isComplaintOverdue({ status: r.status, replyDueOn: r.replyDueOn }, today);
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    source: r.source,
    receivedVia: r.receivedVia,
    category: r.category,
    department: { id: r.departmentId, name: r.departmentName },
    receivedOn: r.receivedOn,
    replyDueOn: r.replyDueOn,
    overdue,
    daysOverdue: overdue ? complaintDaysOverdue(r.replyDueOn, today) : 0,
  };
};

/** The ctx the shared rules read for this caller and this complaint (the caller is known to see it). */
const ctxOf = (caller, scope, row) => ({
  status: row.status,
  wantsContact: row.wantsContact,
  isManager: isManager(caller),
  isHead: isHeadOf(scope, row.departmentId),
  canRead: sees(scope, row.departmentId),
});

/** Returns the view for `caller`, or null when the complaint does not exist or the caller's scope does not reach it. */
async function viewOf(db, caller, scope, id, today) {
  const r = await repo.viewRow(db, id);
  if (r === null || !sees(scope, r.departmentId)) return null;
  const events = await repo.eventsOf(db, id);
  const base = rowShape(r, today);
  // FC-P1: a recorder who may not read patients names a patient by UHID; the answer then shows the name, never the registered mobile number (that would make recording a lookup).
  const ownLookup = r.source === "RECORDED" && r.recordedById === caller.staffId && caller.perms?.get("patients.patient.read")?.all !== true;
  const patient = r.patientId ? { id: r.patientId, uhid: r.patientUhid, fullName: r.patientName, ...(r.wantsContact && !ownLookup ? { phone: r.patientPhone ?? null } : {}) } : null;
  const view = {
    ...base,
    version: r.version,
    text: r.text,
    wantsContact: r.wantsContact,
    response: r.responseChannel ? { overall: r.responseOverall, channel: r.responseChannel, receivedOn: r.responseReceivedOn } : null,
    patient,
    ...(r.wantsContact && r.contactNumber ? { contactNumber: r.contactNumber } : {}),
    visit: r.encounterId ? { kind: "OPD_VISIT", encounterId: r.encounterId } : r.admissionId ? { kind: "DISCHARGE", admissionId: r.admissionId } : null,
    reply: r.repliedAt ? { method: r.replyMethod, text: r.replyText, repliedAt: iso(r.repliedAt), repliedBy: person(r.repliedById, r.repliedByName) } : null,
    close: r.closedAt ? { outcome: r.outcome, note: r.closeNote, closedAt: iso(r.closedAt), closedBy: person(r.closedById, r.closedByName) } : null,
    withdrawnReason: r.withdrawnReason,
    timeline: events.map((e) => ({ id: e.id, kind: e.kind, at: iso(e.at), by: person(e.byId, e.byName), note: e.note })),
    youCan: complaintYouCan(ctxOf(caller, scope, r)),
  };
  return { view, showsPatient: patient !== null };
}

const answer = async (tx, caller, scope, id) => {
  const got = await viewOf(tx, caller, scope, id, await repo.dbToday(tx));
  if (got === null) throw notFound();
  if (got.showsPatient) await recordAccess(tx, "qa_complaint", id);
  return { complaint: got.view };
};

// ---- Reads
const labelled = (values, labels) => values.map((value) => ({ value, label: labels[value] }));

/** GET /quality/complaints/lookups [quality.complaint.record, .read, .manage or .handle]. */
export async function lookups({ prisma, caller }) {
  const may = canRecord(caller) || [READ, MANAGE, HANDLE].some((c) => caller.perms?.has(c));
  if (!may) throw problems.forbidden();
  return {
    categories: labelled(COMPLAINT_CATEGORIES, COMPLAINT_CATEGORY_LABELS),
    sources: labelled(COMPLAINT_SOURCES, COMPLAINT_SOURCE_LABELS),
    receivedVia: labelled(RECORDABLE_RECEIVED_VIA, COMPLAINT_RECEIVED_VIA_LABELS),
    replyMethods: labelled(REPLY_METHODS, REPLY_METHOD_LABELS),
    outcomes: labelled(COMPLAINT_OUTCOMES, COMPLAINT_OUTCOME_LABELS),
    departments: await repo.activeDepartments(prisma),
    limits: {
      textMin: COMPLAINT_LIMITS.textMin,
      textMax: COMPLAINT_LIMITS.textMax,
      replyMin: COMPLAINT_LIMITS.replyMin,
      replyMax: COMPLAINT_LIMITS.replyMax,
      noteMin: COMPLAINT_LIMITS.noteMin,
      noteMax: COMPLAINT_LIMITS.noteMax,
      closeNoteMin: COMPLAINT_LIMITS.closeNoteMin,
      closeNoteMax: COMPLAINT_LIMITS.closeNoteMax,
    },
    replyDueDays: REPLY_DUE_DAYS,
    replyDueMaxDays: REPLY_DUE_MAX_DAYS,
  };
}

/** POST /quality/complaints/search [quality.complaint.read, or .handle for the own department] -> { rows, nextCursor }. Nothing outside the scope is ever returned. */
export async function search({ prisma, caller, body }) {
  const scope = await scopeOf(prisma, caller);
  requireReader(scope);
  const { cursor, ...f } = body;
  const rows = await repo.searchRows(prisma, { scope: scopeSql(scope, "c.department_id"), f, after: decodeCursor(cursor), limit: PAGE + 1 });
  const today = await repo.dbToday(prisma);
  const shown = rows.slice(0, PAGE);
  return {
    rows: shown.map((r) => ({ ...rowShape(r, today), wantsContact: r.wantsContact, patient: r.patientUhid ? { uhid: r.patientUhid, fullName: r.patientName } : null })),
    nextCursor: rows.length > PAGE ? encodeCursor(shown.at(-1).receivedOn, shown.at(-1).id) : null,
  };
}

/** GET /quality/complaints/counts [login] -> { open, overdue } for the caller's scope (nulls for a caller who reads none). */
export async function counts({ prisma, caller }) {
  const scope = await scopeOf(prisma, caller);
  if (scope.none) return { open: null, overdue: null };
  return repo.counts(prisma, scopeSql(scope, "c.department_id"));
}

/** GET /quality/complaints/:id [reader] -> { complaint }. 404 outside the scope. Writes an ACCESS row when a patient is in the view. */
export async function getComplaint({ prisma, ctx, caller, id }) {
  return withTx(prisma, ctx, async (tx) => {
    const scope = await scopeOf(tx, caller);
    requireReader(scope);
    const got = await viewOf(tx, caller, scope, id, await repo.dbToday(tx));
    if (got === null) throw notFound();
    if (got.showsPatient) await recordAccess(tx, "qa_complaint", id);
    return { complaint: got.view };
  });
}

// ---- Record
/**
 * POST /quality/complaints (Idempotency-Key) [quality.complaint.record] -> { replayed, status: 201, complaint }. The answer never carries the patient. 422 for an unknown department, visit or UHID (the
 * same message for a mistyped UHID and an unknown one), a visit of another patient than the UHID, and a received date in the future or over 30 days back. The alert is raised in this transaction.
 */
export async function record({ prisma, ctx, caller, idem, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await repo.lockTimeout(tx);
      const today = await repo.dbToday(tx);
      const dept = await repo.activeDepartment(tx, body.departmentId);
      if (!dept) throw validation("departmentId", "Choose the department");
      const receivedOn = body.receivedOn ?? today;
      const dateProblem = paperDateProblem(today, receivedOn);
      if (dateProblem !== null) throw new HttpProblem(422, PROBLEM.FEEDBACK_DATE_NOT_ALLOWED, "The date received is not allowed", { reason: dateProblem });
      let patientId = null;
      if (body.uhid !== null && body.uhid !== undefined) {
        patientId = await patientIdByUhid(tx, body.uhid);
        if (patientId === null) throw validation("uhid", "Check the UHID");
      }
      let encounterId = null;
      let admissionId = null;
      if (body.source) {
        const src = await repo.sourceOf(tx, body.source);
        if (!src) throw validation("source", "Choose a visit or stay that exists");
        if (patientId !== null && patientId !== src.patientId) throw validation("source", "This visit or stay is not this patient's");
        patientId = src.patientId;
        encounterId = body.source.kind === "OPD_VISIT" ? body.source.encounterId : null;
        admissionId = body.source.kind === "DISCHARGE" ? body.source.admissionId : null;
      }
      // The counter is taken after the checks (its row lock is held to commit).
      const label = financialYearLabel(today);
      const n = await nextInSeries(tx, { series: COMPLAINT_NUMBER_SERIES, period: label });
      const number = `CP-${label}-${String(n).padStart(6, "0")}`;
      const id = await repo.insertRecorded(tx, {
        number,
        receivedVia: body.receivedVia,
        departmentId: dept.id,
        patientId,
        encounterId,
        admissionId,
        category: body.category,
        text: body.text,
        wantsContact: body.wantsContact,
        contactNumber: body.contactNumber ?? null,
        recordedByStaffId: staffId,
        receivedOn,
        replyDueOn: replyDueOn(receivedOn),
      });
      await repo.insertEvent(tx, { complaintId: id, kind: "RECEIVED", byStaffId: staffId });
      await raiseAlert(tx, { kind: "quality.complaint", sourceKind: ALERT_KINDS["quality.complaint"].sourceKind, sourceId: id, title: alertTitle(number, dept.name), departmentId: dept.id, now });
      await repo.insertEvent(tx, { complaintId: id, kind: "ALERT_RAISED", byStaffId: staffId });
      return { status: 201, resourceId: id };
    });
    const r = await repo.viewRow(tx, out.resourceId);
    return {
      replayed: out.replayed,
      status: out.status,
      complaint: { id: r.id, number: r.number, status: r.status, receivedOn: r.receivedOn, replyDueOn: r.replyDueOn, department: { id: r.departmentId, name: r.departmentName } },
    };
  });
}

// ---- Steps
/** Locks the complaint and finds the caller's standing; 404 when it does not exist or is outside the scope. Returns { row, scope }. */
async function lockAndStand(tx, caller, id) {
  const scope = await scopeOf(tx, caller);
  requireReader(scope);
  await repo.lockTimeout(tx);
  const row = await repo.lockComplaint(tx, id);
  if (row === null || !sees(scope, row.departmentId)) throw notFound();
  return { row, scope };
}

function refuse(action, row, caller, scope) {
  const refusal = complaintRefusal(action, ctxOf(caller, scope, row));
  if (refusal !== null) throw refusalProblem(refusal);
}
const checkVersion = (row, version) => {
  if (row.version !== version) throw stale();
};

/** POST /quality/complaints/:id/reply [a head of the department, or manage]: OPEN -> REPLIED. */
export async function reply({ prisma, ctx, caller, id, body }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, scope } = await lockAndStand(tx, caller, id);
    refuse("REPLY", row, caller, scope);
    checkVersion(row, body.version);
    if ((await repo.reply(tx, { id, version: body.version, byId: staffId, method: body.method, text: body.text })) !== 1) throw stale();
    await repo.insertEvent(tx, { complaintId: id, kind: "REPLIED", byStaffId: staffId, note: REPLY_METHOD_LABELS[body.method] });
    return answer(tx, caller, scope, id);
  });
}

/** POST /quality/complaints/:id/close [a head of the department, or manage]: REPLIED -> CLOSED, or OPEN -> CLOSED when the patient did not want contact. Settles the alert. */
export async function close({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, scope } = await lockAndStand(tx, caller, id);
    refuse("CLOSE", row, caller, scope);
    checkVersion(row, body.version);
    if ((await repo.close(tx, { id, version: body.version, byId: staffId, outcome: body.outcome, note: body.note })) !== 1) throw stale();
    await repo.insertEvent(tx, { complaintId: id, kind: "CLOSED", byStaffId: staffId, note: COMPLAINT_OUTCOME_LABELS[body.outcome] });
    await settleAlerts(tx, { kind: "quality.complaint", sourceId: id, reason: "SOURCE_CLOSED", now });
    return answer(tx, caller, scope, id);
  });
}

/** POST /quality/complaints/:id/reassign [manage]: OPEN, to another department. Cancels the alert and raises a new one for the new department. */
export async function reassign({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, scope } = await lockAndStand(tx, caller, id);
    refuse("REASSIGN", row, caller, scope);
    checkVersion(row, body.version);
    const dept = await repo.activeDepartment(tx, body.departmentId);
    if (!dept) throw validation("departmentId", "Choose the department");
    if (dept.id === row.departmentId) throw validation("departmentId", "The complaint is in this department already");
    const from = await repo.departmentName(tx, row.departmentId);
    if ((await repo.reassign(tx, { id, version: body.version, departmentId: dept.id })) !== 1) throw stale();
    await repo.insertEvent(tx, { complaintId: id, kind: "REASSIGNED", byStaffId: staffId, note: `From ${from} to ${dept.name}. ${body.reason}`.slice(0, 1000) });
    await cancelAlerts(tx, { kind: "quality.complaint", sourceId: id, now });
    await raiseAlert(tx, { kind: "quality.complaint", sourceKind: ALERT_KINDS["quality.complaint"].sourceKind, sourceId: id, title: alertTitle(row.number, dept.name), departmentId: dept.id, now });
    await repo.insertEvent(tx, { complaintId: id, kind: "ALERT_RAISED", byStaffId: staffId });
    return answer(tx, caller, scope, id);
  });
}

/** POST /quality/complaints/:id/due-date [manage]: OPEN; from the day received to 30 days after it (422 complaint_due_not_allowed). */
export async function changeDueDate({ prisma, ctx, caller, id, body }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, scope } = await lockAndStand(tx, caller, id);
    refuse("DUE_DATE", row, caller, scope);
    checkVersion(row, body.version);
    const problem = dueDateProblem(row.receivedOn, body.replyDueOn);
    if (problem !== null) throw new HttpProblem(422, PROBLEM.COMPLAINT_DUE_NOT_ALLOWED, "That reply due date is not allowed", { reason: problem });
    if (body.replyDueOn === row.replyDueOn) throw validation("replyDueOn", "This is the due date already");
    if ((await repo.changeDue(tx, { id, version: body.version, dueOn: body.replyDueOn })) !== 1) throw stale();
    await repo.insertEvent(tx, { complaintId: id, kind: "DUE_CHANGED", byStaffId: staffId, note: `Due ${body.replyDueOn}. ${body.reason}`.slice(0, 1000) });
    return answer(tx, caller, scope, id);
  });
}

/** POST /quality/complaints/:id/withdraw [manage]: OPEN or REPLIED -> WITHDRAWN, with a reason. Settles the alert. */
export async function withdraw({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, scope } = await lockAndStand(tx, caller, id);
    refuse("WITHDRAW", row, caller, scope);
    checkVersion(row, body.version);
    if ((await repo.withdraw(tx, { id, version: body.version, byId: staffId, reason: body.reason })) !== 1) throw stale();
    await repo.insertEvent(tx, { complaintId: id, kind: "WITHDRAWN", byStaffId: staffId, note: body.reason });
    await settleAlerts(tx, { kind: "quality.complaint", sourceId: id, reason: "SOURCE_WITHDRAWN", now });
    return answer(tx, caller, scope, id);
  });
}

/** POST /quality/complaints/:id/notes (Idempotency-Key) [anyone who may read the complaint] -> { replayed, status: 201, complaint }. */
export async function addNote({ prisma, ctx, caller, idem, id, body }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      const { row, scope } = await lockAndStand(tx, caller, id);
      refuse("NOTE", row, caller, scope);
      await repo.insertEvent(tx, { complaintId: id, kind: "NOTE_ADDED", byStaffId: staffId, note: body.note });
      return { status: 201, resourceId: id };
    });
    const scope = await scopeOf(tx, caller);
    return { replayed: out.replayed, status: out.status, ...(await answer(tx, caller, scope, id)) };
  });
}
