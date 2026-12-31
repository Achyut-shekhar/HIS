// Incident reporting (Phase 2 slice 34, Quality and governance), pure. Nothing here reads the clock: callers pass `now` (an instant, a Date or an ISO
// string) or `today` (a hospital date, YYYY-MM-DD). The database's SQL (the state-machine trigger HIS42, the overdue tests, the due-date defaults) mirrors these
// rules exactly and a test proves both agree (a due date that is today is NOT overdue; a report exactly 90 days after the event is allowed).
//
// QG numbers refer to the hospital decisions of docs/decisions/0038-incidents-alerts.md (kept in the handover's open decisions, section 11S).
//
// DECISIONS WHERE THE SPEC WAS SILENT:
//  - An investigation is overdue only AFTER its due date: on the due date itself it is not (the IST date is compared, the same as the review rules).
//  - A report may be up to 90 x 24 hours after the event: exactly 90 x 24 hours back is allowed, one millisecond more is not (QG7).
//  - Who is refused is checked before the state: a person who may never do the action (the reporter, a login with no role in the incident) gets the same
//    answer in every state, so the state never leaks to them. The order is NOT_ALLOWED, then OWN_INCIDENT, then the state, then ACTIONS_OPEN.
//  - A person who is the investigator AND the closer is refused as OWN_INCIDENT with reason INVESTIGATOR; the reporter as reason REPORTER (QG6).
//  - A login that fills several roles in one incident (for example a reporter who is also the owner of an action) sees the UNION of what each role sees,
//    except that the reporter's name is shown to the read holders only and "Confidential" to an investigator who is not one.
import { addDays, daysBetween } from "./dates.js";

const DAY = 86_400_000;
const instantMs = (v) => (v instanceof Date ? v.getTime() : new Date(v).getTime());

// ---- Categories, harm, contributing factors (QG2, QG3, QG4)
export const INCIDENT_CATEGORIES = Object.freeze([
  "PATIENT_FALL",
  "MEDICATION_ERROR",
  "PATIENT_IDENTIFICATION",
  "PRESSURE_INJURY",
  "SHARPS_INJURY",
  "EQUIPMENT_FAILURE",
  "INFECTION",
  "VIOLENCE",
  "PROCEDURE_SURGERY",
  "BLOOD_TRANSFUSION",
  "DIET",
  "DOCUMENTATION",
  "SECURITY_PROPERTY",
  "FIRE_SAFETY",
  "OTHER",
]);
export const INCIDENT_CATEGORY_LABELS = Object.freeze({
  PATIENT_FALL: "Patient fall",
  MEDICATION_ERROR: "Medication error",
  PATIENT_IDENTIFICATION: "Patient identification",
  PRESSURE_INJURY: "Pressure injury",
  SHARPS_INJURY: "Needle-stick or sharps injury",
  EQUIPMENT_FAILURE: "Equipment failure",
  INFECTION: "Infection",
  VIOLENCE: "Violence or aggression",
  PROCEDURE_SURGERY: "Procedure or surgery",
  BLOOD_TRANSFUSION: "Blood transfusion",
  DIET: "Diet",
  DOCUMENTATION: "Documentation",
  SECURITY_PROPERTY: "Security or property",
  FIRE_SAFETY: "Fire or safety",
  OTHER: "Other",
});

/** Harm as the reporter sees it, and as the quality team grades it. */
export const HARM_LEVELS = Object.freeze(["NEAR_MISS", "NO_HARM", "MILD", "MODERATE", "SEVERE", "DEATH"]);
export const HARM_LABELS = Object.freeze({
  NEAR_MISS: "Near miss (it did not reach anyone)",
  NO_HARM: "Reached a person, no harm",
  MILD: "Mild harm",
  MODERATE: "Moderate harm",
  SEVERE: "Severe harm",
  DEATH: "Death",
});
/** QG4: harm SEVERE or DEATH, as reported or as graded, makes an incident serious. There is no sentinel-event list. */
export const SERIOUS_HARM = Object.freeze(["SEVERE", "DEATH"]);
export const isSeriousHarm = (harm) => SERIOUS_HARM.includes(harm);
/** Whether an incident is serious: the reported harm or the graded harm (null before grading) is SEVERE or DEATH. A grading down does not undo it (E2): callers keep the stored flag. */
export const isSeriousIncident = (reporterHarm, gradedHarm = null) => isSeriousHarm(reporterHarm) || (gradedHarm !== null && isSeriousHarm(gradedHarm));

export const CONTRIBUTING_FACTORS = Object.freeze([
  "COMMUNICATION",
  "TRAINING_COMPETENCE",
  "STAFFING_WORKLOAD",
  "POLICY_PROCEDURE",
  "EQUIPMENT",
  "ENVIRONMENT",
  "PATIENT_FACTORS",
  "MEDICATION_SUPPLY_LABELLING",
  "DOCUMENTATION",
  "OTHER",
]);
export const CONTRIBUTING_FACTOR_LABELS = Object.freeze({
  COMMUNICATION: "Communication",
  TRAINING_COMPETENCE: "Training or competence",
  STAFFING_WORKLOAD: "Staffing or workload",
  POLICY_PROCEDURE: "Policy or procedure",
  EQUIPMENT: "Equipment",
  ENVIRONMENT: "Environment",
  PATIENT_FACTORS: "Patient factors",
  MEDICATION_SUPPLY_LABELLING: "Medication supply or labelling",
  DOCUMENTATION: "Documentation",
  OTHER: "Other",
});

// ---- Limits (E2)
export const INCIDENT_LIMITS = Object.freeze({
  descriptionMin: 10,
  descriptionMax: 4000,
  immediateActionMax: 2000,
  uhidMax: 20,
  findingsMin: 10,
  findingsMax: 4000,
  closureNoteMin: 10,
  closureNoteMax: 2000,
  declinedReasonMax: 500,
  reasonMin: 3,
  reasonMax: 500,
  actionMin: 3,
  actionMax: 1000,
  doneNoteMin: 3,
  doneNoteMax: 500,
  noteMin: 3,
  noteMax: 1000,
  /** QG7: an incident may be reported up to this many days after it happened. */
  reportWithinDays: 90,
  /** QG8: the investigation due date may be chosen from today to this many days ahead. */
  dueWithinDays: 90,
  /** QG8: default investigation due, serious and other. */
  seriousDueDays: 7,
  otherDueDays: 30,
  /** The search over incidents: at most this many days from the first to the last date. */
  searchRangeDays: 366,
});

// ---- Numbers (E2: IR-<FY>-<6+ digits>, series quality.incident, period the financial-year label)
export const INCIDENT_NUMBER_SERIES = "quality.incident";
export const INCIDENT_NUMBER_PATTERN = /^IR-\d{4}-\d{6,}$/;
export const isIncidentNumber = (s) => typeof s === "string" && INCIDENT_NUMBER_PATTERN.test(s);

// ---- States and the machine (E2)
export const INCIDENT_STATUSES = Object.freeze(["REPORTED", "INVESTIGATING", "FINDINGS_RECORDED", "CLOSED", "DECLINED"]);
export const INCIDENT_STATUS_LABELS = Object.freeze({
  REPORTED: "To grade",
  INVESTIGATING: "Investigating",
  FINDINGS_RECORDED: "Findings recorded",
  CLOSED: "Closed",
  DECLINED: "Declined",
});
export const INCIDENT_FINAL_STATUSES = Object.freeze(["CLOSED", "DECLINED"]);
export const isIncidentFinal = (status) => INCIDENT_FINAL_STATUSES.includes(status);

export const INCIDENT_ACTION_STATUSES = Object.freeze(["OPEN", "DONE", "DROPPED"]);
export const INCIDENT_ACTION_STATUS_LABELS = Object.freeze({ OPEN: "Open", DONE: "Done", DROPPED: "Dropped" });

export const INCIDENT_EVENT_KINDS = Object.freeze([
  "REPORTED",
  "GRADED",
  "INVESTIGATOR_CHANGED",
  "DUE_DATE_CHANGED",
  "FINDINGS_RECORDED",
  "ACTION_ADDED",
  "ACTION_DONE",
  "ACTION_DROPPED",
  "NOTE_ADDED",
  "CLOSED",
  "DECLINED",
]);
export const INCIDENT_EVENT_LABELS = Object.freeze({
  REPORTED: "Reported",
  GRADED: "Graded",
  INVESTIGATOR_CHANGED: "Investigator changed",
  DUE_DATE_CHANGED: "Investigation due date changed",
  FINDINGS_RECORDED: "Findings recorded",
  ACTION_ADDED: "Action added",
  ACTION_DONE: "Action done",
  ACTION_DROPPED: "Action dropped",
  NOTE_ADDED: "Note added",
  CLOSED: "Closed",
  DECLINED: "Declined",
});

/** The things a person does to an incident or its action. */
export const INCIDENT_ACTIONS = Object.freeze([
  "GRADE",
  "CHANGE_INVESTIGATOR",
  "CHANGE_DUE_DATE",
  "RECORD_FINDINGS",
  "ADD_ACTION",
  "ADD_NOTE",
  "CLOSE",
  "DECLINE",
  "DROP_ACTION",
]);

/**
 * The machine of E2: from which states each action may be taken, and the state it leads to (null: the state stays).
 * Who may take it is incidentRefusal's job.
 */
export const INCIDENT_TRANSITIONS = Object.freeze({
  GRADE: Object.freeze({ from: Object.freeze(["REPORTED"]), to: "INVESTIGATING" }),
  CHANGE_INVESTIGATOR: Object.freeze({ from: Object.freeze(["INVESTIGATING"]), to: null }),
  CHANGE_DUE_DATE: Object.freeze({ from: Object.freeze(["INVESTIGATING"]), to: null }),
  RECORD_FINDINGS: Object.freeze({ from: Object.freeze(["INVESTIGATING"]), to: "FINDINGS_RECORDED" }),
  ADD_ACTION: Object.freeze({ from: Object.freeze(["INVESTIGATING", "FINDINGS_RECORDED"]), to: null }),
  DROP_ACTION: Object.freeze({ from: Object.freeze(["INVESTIGATING", "FINDINGS_RECORDED"]), to: null }),
  CLOSE: Object.freeze({ from: Object.freeze(["FINDINGS_RECORDED"]), to: "CLOSED" }),
  DECLINE: Object.freeze({ from: Object.freeze(["REPORTED", "INVESTIGATING"]), to: "DECLINED" }),
  ADD_NOTE: Object.freeze({ from: Object.freeze(["REPORTED", "INVESTIGATING", "FINDINGS_RECORDED"]), to: null }),
});

/** The state an action leads to from `status` (null: the state stays), or undefined when the action is not allowed from that state. */
export function incidentNextStatus(action, status) {
  const t = INCIDENT_TRANSITIONS[action];
  if (!t || !t.from.includes(status)) return undefined;
  return t.to ?? status;
}

/**
 * Why a person may not take `action` on an incident, or null when they may. `ctx`:
 *   status         the incident's status
 *   isReporter     the person reported it
 *   isInvestigator the person is its named investigator
 *   canManage      the person holds quality.incident.manage
 *   openActions    how many of its actions are OPEN (for CLOSE)
 * Reasons (and the problem code each becomes):
 *   NOT_ALLOWED         403 forbidden                     the person's role does not allow this action at all
 *   OWN_INCIDENT        403 own_incident { reason: OWN_INCIDENT_REASONS }  the reporter acting on their own report, or the investigator closing it (QG6)
 *   INCIDENT_NOT_OPEN   409 incident_not_open             the incident is CLOSED or DECLINED (frozen)
 *   WRONG_STATE         409 incident_wrong_state          the action does not fit the state (another person moved it first); reload
 *   ACTIONS_OPEN        409 actions_open { count }        closing needs every action DONE or DROPPED
 * The order is the order above (see the header).
 */
export function incidentRefusal(action, ctx) {
  const { status, isReporter = false, isInvestigator = false, canManage = false, openActions = 0 } = ctx;
  const allowedByRole =
    action === "RECORD_FINDINGS" || action === "ADD_ACTION" ? canManage || isInvestigator : action === "ADD_NOTE" ? canManage || isInvestigator || isReporter : canManage;
  if (!allowedByRole) return "NOT_ALLOWED";
  // The reporter never grades, changes, records findings, adds actions to, declines or closes their own report (QG6); they may add a note.
  if (isReporter && action !== "ADD_NOTE") return "OWN_INCIDENT";
  if (action === "CLOSE" && isInvestigator) return "OWN_INCIDENT";
  if (isIncidentFinal(status)) return "INCIDENT_NOT_OPEN";
  if (incidentNextStatus(action, status) === undefined) return "WRONG_STATE";
  if (action === "CLOSE" && openActions > 0) return "ACTIONS_OPEN";
  return null;
}
export const OWN_INCIDENT_REASONS = Object.freeze(["REPORTER", "INVESTIGATOR"]);
/** The reason of an OWN_INCIDENT refusal: the reporter, or the investigator closing. */
export const ownIncidentReason = (ctx) => (ctx.isReporter ? "REPORTER" : "INVESTIGATOR");

/**
 * Why a person may not mark an incident action done or drop it, or null.
 *   NOT_ACTION_OWNER   403 not_action_owner   done: only the action's owner
 *   NOT_ALLOWED        403 forbidden          drop: only quality.incident.manage (and not on the reporter's own report: OWN_INCIDENT)
 *   ACTION_NOT_OPEN    409 action_not_open    the action is DONE or DROPPED already
 *   INCIDENT_NOT_OPEN  409 incident_not_open  the incident is CLOSED or DECLINED
 */
export function actionRefusal(kind, ctx) {
  const { actionStatus, incidentStatus, isOwner = false, canManage = false, isReporter = false } = ctx;
  if (kind === "DONE") {
    if (!isOwner) return "NOT_ACTION_OWNER";
  } else {
    if (!canManage) return "NOT_ALLOWED";
    if (isReporter) return "OWN_INCIDENT";
  }
  if (actionStatus !== "OPEN") return "ACTION_NOT_OPEN";
  if (isIncidentFinal(incidentStatus)) return "INCIDENT_NOT_OPEN";
  return null;
}

/** The youCan flags of an incident for one person (the screen shows exactly these buttons). Same inputs as incidentRefusal. */
export function incidentYouCan(ctx) {
  const can = (action) => incidentRefusal(action, ctx) === null;
  return {
    grade: can("GRADE"),
    changeInvestigator: can("CHANGE_INVESTIGATOR"),
    changeDueDate: can("CHANGE_DUE_DATE"),
    recordFindings: can("RECORD_FINDINGS"),
    addAction: can("ADD_ACTION"),
    // Close is offered once the findings are recorded, by someone who may; an action still open is shown as a reason, so it needs no flag here.
    close: incidentRefusal("CLOSE", { ...ctx, openActions: 0 }) === null,
    decline: can("DECLINE"),
    addNote: can("ADD_NOTE"),
    // Whether the Drop button may show on an OPEN action of this incident (the action's own youCan also needs the action to be OPEN).
    dropAction: ctx.canManage === true && !ctx.isReporter && !isIncidentFinal(ctx.status),
  };
}
export const INCIDENT_YOU_CAN_KEYS = Object.freeze(["grade", "changeInvestigator", "changeDueDate", "recordFindings", "addAction", "close", "decline", "addNote", "dropAction"]);

/** The youCan flags of one action for one person. */
export function actionYouCan(ctx) {
  return { done: actionRefusal("DONE", ctx) === null, drop: actionRefusal("DROP", ctx) === null };
}

// ---- Dates (QG7, QG8)
/** QG8: the default investigation due date: today + 7 days for a serious incident, + 30 days otherwise. */
export const defaultInvestigationDue = (today, serious) => addDays(today, serious ? INCIDENT_LIMITS.seriousDueDays : INCIDENT_LIMITS.otherDueDays);

export const DUE_DATE_PROBLEMS = Object.freeze(["BEFORE_TODAY", "TOO_FAR"]);
export const DUE_DATE_PROBLEM_LABELS = Object.freeze({
  BEFORE_TODAY: "The due date cannot be before today.",
  TOO_FAR: "The due date can be at most 90 days from today.",
});
/** Why a chosen due date is refused (today is allowed, and today + 90 days), or null. */
export function dueDateProblem(today, dueOn) {
  const days = daysBetween(today, dueOn);
  if (days < 0) return "BEFORE_TODAY";
  if (days > INCIDENT_LIMITS.dueWithinDays) return "TOO_FAR";
  return null;
}

export const INCIDENT_TIME_PROBLEMS = Object.freeze(["IN_FUTURE", "TOO_OLD"]);
export const INCIDENT_TIME_PROBLEM_LABELS = Object.freeze({
  IN_FUTURE: "The time of the event cannot be in the future.",
  TOO_OLD: "An incident can be reported up to 90 days after it happened. Ask the quality team to record an older one.",
});
/** Why the time an incident happened is refused (QG7): in the future, or more than 90 x 24 hours before the report. `now` is the report's instant. */
export function incidentTimeProblem(occurredAt, now) {
  const at = instantMs(occurredAt);
  const n = instantMs(now);
  if (at > n) return "IN_FUTURE";
  if (n - at > INCIDENT_LIMITS.reportWithinDays * DAY) return "TOO_OLD";
  return null;
}

// ---- Overdue (E2): computed on read, dates in IST
/** An INVESTIGATING incident whose investigation due date is before today (a due date that is today is not overdue). */
export function isInvestigationOverdue(incident, today) {
  return incident.status === "INVESTIGATING" && incident.investigationDueOn !== null && incident.investigationDueOn !== undefined && incident.investigationDueOn < today;
}
/** An OPEN action whose due date is before today. */
export function isActionOverdue(action, today) {
  return action.status === "OPEN" && action.dueOn < today;
}
/** Whole days past the due date (0 when not overdue). */
export const daysOverdue = (dueOn, today) => Math.max(0, daysBetween(dueOn, today));

// ---- What each person sees (QG5, E2)
export const INCIDENT_VIEW_KINDS = Object.freeze(["FULL", "INVESTIGATOR", "OWNER", "REPORTER"]);
export const INCIDENT_VIEW_KIND_LABELS = Object.freeze({
  FULL: "Quality team or medical superintendent",
  INVESTIGATOR: "Investigator",
  OWNER: "Action owner",
  REPORTER: "Reporter",
});
const BASE_FIELDS = ["id", "number", "status", "category", "unit", "version", "viewKinds", "youCan"];
const REPORT_FIELDS = ["reportedAt", "occurredAt", "description", "immediateAction", "reporterHarm"];
const WORK_FIELDS = [
  ...REPORT_FIELDS,
  "patient",
  "grading",
  "serious",
  "investigator",
  "investigationDueOn",
  "overdue",
  "findings",
  "contributingFactors",
  "findingsBy",
  "findingsAt",
  "closureNote",
  "closedBy",
  "closedAt",
  "declinedReason",
  "duplicateOf",
  "openActionCount",
  "actions",
  "timeline",
];
/**
 * The top-level fields of the incident view each kind of viewer may see. `reporter` is handled by pickIncidentView (the name, "Confidential", or absent).
 *   FULL          every field, with the reporter's name and the UHID as typed (patientUhidEntered)
 *   INVESTIGATOR  every field but the reporter (shown as "Confidential") and the UHID as typed
 *   OWNER         the incident's number, category, unit and status, and the viewer's own actions (the description, patient and findings stay hidden)
 *   REPORTER      what they wrote, when and where, the status, and the closure note once CLOSED; never the grading, investigator, findings or actions
 */
export const INCIDENT_VIEW_FIELDS = Object.freeze({
  FULL: Object.freeze([...BASE_FIELDS, ...WORK_FIELDS, "patientUhidEntered", "reporter"]),
  INVESTIGATOR: Object.freeze([...BASE_FIELDS, ...WORK_FIELDS, "reporter"]),
  OWNER: Object.freeze([...BASE_FIELDS, "myActions"]),
  REPORTER: Object.freeze([...BASE_FIELDS, ...REPORT_FIELDS, "closureNote"]),
});
export const CONFIDENTIAL_REPORTER = "Confidential";

/**
 * Which kinds of viewer a person is for one incident, strongest first (empty: they may not see it, so 404). `canRead` is quality.incident.read.
 * A login that is several (a reporter who owns an action) is several.
 */
export function incidentViewKinds({ canRead = false, isReporter = false, isInvestigator = false, isActionOwner = false }) {
  const kinds = [];
  if (canRead) kinds.push("FULL");
  if (isInvestigator) kinds.push("INVESTIGATOR");
  if (isActionOwner) kinds.push("OWNER");
  if (isReporter) kinds.push("REPORTER");
  return kinds;
}

/**
 * Cuts a full incident view down to what `kinds` may see: only the fields of the union of their lists, and `reporter` as the object for FULL, "Confidential"
 * for an INVESTIGATOR who is not FULL, and absent for the rest. An empty `kinds` gives null (answer 404). `closureNote` is shown to the REPORTER only
 * once the incident is CLOSED (it is null before). Pure: the backend builds the full object, then calls this.
 */
export function pickIncidentView(full, kinds) {
  if (kinds.length === 0) return null;
  const allowed = new Set(kinds.flatMap((k) => INCIDENT_VIEW_FIELDS[k]));
  const out = {};
  for (const [key, value] of Object.entries(full)) {
    if (key === "reporter") continue;
    if (allowed.has(key)) out[key] = value;
  }
  if (kinds.includes("FULL")) out.reporter = full.reporter;
  else if (kinds.includes("INVESTIGATOR")) out.reporter = CONFIDENTIAL_REPORTER;
  // The reporter alone reads the closure note only after closing.
  if (!kinds.includes("FULL") && !kinds.includes("INVESTIGATOR") && "closureNote" in out && full.status !== "CLOSED") out.closureNote = null;
  return out;
}

// ---- Lists
/** The tabs of My incidents that are not "Reported by me": incidents I investigate and actions I own. */
export const MY_WORK_TABS = Object.freeze(["TO_INVESTIGATE", "MY_ACTIONS"]);
export const MY_WORK_TAB_LABELS = Object.freeze({ TO_INVESTIGATE: "To investigate", MY_ACTIONS: "My actions" });
/** The filter of the overdue-actions list. */
export const ACTION_LIST_FILTERS = Object.freeze(["OVERDUE", "OPEN", "DONE"]);
export const ACTION_LIST_FILTER_LABELS = Object.freeze({ OVERDUE: "Overdue", OPEN: "Open", DONE: "Done" });
/** The tabs of the Incidents page, as filters over the search (the screen sends the status and overdue they name). */
export const INCIDENT_TABS = Object.freeze({
  TO_GRADE: Object.freeze({ label: "To grade", filter: Object.freeze({ status: "REPORTED" }) }),
  INVESTIGATING: Object.freeze({ label: "Investigating", filter: Object.freeze({ status: "INVESTIGATING" }) }),
  OVERDUE: Object.freeze({ label: "Overdue", filter: Object.freeze({ overdue: true }) }),
  FINDINGS_RECORDED: Object.freeze({ label: "Findings recorded", filter: Object.freeze({ status: "FINDINGS_RECORDED" }) }),
  CLOSED: Object.freeze({ label: "Closed", filter: Object.freeze({ status: "CLOSED" }) }),
  DECLINED: Object.freeze({ label: "Declined", filter: Object.freeze({ status: "DECLINED" }) }),
});

/** Why the investigator or action owner picked is refused (409/422 investigator_not_allowed or action_owner_not_allowed carries one). */
export const PERSON_REFUSALS = Object.freeze(["IS_REPORTER", "NOT_SERVING"]);
export const PERSON_REFUSAL_LABELS = Object.freeze({
  IS_REPORTER: "The person who reported an incident cannot investigate it.",
  NOT_SERVING: "This person is not on active duty with a login, so they cannot be named.",
});
