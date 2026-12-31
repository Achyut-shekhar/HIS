// The incident as each viewer may see it (slice 34, E2, QG5): built in ONE place and used by the read, every transition's answer, the lists, the counts and the timeline.
// The full incident is built from the rows, then cut to the viewer's kinds by the shared pickIncidentView, so the reporter's name reaches the quality team and nobody else:
//   FULL (quality.incident.read, or manage: whoever acts on the whole incident)  everything, the reporter's name and the UHID as typed
//   INVESTIGATOR                                                               everything but the reporter ("Confidential") and the UHID as typed
//   OWNER                                                                      number, category, unit, status and their own actions
//   REPORTER                                                                   what they wrote, the status and, once CLOSED, the closure note
// A login that is several (a reporter who owns an action) gets the union. The timeline is built per viewer: for anyone who is not FULL, an entry written by the reporter shows "Confidential".
import {
  CONFIDENTIAL_REPORTER,
  actionYouCan,
  incidentViewKinds,
  incidentYouCan,
  isActionOverdue,
  isInvestigationOverdue,
  pickIncidentView,
} from "@his/shared/incident-rules";
import * as repo from "./incidents.repo.js";

export const READ = "quality.incident.read";
export const MANAGE = "quality.incident.manage";

export const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
export const person = (id, name) => (id ? { staffId: id, fullName: name } : null);

/** Whether the login holds the permission hospital-wide (these two are hospital-wide permissions). */
const holds = (caller, code) => caller.perms?.get(code)?.all === true;
export const mayManage = (caller) => holds(caller, MANAGE);
/** The quality team reads everything; whoever may act on the whole incident (manage) sees all of it too, or could not act on it. */
export const mayReadAll = (caller) => holds(caller, READ) || holds(caller, MANAGE);

/** What the caller is to this incident: { isReporter, isInvestigator, isOwner, canManage, kinds, openActions } (kinds empty: no part in it, so 404). `actions` are every action of the incident. */
export function standing(caller, row, actions) {
  const me = caller.staffId ?? null;
  const isReporter = me !== null && row.reportedById === me;
  const isInvestigator = me !== null && row.investigatorId === me;
  const isOwner = me !== null && actions.some((a) => a.ownerId === me);
  const kinds = incidentViewKinds({ canRead: mayReadAll(caller), isReporter, isInvestigator, isActionOwner: isOwner });
  return { isReporter, isInvestigator, isOwner, canManage: mayManage(caller), kinds, openActions: actions.filter((a) => a.status === "OPEN").length };
}

const actionRow = (a, st, row, today, me) => ({
  id: a.id,
  version: a.version,
  description: a.description,
  owner: person(a.ownerId, a.ownerName),
  dueOn: a.dueOn,
  status: a.status,
  overdue: isActionOverdue(a, today),
  doneAt: iso(a.doneAt),
  doneNote: a.doneNote,
  droppedReason: a.droppedReason,
  youCan: actionYouCan({ actionStatus: a.status, incidentStatus: row.status, isOwner: a.ownerId === me, canManage: st.canManage, isReporter: st.isReporter }),
});

/** The timeline for this viewer: the reporter's entries are named only for FULL. */
function timelineFor(events, row, full) {
  return events.map((e) => ({
    id: e.id,
    kind: e.kind,
    at: iso(e.at),
    by: !full && e.byId === row.reportedById && e.kind !== "ACTION_DONE" ? { staffId: "", fullName: CONFIDENTIAL_REPORTER } : person(e.byId, e.byName),
    note: e.note,
  }));
}

/**
 * The view of incident `row` (repo.incidentRow) for `caller`, or null when they have no part in it. `today` is the hospital date. Reads the actions and, for a viewer who sees the work, the timeline.
 * Returns { view, showsPatient } (showsPatient: a patient is in the view, so the caller writes an ACCESS row).
 */
export async function viewOf(db, caller, row, today) {
  const actions = await repo.actionsOf(db, row.id);
  const st = standing(caller, row, actions);
  if (st.kinds.length === 0) return null;
  const full = st.kinds.includes("FULL");
  const sees = full || st.kinds.includes("INVESTIGATOR");
  const me = caller.staffId ?? null;
  const rows = actions.map((a) => actionRow(a, st, row, today, me));
  const full_ = {
    id: row.id,
    number: row.number,
    status: row.status,
    category: row.category,
    unit: { id: row.unitId, name: row.unitName },
    version: row.version,
    viewKinds: st.kinds,
    youCan: incidentYouCan({ status: row.status, isReporter: st.isReporter, isInvestigator: st.isInvestigator, canManage: st.canManage, openActions: st.openActions }),
    reportedAt: iso(row.reportedAt),
    occurredAt: iso(row.occurredAt),
    description: row.description,
    immediateAction: row.immediateAction,
    reporterHarm: row.reporterHarm,
    closureNote: row.closureNote,
    myActions: rows.filter((a) => a.owner.staffId === me),
  };
  if (sees) {
    const events = await repo.eventsOf(db, row.id);
    Object.assign(full_, {
      patient: row.patientId ? { id: row.patientId, uhid: row.patientUhid, fullName: row.patientName } : null,
      grading: row.gradedHarm ? { harm: row.gradedHarm, category: row.gradedCategory, gradedBy: person(row.gradedById, row.gradedByName), gradedAt: iso(row.gradedAt) } : null,
      serious: row.serious,
      investigator: person(row.investigatorId, row.investigatorName),
      investigationDueOn: row.investigationDueOn,
      overdue: isInvestigationOverdue({ status: row.status, investigationDueOn: row.investigationDueOn }, today),
      findings: row.findings,
      contributingFactors: row.contributingFactors ?? [],
      findingsBy: person(row.findingsById, row.findingsByName),
      findingsAt: iso(row.findingsAt),
      closedBy: person(row.closedById, row.closedByName),
      closedAt: iso(row.closedAt),
      declinedReason: row.declinedReason,
      duplicateOf: row.duplicateOfId ? { id: row.duplicateOfId, number: row.duplicateOfNumber } : null,
      openActionCount: st.openActions,
      actions: rows,
      timeline: timelineFor(events, row, full),
      reporter: person(row.reportedById, row.reportedByName),
      patientUhidEntered: row.uhidEntered,
    });
  }
  const view = pickIncidentView(full_, st.kinds);
  return { view, showsPatient: sees && row.patientId !== null };
}

/** The view for `caller` of incident `id`, or null (no such incident, or no part in it: the same answer). */
export async function viewById(db, caller, id, today) {
  const row = await repo.incidentRow(db, id);
  return row === null ? null : viewOf(db, caller, row, today);
}
