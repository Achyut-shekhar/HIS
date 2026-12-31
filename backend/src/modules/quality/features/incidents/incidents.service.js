// Incident reporting (slice 34, E2): report, the views and lists per viewer, and every step of the machine. Shapes: shared/src/contracts/incidents.js (the header lists the routes).
// The refusals come from the shared rules (incidentRefusal, actionRefusal), checked here first; the database (HIS42) refuses the same as a backstop. A guessed id, or an incident the caller has
// no part in, is 404 on every route, so the existence of an incident is told only to those who are part of it. Lock order: the incident row FOR UPDATE, then an action; the number counter is
// taken after the other writes of a report (it is held to commit) except that the serious-incident alert, whose title carries the number, is raised after it (a short insert, no contention).
// The reporter's name appears only in the FULL view (incidents.view.js); nothing here logs a description, a name or a patient.
import { ALERT_KINDS } from "@his/shared/alert-rules";
import { financialYearLabel, hospitalDate } from "@his/shared/dates";
import {
  CONTRIBUTING_FACTORS,
  CONTRIBUTING_FACTOR_LABELS,
  HARM_LABELS,
  HARM_LEVELS,
  INCIDENT_CATEGORIES,
  INCIDENT_CATEGORY_LABELS,
  INCIDENT_LIMITS,
  INCIDENT_NUMBER_SERIES,
  actionRefusal,
  daysOverdue,
  defaultInvestigationDue,
  dueDateProblem,
  incidentRefusal,
  incidentTimeProblem,
  isActionOverdue,
  isInvestigationOverdue,
  isSeriousHarm,
  isSeriousIncident,
  ownIncidentReason,
} from "@his/shared/incident-rules";
import { PROBLEM } from "@his/shared/problems";
import { raiseAlert, latestAlertOf } from "#platform/alerts/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/series.js";
import { patientIdByUhid } from "#modules/patients/index.js";
import * as repo from "./incidents.repo.js";
import { iso, mayManage, person, standing, viewById } from "./incidents.view.js";

export const READ_PERMISSION = "quality.incident.read";
export const MANAGE_PERMISSION = "quality.incident.manage";
export const REPORT_SCOPE = "quality.incident.report";
export const ACTION_SCOPE = "quality.incident.action";
export const NOTE_SCOPE = "quality.incident.note";
export const PAGE = 30;
export const PEOPLE_LIMIT = 500;

const validation = (field, message) => problems.validation([{ field, message }]);
const notFound = () => problems.notFound();
const stale = () => new HttpProblem(409, PROBLEM.CONFLICT, "Someone changed this since you opened it: reload and try again");

/** The staff id of the session; 403 no_staff_record when the login has none (the staff id is never taken from a request). */
export function ownStaffId(caller) {
  if (!caller.staffId) throw new HttpProblem(403, PROBLEM.NO_STAFF_RECORD, "This login is not linked to a staff record");
  return caller.staffId;
}

// ---- Cursors: base64url of { k, id }; the key is a hospital date or a microsecond instant this server made, and only one it made decodes.
const KEY = /^(\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d\.\d{6}Z)?)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const encodeCursor = (key, id) => Buffer.from(JSON.stringify({ k: key, id }), "utf8").toString("base64url");
function decodeCursor(cursor, { instant }) {
  if (cursor === undefined || cursor === null) return null;
  try {
    const { k, id } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof k === "string" && typeof id === "string" && KEY.test(k) && k.includes("T") === instant && UUID.test(id)) return { k, id };
  } catch {
    // fall through
  }
  throw validation("cursor", "Not a valid page");
}
const pageOf = (rows, makeCursor) => {
  const shown = rows.slice(0, PAGE);
  return { shown, nextCursor: rows.length > PAGE ? makeCursor(shown.at(-1)) : null };
};

// ---- Refusals as problems
function refusalProblem(refusal, ctx) {
  switch (refusal) {
    case "OWN_INCIDENT":
      return new HttpProblem(403, PROBLEM.OWN_INCIDENT, "You cannot do this to an incident you reported or investigated", { reason: ownIncidentReason(ctx) });
    case "INCIDENT_NOT_OPEN":
      return new HttpProblem(409, PROBLEM.INCIDENT_NOT_OPEN, "This incident is closed or declined, so it no longer changes");
    case "WRONG_STATE":
      return new HttpProblem(409, PROBLEM.INCIDENT_WRONG_STATE, "This incident has moved on: reload it");
    case "ACTIONS_OPEN":
      return new HttpProblem(409, PROBLEM.ACTIONS_OPEN, "Every action must be done or dropped before the incident is closed", { count: ctx.openActions });
    default:
      return problems.forbidden();
  }
}

// ---- Reads
/** GET /quality/incidents/lookups [login]. */
export async function lookups({ prisma, caller }) {
  ownStaffId(caller);
  return {
    categories: INCIDENT_CATEGORIES.map((value) => ({ value, label: INCIDENT_CATEGORY_LABELS[value] })),
    harmLevels: HARM_LEVELS.map((value) => ({ value, label: HARM_LABELS[value], serious: isSeriousHarm(value) })),
    contributingFactors: CONTRIBUTING_FACTORS.map((value) => ({ value, label: CONTRIBUTING_FACTOR_LABELS[value] })),
    units: await repo.activeUnits(prisma),
    dueDefaults: { seriousDays: INCIDENT_LIMITS.seriousDueDays, otherDays: INCIDENT_LIMITS.otherDueDays, maxDays: INCIDENT_LIMITS.dueWithinDays },
    reportWithinDays: INCIDENT_LIMITS.reportWithinDays,
  };
}

/** GET /quality/incident-people?q= [quality.incident.manage, or the investigator of an incident being investigated]: live staff with a login: name, designation and department only. */
export async function people({ prisma, caller, q }) {
  if (!mayManage(caller) && !(await repo.investigatesOpen(prisma, ownStaffId(caller)))) throw problems.forbidden();
  return { staff: await repo.peopleList(prisma, PEOPLE_LIMIT, q) };
}

/** GET /quality/incidents/:id [login] -> { incident }. 404 for an unknown id and for anyone with no part in the incident. Writes an ACCESS row when a patient is in the view. */
export async function getIncident({ prisma, ctx, caller, id, now }) {
  ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const got = await viewById(tx, caller, id, hospitalDate(now));
    if (got === null) throw notFound();
    if (got.showsPatient) await recordAccess(tx, "qa_incident", id);
    return { incident: got.view };
  });
}

/** POST /quality/incidents/mine/search [login] -> { rows, nextCursor }: my reports only. */
export async function mineSearch({ prisma, caller, body }) {
  const staffId = ownStaffId(caller);
  const rows = await repo.mineRows(prisma, { staffId, status: body.status, after: decodeCursor(body.cursor, { instant: true }), limit: PAGE + 1 });
  const { shown, nextCursor } = pageOf(rows, (r) => encodeCursor(r.key, r.id));
  return {
    rows: shown.map((r) => ({
      id: r.id,
      number: r.number,
      reportedAt: iso(r.reportedAt),
      occurredAt: iso(r.occurredAt),
      unit: { id: r.unitId, name: r.unitName },
      category: r.category,
      status: r.status,
      closureNote: r.status === "CLOSED" ? r.closureNote : null,
    })),
    nextCursor,
  };
}

/** POST /quality/incidents/work/search [login] -> { tab, rows, nextCursor }: the incidents I investigate, or the open actions I own (their incident's number, category, unit and status only). */
export async function workSearch({ prisma, caller, body, now }) {
  const staffId = ownStaffId(caller);
  const today = hospitalDate(now);
  const after = decodeCursor(body.cursor, { instant: false });
  if (body.tab === "TO_INVESTIGATE") {
    const { shown, nextCursor } = pageOf(await repo.investigationRows(prisma, { staffId, after, limit: PAGE + 1 }), (r) => encodeCursor(r.key, r.id));
    return {
      tab: body.tab,
      rows: shown.map((r) => ({
        kind: "INVESTIGATION",
        incident: {
          id: r.id,
          number: r.number,
          category: r.category,
          unit: { id: r.unitId, name: r.unitName },
          status: r.status,
          reportedAt: iso(r.reportedAt),
          investigationDueOn: r.investigationDueOn,
          overdue: isInvestigationOverdue({ status: r.status, investigationDueOn: r.investigationDueOn }, today),
        },
      })),
      nextCursor,
    };
  }
  const { shown, nextCursor } = pageOf(await repo.myActionRows(prisma, { staffId, after, limit: PAGE + 1 }), (r) => encodeCursor(r.key, r.id));
  return {
    tab: body.tab,
    rows: shown.map((r) => ({
      kind: "ACTION",
      action: { id: r.id, version: r.version, description: r.description, dueOn: r.dueOn, overdue: isActionOverdue({ status: r.status, dueOn: r.dueOn }, today), status: r.status },
      incident: { id: r.incidentId, number: r.number, category: r.category, unit: { id: r.unitId, name: r.unitName }, status: r.incidentStatus },
    })),
    nextCursor,
  };
}

/** POST /quality/incidents/search [quality.incident.read] -> { rows, nextCursor }: every incident, with the reporter. */
export async function incidentsSearch({ prisma, body, now }) {
  const today = hospitalDate(now);
  const { cursor, ...f } = body;
  const rows = await repo.searchRows(prisma, { f, today, after: decodeCursor(cursor, { instant: true }), limit: PAGE + 1 });
  const { shown, nextCursor } = pageOf(rows, (r) => encodeCursor(r.key, r.id));
  return {
    rows: shown.map((r) => ({
      id: r.id,
      number: r.number,
      reportedAt: iso(r.reportedAt),
      occurredAt: iso(r.occurredAt),
      unit: { id: r.unitId, name: r.unitName },
      category: r.category,
      reporterHarm: r.reporterHarm,
      gradedHarm: r.gradedHarm,
      serious: r.serious,
      status: r.status,
      reporter: person(r.reportedById, r.reportedByName),
      investigator: person(r.investigatorId, r.investigatorName),
      investigationDueOn: r.investigationDueOn,
      overdue: isInvestigationOverdue({ status: r.status, investigationDueOn: r.investigationDueOn }, today),
      openActions: r.openActions,
      overdueActions: r.overdueActions,
    })),
    nextCursor,
  };
}

/** POST /quality/incident-actions/search [quality.incident.read] -> { rows, nextCursor }. */
export async function actionsSearch({ prisma, body, now }) {
  const today = hospitalDate(now);
  const rows = await repo.actionListRows(prisma, { filter: body.filter, today, after: decodeCursor(body.cursor, { instant: false }), limit: PAGE + 1 });
  const { shown, nextCursor } = pageOf(rows, (r) => encodeCursor(r.key, r.id));
  return {
    rows: shown.map((r) => ({
      id: r.id,
      version: r.version,
      description: r.description,
      owner: person(r.ownerId, r.ownerName),
      dueOn: r.dueOn,
      status: r.status,
      overdue: isActionOverdue({ status: r.status, dueOn: r.dueOn }, today),
      daysOverdue: daysOverdue(r.dueOn, today),
      incident: { id: r.incidentId, number: r.number, category: r.category, unit: { id: r.unitId, name: r.unitName } },
    })),
    nextCursor,
  };
}

/** GET /quality/incidents/counts [login]: the read holder's numbers (null for anyone else) and everyone's own open work. */
export async function counts({ prisma, caller, now }) {
  const staffId = ownStaffId(caller);
  const today = hospitalDate(now);
  const reader = hospitalWideRead(caller) ? await repo.readerCounts(prisma, today) : null;
  const mine = await repo.myWorkCounts(prisma, staffId);
  return {
    toGrade: reader?.toGrade ?? null,
    overdueInvestigations: reader?.overdueInvestigations ?? null,
    overdueActions: reader?.overdueActions ?? null,
    myOpenWork: { toInvestigate: mine.toInvestigate, myActions: mine.myActions, total: mine.toInvestigate + mine.myActions },
  };
}
// The menu's numbers and the lists are for quality.incident.read itself (manage alone sees one incident whole, but not the hospital's list).
const hospitalWideRead = (caller) => caller.perms?.get("quality.incident.read")?.all === true;

// ---- Report
const titleOf = (number, category, unitName) => `Serious incident ${number}: ${INCIDENT_CATEGORY_LABELS[category]} in ${unitName}`.slice(0, 200);

/**
 * POST /quality/incidents (Idempotency-Key) [login] -> { replayed, status: 201, incident }. 404 unknown unit; 422 incident_time_not_allowed. The UHID typed is looked up (following a merge) and the
 * patient kept when found; the answer never says whether it was, and the reporter's view has no patient. A report marked SEVERE or DEATH raises the serious-incident alert in this transaction.
 */
export async function report({ prisma, ctx, caller, idem, body, now }) {
  const staffId = ownStaffId(caller);
  const timeProblem = incidentTimeProblem(body.occurredAt, now);
  if (timeProblem !== null) throw new HttpProblem(422, PROBLEM.INCIDENT_TIME_NOT_ALLOWED, "That time is not allowed for an incident report", { reason: timeProblem });
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await repo.lockTimeout(tx);
      const unit = await repo.activeUnit(tx, body.unitId);
      if (!unit) throw notFound();
      const patientId = body.uhid === null ? null : await patientIdByUhid(tx, body.uhid);
      // The counter is taken after the checks; the alert below (its title carries the number) is the only write after it.
      const label = financialYearLabel(hospitalDate(now));
      const n = await nextInSeries(tx, { series: INCIDENT_NUMBER_SERIES, period: label });
      const number = `IR-${label}-${String(n).padStart(6, "0")}`;
      const id = await repo.insertIncident(tx, {
        number,
        reportedById: staffId,
        occurredAt: body.occurredAt,
        unitId: unit.id,
        category: body.category,
        description: body.description,
        immediateAction: body.immediateAction,
        reporterHarm: body.reporterHarm,
        patientId,
        uhidEntered: body.uhid,
      });
      await repo.insertEvent(tx, { incidentId: id, kind: "REPORTED", byId: staffId });
      if (isSeriousIncident(body.reporterHarm)) {
        await raiseAlert(tx, { kind: "quality.serious_incident", sourceKind: ALERT_KINDS["quality.serious_incident"].sourceKind, sourceId: id, title: titleOf(number, body.category, unit.name), unitId: unit.id, now });
      }
      return { status: 201, resourceId: id };
    });
    // The reporter's own view only: the form is never a patient lookup, not even for a reporter who holds quality.incident.read.
    const got = await viewById(tx, { ...caller, perms: new Map() }, out.resourceId, hospitalDate(now));
    return { replayed: out.replayed, status: out.status, incident: got.view };
  });
}

// ---- Steps
/** Locks the incident, finds what the caller is to it (404 when nothing) and returns { row, st, actions }. */
async function lockAndStand(tx, caller, id) {
  await repo.lockTimeout(tx);
  const row = await repo.lockIncident(tx, id);
  if (row === null) throw notFound();
  const actions = await repo.actionsOf(tx, id);
  const st = standing(caller, row, actions);
  if (st.kinds.length === 0) throw notFound();
  return { row, st, actions };
}

function refuse(action, row, st) {
  const ctx = { status: row.status, isReporter: st.isReporter, isInvestigator: st.isInvestigator, canManage: st.canManage, openActions: st.openActions };
  const refusal = incidentRefusal(action, ctx);
  if (refusal !== null) throw refusalProblem(refusal, ctx);
}
const checkVersion = (row, version) => {
  if (row.version !== version) throw stale();
};
const answer = async (tx, caller, id, now) => {
  const got = await viewById(tx, caller, id, hospitalDate(now));
  if (got.showsPatient) await recordAccess(tx, "qa_incident", id);
  return { incident: got.view };
};

async function checkPerson(tx, personId, reportedById, code) {
  if (personId === reportedById) throw new HttpProblem(422, code, "This person cannot be named", { reason: "IS_REPORTER" });
  if (!(await repo.isLiveStaff(tx, personId))) throw new HttpProblem(422, code, "This person cannot be named", { reason: "NOT_SERVING" });
}

/** POST /quality/incidents/:id/grade [quality.incident.manage]: REPORTED -> INVESTIGATING. Raises the serious-incident alert when this made it serious and none was raised. */
export async function grade({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, st } = await lockAndStand(tx, caller, id);
    refuse("GRADE", row, st);
    checkVersion(row, body.version);
    await checkPerson(tx, body.investigatorStaffId, row.reportedById, PROBLEM.INVESTIGATOR_NOT_ALLOWED);
    const today = hospitalDate(now);
    const dueOn = body.investigationDueOn ?? defaultInvestigationDue(today, isSeriousIncident(row.reporterHarm, body.harm) || row.serious);
    const problem = dueDateProblem(today, dueOn);
    if (problem !== null) throw new HttpProblem(422, PROBLEM.INCIDENT_DUE_NOT_ALLOWED, "That due date is not allowed", { reason: problem });
    const done = await repo.gradeIncident(tx, { id, version: body.version, harm: body.harm, category: body.category, byId: staffId, investigatorId: body.investigatorStaffId, dueOn });
    if (done === null) throw stale();
    await repo.insertEvent(tx, { incidentId: id, kind: "GRADED", byId: staffId, note: `Harm: ${HARM_LABELS[body.harm]}. Kind: ${INCIDENT_CATEGORY_LABELS[body.category]}` });
    if (done.serious === true && (await latestAlertOf(tx, { kind: "quality.serious_incident", sourceId: id })) === null) {
      const unit = await repo.activeUnit(tx, row.unitId);
      await raiseAlert(tx, { kind: "quality.serious_incident", sourceKind: "qa_incident", sourceId: id, title: titleOf(row.number, body.category, unit?.name ?? "the hospital"), unitId: row.unitId, now });
    }
    return answer(tx, caller, id, now);
  });
}

/** POST /quality/incidents/:id/investigator [quality.incident.manage]: change the investigator, with a reason. */
export async function changeInvestigator({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, st } = await lockAndStand(tx, caller, id);
    refuse("CHANGE_INVESTIGATOR", row, st);
    checkVersion(row, body.version);
    if (body.investigatorStaffId === row.investigatorId) throw validation("investigatorStaffId", "This person is the investigator already");
    await checkPerson(tx, body.investigatorStaffId, row.reportedById, PROBLEM.INVESTIGATOR_NOT_ALLOWED);
    if ((await repo.changeInvestigator(tx, { id, version: body.version, investigatorId: body.investigatorStaffId })) === null) throw stale();
    await repo.insertEvent(tx, { incidentId: id, kind: "INVESTIGATOR_CHANGED", byId: staffId, note: body.reason });
    return answer(tx, caller, id, now);
  });
}

/** POST /quality/incidents/:id/due-date [quality.incident.manage]: change the investigation due date, with a reason. */
export async function changeDueDate({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, st } = await lockAndStand(tx, caller, id);
    refuse("CHANGE_DUE_DATE", row, st);
    checkVersion(row, body.version);
    const problem = dueDateProblem(hospitalDate(now), body.investigationDueOn);
    if (problem !== null) throw new HttpProblem(422, PROBLEM.INCIDENT_DUE_NOT_ALLOWED, "That due date is not allowed", { reason: problem });
    if (body.investigationDueOn === row.investigationDueOn) throw validation("investigationDueOn", "This is the due date already");
    if ((await repo.changeDueDate(tx, { id, version: body.version, dueOn: body.investigationDueOn })) === null) throw stale();
    await repo.insertEvent(tx, { incidentId: id, kind: "DUE_DATE_CHANGED", byId: staffId, note: `Due ${body.investigationDueOn}. ${body.reason}`.slice(0, 1000) });
    return answer(tx, caller, id, now);
  });
}

/** POST /quality/incidents/:id/findings [the investigator, or quality.incident.manage]: INVESTIGATING -> FINDINGS_RECORDED. */
export async function recordFindings({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, st } = await lockAndStand(tx, caller, id);
    refuse("RECORD_FINDINGS", row, st);
    checkVersion(row, body.version);
    if ((await repo.recordFindings(tx, { id, version: body.version, findings: body.findings, factors: body.contributingFactors, byId: staffId })) === null) throw stale();
    await repo.insertEvent(tx, { incidentId: id, kind: "FINDINGS_RECORDED", byId: staffId });
    return answer(tx, caller, id, now);
  });
}

/** POST /quality/incidents/:id/actions (Idempotency-Key) [the investigator, or quality.incident.manage] -> { replayed, status: 201, incident }. */
export async function addAction({ prisma, ctx, caller, idem, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      const { row, st } = await lockAndStand(tx, caller, id);
      refuse("ADD_ACTION", row, st);
      // The reporter is an allowed owner: refusing only the reporter would tell an investigator who reported (QG5). The same answer for everyone who is serving.
      if (!(await repo.isLiveStaff(tx, body.ownerStaffId))) throw new HttpProblem(422, PROBLEM.ACTION_OWNER_NOT_ALLOWED, "This person cannot be named", { reason: "NOT_SERVING" });
      const problem = dueDateProblem(hospitalDate(now), body.dueOn);
      if (problem === "BEFORE_TODAY") throw new HttpProblem(422, PROBLEM.INCIDENT_DUE_NOT_ALLOWED, "That due date is not allowed", { reason: problem });
      const actionId = await repo.insertAction(tx, { incidentId: id, description: body.description, ownerId: body.ownerStaffId, dueOn: body.dueOn });
      await repo.insertEvent(tx, { incidentId: id, kind: "ACTION_ADDED", byId: staffId, note: body.description.slice(0, 1000) });
      return { status: 201, resourceId: actionId };
    });
    return { replayed: out.replayed, status: out.status, ...(await answer(tx, caller, id, now)) };
  });
}

/** POST /quality/incidents/:id/notes (Idempotency-Key) [the reporter, the investigator, or quality.incident.manage] -> { replayed, status: 201, incident }. */
export async function addNote({ prisma, ctx, caller, idem, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      const { row, st } = await lockAndStand(tx, caller, id);
      refuse("ADD_NOTE", row, st);
      await repo.insertEvent(tx, { incidentId: id, kind: "NOTE_ADDED", byId: staffId, note: body.note });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, ...(await answer(tx, caller, id, now)) };
  });
}

/** POST /quality/incidents/:id/close [quality.incident.manage]: FINDINGS_RECORDED -> CLOSED, with the note the reporter reads. */
export async function close({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, st } = await lockAndStand(tx, caller, id);
    refuse("CLOSE", row, st);
    checkVersion(row, body.version);
    if ((await repo.closeIncident(tx, { id, version: body.version, note: body.closureNote, byId: staffId })) === null) throw stale();
    await repo.insertEvent(tx, { incidentId: id, kind: "CLOSED", byId: staffId });
    return answer(tx, caller, id, now);
  });
}

/** POST /quality/incidents/:id/decline [quality.incident.manage]: REPORTED or INVESTIGATING -> DECLINED, with a reason and optionally the incident it duplicates. */
export async function decline({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const { row, st } = await lockAndStand(tx, caller, id);
    refuse("DECLINE", row, st);
    checkVersion(row, body.version);
    if (body.duplicateOfId !== null && (body.duplicateOfId === id || !(await repo.incidentExists(tx, body.duplicateOfId)))) throw validation("duplicateOfId", "Choose another incident that exists");
    if ((await repo.declineIncident(tx, { id, version: body.version, reason: body.reason, duplicateOfId: body.duplicateOfId })) === null) throw stale();
    await repo.insertEvent(tx, { incidentId: id, kind: "DECLINED", byId: staffId, note: body.reason });
    return answer(tx, caller, id, now);
  });
}

// ---- Actions
function actionProblem(refusal) {
  switch (refusal) {
    case "NOT_ACTION_OWNER":
      return new HttpProblem(403, PROBLEM.NOT_ACTION_OWNER, "Only the person this action is given to can mark it done");
    case "ACTION_NOT_OPEN":
      return new HttpProblem(409, PROBLEM.ACTION_NOT_OPEN, "This action is done or dropped already");
    case "INCIDENT_NOT_OPEN":
      return new HttpProblem(409, PROBLEM.INCIDENT_NOT_OPEN, "This incident is closed or declined, so it no longer changes");
    case "OWN_INCIDENT":
      return new HttpProblem(403, PROBLEM.OWN_INCIDENT, "You cannot do this to an incident you reported", { reason: "REPORTER" });
    default:
      return problems.forbidden();
  }
}

async function actOnAction({ prisma, ctx, caller, id, body, now, kind }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const incidentId = await repo.incidentIdOfAction(tx, id);
    if (incidentId === null) throw notFound();
    const { row, st } = await lockAndStand(tx, caller, incidentId); // 404 when the caller has no part in the incident
    const a = await repo.lockAction(tx, id);
    if (a === null) throw notFound();
    const refusal = actionRefusal(kind, { actionStatus: a.status, incidentStatus: row.status, isOwner: a.ownerId === staffId, canManage: st.canManage, isReporter: st.isReporter });
    if (refusal !== null) throw actionProblem(refusal);
    if (a.version !== body.version) throw stale();
    if (kind === "DONE") {
      if ((await repo.markActionDone(tx, { id, version: body.version, note: body.note })) === null) throw stale();
      await repo.insertEvent(tx, { incidentId, kind: "ACTION_DONE", byId: staffId, note: body.note });
    } else {
      if ((await repo.dropAction(tx, { id, version: body.version, reason: body.reason, byId: staffId })) === null) throw stale();
      await repo.insertEvent(tx, { incidentId, kind: "ACTION_DROPPED", byId: staffId, note: body.reason });
    }
    return answer(tx, caller, incidentId, now);
  });
}

/** POST /quality/incident-actions/:id/done [the action's owner] -> { incident } (the caller's view). */
export const actionDone = (args) => actOnAction({ ...args, kind: "DONE" });
/** POST /quality/incident-actions/:id/drop [quality.incident.manage] -> { incident }. */
export const actionDrop = (args) => actOnAction({ ...args, kind: "DROP" });
