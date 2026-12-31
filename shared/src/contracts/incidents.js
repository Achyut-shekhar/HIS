// Request schemas and answer shapes for incident reporting (Phase 2 slice 34, Quality and governance), shared by the API and the web app.
// Every request object is strict: an unknown key (a status, a number, a reporter, a serious mark, a due date on a report, a time of grading) is a 422.
// Dates are YYYY-MM-DD hospital dates; instants are ISO strings (UTC, with an offset); ids are random UUIDs. No patient data is in a URL or a log, and a
// search is a POST. The pure rules (categories, harm, factors, the machine and who may take each step, serious, due dates and the 90-day limits, overdue in
// IST, what each viewer sees) are ../incident-rules.js, re-exported here; SQL that needs them mirrors them exactly and a test proves both agree.
//
// ROUTES. All under /api/v1/quality (the quality module's router). [login] = a logged-in user whose login is linked to a staff record in status ACTIVE or
// NOTICE (the staff id comes from the SESSION, never from the request; else 403 no_staff_record). (IK) = the creating POST takes an Idempotency-Key header.
// A transition carries the row `version` it was based on; a moved version is 409 conflict (reload). An id the caller may not see, or an unknown one, is
// 404 not_found (never 403: a guessed id says nothing). A route with a fixed word after /incidents (counts, lookups, mine, work, search) is matched
// BEFORE /incidents/:id.
//
// Incidents (E2)
//   POST /quality/incidents                          (IK) report an incident: reportIncidentRequest -> 201 { incident: IncidentView }                      [login]
//                                                         404 unknown unit; 422 incident_time_not_allowed { reason }. The answer never says whether the UHID typed was found, and never
//                                                         carries a patient: the reporter's view has no patient field.
//   POST /quality/incidents/mine/search                   my reports (reported by me): mineSearchRequest -> { rows: [MyReportRow], nextCursor }              [login]
//   POST /quality/incidents/work/search                   my work: tab TO_INVESTIGATE (incidents I investigate) or MY_ACTIONS (open actions I own):
//                                                         workSearchRequest -> { tab, rows: [WorkRow], nextCursor }                                        [login]
//   POST /quality/incidents/search                        every incident: incidentsSearchRequest -> { rows: [IncidentRow], nextCursor }                      [quality.incident.read, hospital-wide]
//   GET  /quality/incidents/counts                        the numbers the menu shows: countsAnswer (null for what the caller may not see)                   [login]
//   GET  /quality/incidents/lookups                       lookupsAnswer: categories, harm levels, factors, units and the date defaults                      [login]
//   GET  /quality/incident-people?q=                      the picker for an investigator or action owner: { staff: [PersonRow] } (live staff with a login on
//                                                         ACTIVE or NOTICE status: name, designation, department only; no `q`: the first 500 by name; with `q` of 2 or more characters, names
//                                                         starting with it, at most 50)   [quality.incident.manage, or the investigator of an incident being investigated; anyone else 403]
//   GET  /quality/incidents/:id                           the incident as the caller may see it: { incident: IncidentView } (the view per viewer; 404 for
//                                                         anyone with no part in it)                                                                        [login]
//   POST /quality/incidents/:id/grade                     REPORTED -> INVESTIGATING: gradeRequest -> { incident: IncidentView }; 422 investigator_not_allowed
//                                                         { reason }, 422 incident_due_not_allowed { reason }; raises the serious-incident alert if it became serious  [quality.incident.manage]
//   POST /quality/incidents/:id/investigator              INVESTIGATING: change the investigator, with a reason: investigatorRequest -> { incident }       [quality.incident.manage]
//   POST /quality/incidents/:id/due-date                  INVESTIGATING: change the investigation due date, with a reason: dueDateRequest -> { incident }  [quality.incident.manage]
//   POST /quality/incidents/:id/findings                  INVESTIGATING -> FINDINGS_RECORDED: findingsRequest -> { incident }                              [the investigator, or quality.incident.manage; never the reporter]
//   POST /quality/incidents/:id/actions                   (IK) add an action (INVESTIGATING or FINDINGS_RECORDED): addActionRequest -> 201 { incident }
//                                                         422 action_owner_not_allowed { reason }                                                           [the investigator, or quality.incident.manage]
//   POST /quality/incidents/:id/notes                     (IK) add a note (any state but CLOSED and DECLINED): noteRequest -> 201 { incident }             [the reporter, the investigator, or quality.incident.manage]
//   POST /quality/incidents/:id/close                     FINDINGS_RECORDED -> CLOSED: closeRequest -> { incident }; 409 actions_open { count }            [quality.incident.manage; not the reporter, not the investigator]
//   POST /quality/incidents/:id/decline                   REPORTED or INVESTIGATING -> DECLINED: declineRequest -> { incident }                            [quality.incident.manage; not the reporter]
//   POST /quality/incident-actions/:id/done               an OPEN action -> DONE: actionDoneRequest -> { incident } (the caller's view, so the screen needs no second call);
//                                                         403 not_action_owner, 409 action_not_open                                                         [the action's owner]
//   POST /quality/incident-actions/:id/drop               an OPEN action -> DROPPED: actionDropRequest -> { incident }; 409 action_not_open                [quality.incident.manage]
//   POST /quality/incident-actions/search                 the overdue-actions list: actionsSearchRequest -> { rows: [ActionListRow], nextCursor }          [quality.incident.read, hospital-wide]
// Errors: 409 incident_not_open (CLOSED or DECLINED: frozen), 409 incident_wrong_state (another person moved it first), 403 own_incident { reason }, 403 forbidden
//   (the role does not allow it), 409 conflict (stale version), 404 not_found. The order of refusal is in incidentRefusal (incident-rules.js).
//
// Shared shapes. Person: { staffId, fullName }. Unit: { id, name }. PersonRow: { staffId, fullName, designation: string|null, department: string|null }.
//   IncidentView (the view per viewer: the fields a viewer may not see are ABSENT, not null; what each of FULL, INVESTIGATOR, OWNER and REPORTER sees is INCIDENT_VIEW_FIELDS):
//     always: { id, number, status, category, unit: Unit, version, viewKinds: [INCIDENT_VIEW_KINDS] (strongest first), youCan: YouCan }
//     REPORTER and above: { reportedAt, occurredAt, description, immediateAction: string|null, reporterHarm, closureNote: string|null (the reporter sees it only once CLOSED) }
//     INVESTIGATOR and FULL add: { patient: { id, uhid, fullName }|null, grading: { harm, category, gradedBy: Person, gradedAt }|null, serious: boolean,
//       investigator: Person|null, investigationDueOn: date|null, overdue: boolean, findings: string|null, contributingFactors: [factor], findingsBy: Person|null,
//       findingsAt: instant|null, closedBy: Person|null, closedAt: instant|null, declinedReason: string|null, duplicateOf: { id, number }|null,
//       openActionCount: number, actions: [ActionRow] (oldest first), timeline: [TimelineEvent] (oldest first), reporter: Person | "Confidential" }
//     FULL alone adds: { patientUhidEntered: string|null (as typed) }, and `reporter` is the Person (never "Confidential"); INVESTIGATOR gets reporter: "Confidential".
//     OWNER (and not above): the always-fields and { myActions: [ActionRow] } (the viewer's own actions only).
//     The REPORTER's view never carries the grading, investigator, findings, patient or actions; `reporter` is absent from the REPORTER and OWNER views.
//   YouCan: { grade, changeInvestigator, changeDueDate, recordFindings, addAction, close, decline, addNote, dropAction: boolean } (INCIDENT_YOU_CAN_KEYS)
//   ActionRow: { id, version, description, owner: Person, dueOn: date, status: INCIDENT_ACTION_STATUSES, overdue: boolean, doneAt: instant|null, doneNote: string|null,
//     droppedReason: string|null, youCan: { done, drop } }
//   TimelineEvent: { id, kind: INCIDENT_EVENT_KINDS, at: instant, by: Person, note: string|null }
//   MyReportRow: { id, number, reportedAt, occurredAt, unit, category, status, closureNote: string|null (only once CLOSED) }
//   IncidentRow (quality.incident.read): { id, number, reportedAt, occurredAt, unit, category, reporterHarm, gradedHarm: harm|null, serious, status, reporter: Person,
//     investigator: Person|null, investigationDueOn: date|null, overdue: boolean, openActions: number, overdueActions: number }
//   WorkRow, discriminated by `kind`: { kind: "INVESTIGATION", incident: { id, number, category, unit, status, reportedAt, investigationDueOn: date|null, overdue } }
//     or { kind: "ACTION", action: { id, version, description, dueOn, overdue, status }, incident: { id, number, category, unit, status } } (an owner sees the incident's
//     number, category, unit and status only)
//   ActionListRow: { id, version, description, owner: Person, dueOn, status, overdue, daysOverdue: number, incident: { id, number, category, unit } }
//   countsAnswer: { toGrade: number|null, overdueInvestigations: number|null, overdueActions: number|null (null without quality.incident.read), myOpenWork: { toInvestigate, myActions, total } }
//   lookupsAnswer: { categories: [{ value, label }], harmLevels: [{ value, label, serious: boolean }], contributingFactors: [{ value, label }], units: [Unit],
//     dueDefaults: { seriousDays: 7, otherDays: 30, maxDays: 90 }, reportWithinDays: 90 }
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import { rangeProblem } from "../alert-rules.js";
import {
  ACTION_LIST_FILTERS,
  CONTRIBUTING_FACTORS,
  HARM_LEVELS,
  INCIDENT_ACTION_STATUSES,
  INCIDENT_CATEGORIES,
  INCIDENT_EVENT_KINDS,
  INCIDENT_LIMITS,
  INCIDENT_STATUSES,
  INCIDENT_VIEW_KINDS,
  MY_WORK_TABS,
} from "../incident-rules.js";
import { hold, optionalText, requiredText, rowVersion, uuid } from "./common.js";

export * from "../incident-rules.js";
export { emptyRequest, staffNameQuery } from "./common.js";

const L = INCIDENT_LIMITS;

// ---- Field pieces
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const INSTANT_MESSAGE = "Enter the date and time it happened";
const instant = z.iso.datetime({ offset: true, error: INSTANT_MESSAGE }).transform((s) => new Date(s).toISOString());
const category = z.enum(INCIDENT_CATEGORIES, { error: "Choose the kind of incident" });
const harm = z.enum(HARM_LEVELS, { error: "Choose how much harm was done" });
const factor = z.enum(CONTRIBUTING_FACTORS, { error: "Choose from the list of contributing factors" });
const staffId = uuid("Choose the person");
const reason = (what = "the reason") => requiredText(L.reasonMax, L.reasonMin, `Write ${what} (at least ${L.reasonMin} characters)`);
// A cursor carries a sort key and an id (base64 of a little JSON): longer than the shared 100-character list cursor.
const cursor = z.string({ error: "Not a valid page" }).max(400, "Not a valid page").optional();

export const incidentIdParams = z.object({ id: uuid("Not a valid incident id") }).strict();
export const incidentActionIdParams = z.object({ id: uuid("Not a valid action id") }).strict();

// ---- Requests
/**
 * POST /quality/incidents (Idempotency-Key). The reporter, the time of the report, the number, the status and `serious` are the server's. `uhid` is optional:
 * the server looks it up and keeps the patient when found, and the answer never says whether it was.
 */
export const reportIncidentRequest = z
  .object({
    occurredAt: instant,
    unitId: uuid("Choose where it happened"),
    category,
    description: requiredText(L.descriptionMax, L.descriptionMin, `Describe what happened (at least ${L.descriptionMin} characters)`),
    immediateAction: optionalText(L.immediateActionMax),
    reporterHarm: harm,
    uhid: optionalText(L.uhidMax),
  })
  .strict();

/** POST /quality/incidents/mine/search: my reports, newest first, optionally of one status. */
export const mineSearchRequest = z.object({ status: z.enum(INCIDENT_STATUSES, { error: "Choose a status" }).optional(), cursor }).strict();

/** POST /quality/incidents/work/search */
export const workSearchRequest = z.object({ tab: z.enum(MY_WORK_TABS, { error: "Choose To investigate or My actions" }), cursor }).strict();

const rangeFields = { from: date.optional(), to: date.optional() };
const rangeRule = (v) => (v.from === undefined) === (v.to === undefined);
const rangeMessage = "Give both the first and the last date, or neither";
const rangeOk = (v) => v.from === undefined || v.to === undefined || rangeProblem(v.from, v.to, L.searchRangeDays) === null;

/**
 * POST /quality/incidents/search: the Incidents page. Filters are enums, ids and dates only (the date is the day of the REPORT, hospital time). The tabs of
 * the page are INCIDENT_TABS (a status, or overdue). `from` and `to` come together and cover at most 366 days.
 */
export const incidentsSearchRequest = z
  .object({
    status: z.enum(INCIDENT_STATUSES, { error: "Choose a status" }).optional(),
    category: category.optional(),
    unitId: uuid("Choose the unit").optional(),
    serious: z.boolean({ error: "Choose serious or not" }).optional(),
    overdue: z.boolean({ error: "Choose overdue or not" }).optional(),
    ...rangeFields,
    cursor,
  })
  .strict()
  .refine(rangeRule, { error: rangeMessage, path: ["from"] })
  .refine(rangeOk, { error: "Choose the first date before the last, and at most 366 days", path: ["to"] });

/** POST /quality/incident-actions/search: the overdue-actions list (default OVERDUE). */
export const actionsSearchRequest = z.object({ filter: z.enum(ACTION_LIST_FILTERS, { error: "Choose Overdue, Open or Done" }).default("OVERDUE"), cursor }).strict();

/** POST /quality/incidents/:id/grade: the harm as graded, the category (it may change what was reported), the investigator and the due date (null: the default of QG8). */
export const gradeRequest = z
  .object({ version: rowVersion, harm, category, investigatorStaffId: staffId, investigationDueOn: date.nullable().default(null) })
  .strict();
/** POST /quality/incidents/:id/investigator */
export const investigatorRequest = z.object({ version: rowVersion, investigatorStaffId: staffId, reason: reason() }).strict();
/** POST /quality/incidents/:id/due-date */
export const dueDateRequest = z.object({ version: rowVersion, investigationDueOn: date, reason: reason() }).strict();
/** POST /quality/incidents/:id/findings: the findings and at least one contributing factor (no repeats). */
export const findingsRequest = z
  .object({
    version: rowVersion,
    findings: requiredText(L.findingsMax, L.findingsMin, `Write the findings (at least ${L.findingsMin} characters)`),
    contributingFactors: z
      .array(factor, { error: "Choose the contributing factors" })
      .min(1, "Choose at least one contributing factor")
      .max(CONTRIBUTING_FACTORS.length, "Choose each factor once")
      .refine((a) => new Set(a).size === a.length, "Choose each factor once"),
  })
  .strict();
/** POST /quality/incidents/:id/actions (Idempotency-Key): the owner and the due date; a date before today is refused by the server (422 incident_due_not_allowed). */
export const addActionRequest = z
  .object({
    description: requiredText(L.actionMax, L.actionMin, `Write the action (at least ${L.actionMin} characters)`),
    ownerStaffId: staffId,
    dueOn: date,
  })
  .strict();
/** POST /quality/incidents/:id/notes (Idempotency-Key) */
export const noteRequest = z.object({ note: requiredText(L.noteMax, L.noteMin, `Write a note (at least ${L.noteMin} characters)`) }).strict();
/** POST /quality/incidents/:id/close: the note the reporter reads. */
export const closeRequest = z
  .object({ version: rowVersion, closureNote: requiredText(L.closureNoteMax, L.closureNoteMin, `Write what the reporter should know (at least ${L.closureNoteMin} characters)`) })
  .strict();
/** POST /quality/incidents/:id/decline: a reason, and optionally the incident it duplicates. */
export const declineRequest = z.object({ version: rowVersion, reason: reason(), duplicateOfId: uuid("Not a valid incident id").nullable().default(null) }).strict();
/** POST /quality/incident-actions/:id/done */
export const actionDoneRequest = z.object({ version: rowVersion, note: requiredText(L.doneNoteMax, L.doneNoteMin, `Write what was done (at least ${L.doneNoteMin} characters)`) }).strict();
/** POST /quality/incident-actions/:id/drop */
export const actionDropRequest = z.object({ version: rowVersion, reason: reason() }).strict();

// ---- Answers (what the screens read)
const instantOut = z.string();
const dateOut = z.string();
const person = z.object({ staffId: z.string(), fullName: z.string() });
const unit = z.object({ id: z.string(), name: z.string() });
const personRow = z.object({ staffId: z.string(), fullName: z.string(), designation: z.string().nullable(), department: z.string().nullable() });
const nextCursor = z.string().nullable();

const youCan = z.object({
  grade: z.boolean(),
  changeInvestigator: z.boolean(),
  changeDueDate: z.boolean(),
  recordFindings: z.boolean(),
  addAction: z.boolean(),
  close: z.boolean(),
  decline: z.boolean(),
  addNote: z.boolean(),
  dropAction: z.boolean(),
});
const actionRow = z.object({
  id: z.string(),
  version: z.number(),
  description: z.string(),
  owner: person,
  dueOn: dateOut,
  status: z.enum(INCIDENT_ACTION_STATUSES),
  overdue: z.boolean(),
  doneAt: instantOut.nullable(),
  doneNote: z.string().nullable(),
  droppedReason: z.string().nullable(),
  youCan: z.object({ done: z.boolean(), drop: z.boolean() }),
});
const timelineEvent = z.object({ id: z.string(), kind: z.enum(INCIDENT_EVENT_KINDS), at: instantOut, by: person, note: z.string().nullable() });
const stamped = z.object({ harm: z.enum(HARM_LEVELS), category: z.enum(INCIDENT_CATEGORIES), gradedBy: person, gradedAt: instantOut });

/** The incident view for one viewer: the fields that viewer may not see are absent (see the header). */
export const incidentView = z.object({
  id: z.string(),
  number: z.string(),
  status: z.enum(INCIDENT_STATUSES),
  category: z.enum(INCIDENT_CATEGORIES),
  unit,
  version: z.number(),
  viewKinds: z.array(z.enum(INCIDENT_VIEW_KINDS)).min(1),
  youCan,
  // the reporter and above
  reportedAt: instantOut.optional(),
  occurredAt: instantOut.optional(),
  description: z.string().optional(),
  immediateAction: z.string().nullable().optional(),
  reporterHarm: z.enum(HARM_LEVELS).optional(),
  closureNote: z.string().nullable().optional(),
  // the investigator and the quality team
  patient: z.object({ id: z.string(), uhid: z.string(), fullName: z.string() }).nullable().optional(),
  grading: stamped.nullable().optional(),
  serious: z.boolean().optional(),
  investigator: person.nullable().optional(),
  investigationDueOn: dateOut.nullable().optional(),
  overdue: z.boolean().optional(),
  findings: z.string().nullable().optional(),
  contributingFactors: z.array(z.enum(CONTRIBUTING_FACTORS)).optional(),
  findingsBy: person.nullable().optional(),
  findingsAt: instantOut.nullable().optional(),
  closedBy: person.nullable().optional(),
  closedAt: instantOut.nullable().optional(),
  declinedReason: z.string().nullable().optional(),
  duplicateOf: z.object({ id: z.string(), number: z.string() }).nullable().optional(),
  openActionCount: z.number().optional(),
  actions: z.array(actionRow).optional(),
  timeline: z.array(timelineEvent).optional(),
  reporter: z.union([person, z.literal("Confidential")]).optional(),
  // the quality team alone
  patientUhidEntered: z.string().nullable().optional(),
  // an action owner
  myActions: z.array(actionRow).optional(),
});
export const incidentAnswer = z.object({ incident: incidentView });

export const myReportRow = z.object({
  id: z.string(),
  number: z.string(),
  reportedAt: instantOut,
  occurredAt: instantOut,
  unit,
  category: z.enum(INCIDENT_CATEGORIES),
  status: z.enum(INCIDENT_STATUSES),
  closureNote: z.string().nullable(),
});
export const mineAnswer = z.object({ rows: z.array(myReportRow), nextCursor });

export const incidentRow = z.object({
  id: z.string(),
  number: z.string(),
  reportedAt: instantOut,
  occurredAt: instantOut,
  unit,
  category: z.enum(INCIDENT_CATEGORIES),
  reporterHarm: z.enum(HARM_LEVELS),
  gradedHarm: z.enum(HARM_LEVELS).nullable(),
  serious: z.boolean(),
  status: z.enum(INCIDENT_STATUSES),
  reporter: person,
  investigator: person.nullable(),
  investigationDueOn: dateOut.nullable(),
  overdue: z.boolean(),
  openActions: z.number(),
  overdueActions: z.number(),
});
export const incidentsAnswer = z.object({ rows: z.array(incidentRow), nextCursor });

const incidentBrief = z.object({ id: z.string(), number: z.string(), category: z.enum(INCIDENT_CATEGORIES), unit, status: z.enum(INCIDENT_STATUSES) });
export const workRow = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("INVESTIGATION"),
    incident: incidentBrief.extend({ reportedAt: instantOut, investigationDueOn: dateOut.nullable(), overdue: z.boolean() }),
  }),
  z.object({
    kind: z.literal("ACTION"),
    action: z.object({ id: z.string(), version: z.number(), description: z.string(), dueOn: dateOut, overdue: z.boolean(), status: z.enum(INCIDENT_ACTION_STATUSES) }),
    incident: incidentBrief,
  }),
]);
export const workAnswer = z.object({ tab: z.enum(MY_WORK_TABS), rows: z.array(workRow), nextCursor });

export const actionListRow = z.object({
  id: z.string(),
  version: z.number(),
  description: z.string(),
  owner: person,
  dueOn: dateOut,
  status: z.enum(INCIDENT_ACTION_STATUSES),
  overdue: z.boolean(),
  daysOverdue: z.number(),
  incident: incidentBrief.omit({ status: true }),
});
export const actionsListAnswer = z.object({ rows: z.array(actionListRow), nextCursor });

export const countsAnswer = z.object({
  toGrade: z.number().nullable(),
  overdueInvestigations: z.number().nullable(),
  overdueActions: z.number().nullable(),
  myOpenWork: z.object({ toInvestigate: z.number(), myActions: z.number(), total: z.number() }),
});

export const lookupsAnswer = z.object({
  categories: z.array(z.object({ value: z.enum(INCIDENT_CATEGORIES), label: z.string() })),
  harmLevels: z.array(z.object({ value: z.enum(HARM_LEVELS), label: z.string(), serious: z.boolean() })),
  contributingFactors: z.array(z.object({ value: z.enum(CONTRIBUTING_FACTORS), label: z.string() })),
  units: z.array(unit),
  dueDefaults: z.object({ seriousDays: z.number(), otherDays: z.number(), maxDays: z.number() }),
  reportWithinDays: z.number(),
});

export const peopleAnswer = z.object({ staff: z.array(personRow) });
