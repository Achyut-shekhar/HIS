// Request schemas and answer shapes for the alert engine (Phase 2 slice 34, Quality and governance), shared by the API and the web app.
// Every request object is strict: an unknown key (a recipient, a level, a status, a deadline, a time of acknowledgement) is a 422. Alerts are RAISED by the
// server in the transaction of the event that causes them, never by a request. Dates are YYYY-MM-DD hospital dates; instants are ISO strings (UTC, with an
// offset); ids are random UUIDs. No patient data is in a URL or a log, and a search is a POST. The pure rules (the kinds catalogue with levels and default
// minutes, the level deadline, overdue, who is escalated, the acknowledgement statistics, setting validity, the 92-day range) are ../alert-rules.js,
// re-exported here; SQL that needs them mirrors them exactly and a test proves both agree.
//
// ROUTES. All under /api/v1/alerts (the platform's alert engine, mounted from the modules' composition like approvals). [login] = a logged-in user whose login is
// linked to a staff record in status ACTIVE or NOTICE (the staff id comes from the SESSION; else 403 no_staff_record). (IK) = the creating POST takes an
// Idempotency-Key header. An id the caller may not see, or an unknown one, is 404 not_found. Routes with a fixed word (mine, search, report, settings,
// lookups) are matched BEFORE /alerts/:id.
//   GET  /alerts/mine/count                   open alerts where I am a recipient of a level reached: { open: number }; the bell polls it every 30 seconds (BELL_POLL_MS)  [login]
//   POST /alerts/mine/search                  my alerts: myAlertsSearchRequest (tab OPEN, ACKNOWLEDGED_BY_ME or LAST_7_DAYS) -> { rows: [MyAlertRow], nextCursor }       [login]
//   GET  /alerts/lookups                      lookupsAnswer: the kinds with labels, severities and levels, for filters                                                   [login]
//   POST /alerts/search                       every alert: alertsSearchRequest -> { rows: [AlertRow], nextCursor }                                                       [alerts.read_all, hospital-wide]
//   POST /alerts/report/ack-times             the acknowledgement-times report: ackTimesRequest -> ackTimesAnswer                                                         [alerts.read_all, hospital-wide]
//   GET  /alerts/settings                     settingsAnswer: the minutes in force for each kind and level, with their history                                            [alerts.read_all or alerts.settings.manage]
//   POST /alerts/settings                     (IK) change the minutes of one kind and level (a new dated version from now): changeSettingRequest -> 201 settingsAnswer; 422 setting_invalid { reason }  [alerts.settings.manage]
//   GET  /alerts/:id                          one alert with its timeline and recipients: { alert: AlertDetail } (a recipient of a level reached, or alerts.read_all; others 404)  [login]
//   POST /alerts/:id/acknowledge              (IK) acknowledge: acknowledgeRequest -> { alert: AlertDetail }; 403 not_alert_recipient, 409 alert_not_open; it stops escalation
//                                             and does NOT close the source (a lab or radiology entry stays open until its own closing)                                  [login; a recipient of a level reached so far; alerts.read_all does not give this right]
// Errors: 409 alert_not_open, 403 not_alert_recipient, 422 setting_invalid { reason: "MINUTES" | "NO_DEADLINE" | "UNKNOWN_KIND" }, 404 not_found, 403 no_staff_record.
//
// Shared shapes. Person: { staffId, fullName }.
//   Patient: { id, uhid, fullName }. Shown on MyAlertRow and AlertDetail only when the alert has a patient (a lab or radiology alert), never on AlertRow (the
//   all-alerts list) and never in an alert's `title` (the raising module builds a title with no patient name).
//   MyAlertRow: { id, kind, kindLabel, severity, title, raisedAt, level, levelStartedAt, levelDueAt: instant|null, status, overdue: boolean (isAlertOverdue),
//     patient: Patient|null, openPath: string|null (alertOpenPathFor: where the Open button goes for this viewer: a critical value opens /lab/critical for a holder of a critical permission, else the outpatient visit /opd/visits/<id> it was ordered in), acknowledgedAt: instant|null, youCan: { acknowledge: boolean } }
//   AlertRow: { id, kind, kindLabel, severity, title, raisedAt, level, levelDueAt: instant|null, status, overdue, noRecipients: boolean (OPEN with nobody to tell at any level,
//     QG12), acknowledgedBy: Person|null, acknowledgedAt: instant|null, minutesToAcknowledge: number|null }
//   AlertDetail: MyAlertRow plus { sourceKind, sourceId, named: Person|null, department: { id, name }|null, unit: { id, name }|null, ackNote: string|null,
//     acknowledgedBy: Person|null, settledAt: instant|null, settledReason: ALERT_SETTLED_REASONS|null, noRecipients: boolean,
//     recipients: [{ staffId, fullName, designation: string|null, level, addedAt, isMe: boolean }], timeline: [{ kind: ALERT_EVENT_KINDS, level: number|null, at: instant,
//     by: Person|null (null: the job), note: string|null }] (oldest first) }
//   ackTimesAnswer: { from: date, to: date, rows: [{ kind, kindLabel, raised: number, acknowledged: number, acknowledgedByLevel: [{ level, count }], medianMinutes: number|null,
//     p90Minutes: number|null (both 1 decimal), stillOpen: number, settledBySource: number, cancelled: number }] } (one row per kind, in catalogue order, also for a kind with none)
//   settingsAnswer: { settings: [{ kind, kindLabel, level, recipientType: ALERT_RECIPIENT_TYPES, defaultMinutes: number, minutes: number (in force now), effectiveFrom: instant|null
//     (null: the default is in force), history: [{ minutes, effectiveFrom: instant, reason, setBy: Person }] (newest first) }] (only the levels that have a deadline, ALERT_SETTING_SLOTS),
//     youCan: { change: boolean } }
//   lookupsAnswer: { kinds: [{ kind, label, severity, levels: [{ level, recipientType, defaultMinutes: number|null }] }] }
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  ACK_MINUTES_MAX,
  ACK_MINUTES_MIN,
  ACK_MINUTES_STEP,
  ALERT_EVENT_KINDS,
  ALERT_KIND_CODES,
  ALERT_LIMITS,
  ALERT_RECIPIENT_TYPES,
  ALERT_SETTLED_REASONS,
  ALERT_SEVERITIES,
  ALERT_STATUSES,
  MAX_ALERT_LEVEL,
  MY_ALERT_TABS,
  isValidAckMinutes,
  rangeProblem,
} from "../alert-rules.js";
import { hold, requiredText, textOrNull, uuid } from "./common.js";

export * from "../alert-rules.js";
export { emptyRequest } from "./common.js";

const L = ALERT_LIMITS;

// ---- Field pieces
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const kind = z.enum(ALERT_KIND_CODES, { error: "Choose the kind of alert" });
const alertLevel = z.int({ error: "Choose the level" }).min(1, "Choose the level").max(MAX_ALERT_LEVEL, "Choose the level");
// A cursor carries a sort key and an id (base64 of a little JSON): longer than the shared 100-character list cursor.
const cursor = z.string({ error: "Not a valid page" }).max(400, "Not a valid page").optional();

export const alertIdParams = z.object({ id: uuid("Not a valid alert id") }).strict();

// ---- Requests
/** POST /alerts/mine/search */
export const myAlertsSearchRequest = z.object({ tab: z.enum(MY_ALERT_TABS, { error: "Choose Open, Acknowledged by me or Last 7 days" }).default("OPEN"), cursor }).strict();

const RANGE_MESSAGE = "Choose the first date before the last, and at most 92 days";
const rangeOk = (v) => rangeProblem(v.from, v.to) === null;

/**
 * POST /alerts/search: every alert. `from` and `to` (the day the alert was RAISED, hospital time) come together and cover at most 92 days; without them the
 * server uses the last 92 days.
 */
export const alertsSearchRequest = z
  .object({
    kind: kind.optional(),
    status: z.enum(ALERT_STATUSES, { error: "Choose a status" }).optional(),
    level: alertLevel.optional(),
    overdue: z.boolean({ error: "Choose overdue or not" }).optional(),
    from: date.optional(),
    to: date.optional(),
    cursor,
  })
  .strict()
  .refine((v) => (v.from === undefined) === (v.to === undefined), { error: "Give both the first and the last date, or neither", path: ["from"] })
  .refine((v) => v.from === undefined || v.to === undefined || rangeOk(v), { error: RANGE_MESSAGE, path: ["to"] });

/** POST /alerts/report/ack-times: both dates are required, the day alerts were raised, at most 92 days. */
export const ackTimesRequest = z
  .object({ from: date, to: date })
  .strict()
  .refine(rangeOk, { error: RANGE_MESSAGE, path: ["to"] });

/** POST /alerts/settings: minutes from 5 to 1440 in steps of 5, with a reason. Whether the kind and level have a deadline is the server's check (422 setting_invalid). */
export const changeSettingRequest = z
  .object({
    kind,
    level: alertLevel,
    minutes: z
      .int({ error: `Enter whole minutes from ${ACK_MINUTES_MIN} to ${ACK_MINUTES_MAX}, in steps of ${ACK_MINUTES_STEP}` })
      .refine(isValidAckMinutes, hold(`Enter minutes from ${ACK_MINUTES_MIN} to ${ACK_MINUTES_MAX}, in steps of ${ACK_MINUTES_STEP}`)),
    reason: requiredText(L.reasonMax, L.reasonMin, `Write the reason (at least ${L.reasonMin} characters)`),
  })
  .strict();

/** POST /alerts/:id/acknowledge: an optional note. */
export const acknowledgeRequest = z.object({ note: textOrNull(L.ackNoteMax, L.ackNoteMin).default(null) }).strict();

// ---- Answers (what the screens read)
const instantOut = z.string();
const person = z.object({ staffId: z.string(), fullName: z.string() });
const nextCursor = z.string().nullable();
const patient = z.object({ id: z.string(), uhid: z.string(), fullName: z.string() });
const idName = z.object({ id: z.string(), name: z.string() });

export const countAnswer = z.object({ open: z.number() });

export const myAlertRow = z.object({
  id: z.string(),
  kind: z.enum(ALERT_KIND_CODES),
  kindLabel: z.string(),
  severity: z.enum(ALERT_SEVERITIES),
  title: z.string(),
  raisedAt: instantOut,
  level: z.number(),
  levelStartedAt: instantOut,
  levelDueAt: instantOut.nullable(),
  status: z.enum(ALERT_STATUSES),
  overdue: z.boolean(),
  patient: patient.nullable(),
  openPath: z.string().nullable(),
  acknowledgedAt: instantOut.nullable(),
  youCan: z.object({ acknowledge: z.boolean() }),
});
export const myAlertsAnswer = z.object({ rows: z.array(myAlertRow), nextCursor });

export const alertRow = z.object({
  id: z.string(),
  kind: z.enum(ALERT_KIND_CODES),
  kindLabel: z.string(),
  severity: z.enum(ALERT_SEVERITIES),
  title: z.string(),
  raisedAt: instantOut,
  level: z.number(),
  levelDueAt: instantOut.nullable(),
  status: z.enum(ALERT_STATUSES),
  overdue: z.boolean(),
  noRecipients: z.boolean(),
  acknowledgedBy: person.nullable(),
  acknowledgedAt: instantOut.nullable(),
  minutesToAcknowledge: z.number().nullable(),
});
export const alertsAnswer = z.object({ rows: z.array(alertRow), nextCursor });

export const alertDetail = myAlertRow.extend({
  sourceKind: z.string(),
  sourceId: z.string(),
  named: person.nullable(),
  department: idName.nullable(),
  unit: idName.nullable(),
  ackNote: z.string().nullable(),
  acknowledgedBy: person.nullable(),
  settledAt: instantOut.nullable(),
  settledReason: z.enum(ALERT_SETTLED_REASONS).nullable(),
  noRecipients: z.boolean(),
  recipients: z.array(z.object({ staffId: z.string(), fullName: z.string(), designation: z.string().nullable(), level: z.number(), addedAt: instantOut, isMe: z.boolean() })),
  timeline: z.array(z.object({ kind: z.enum(ALERT_EVENT_KINDS), level: z.number().nullable(), at: instantOut, by: person.nullable(), note: z.string().nullable() })),
});
export const alertAnswer = z.object({ alert: alertDetail });

export const ackTimesAnswer = z.object({
  from: z.string(),
  to: z.string(),
  rows: z.array(
    z.object({
      kind: z.enum(ALERT_KIND_CODES),
      kindLabel: z.string(),
      raised: z.number(),
      acknowledged: z.number(),
      acknowledgedByLevel: z.array(z.object({ level: z.number(), count: z.number() })),
      medianMinutes: z.number().nullable(),
      p90Minutes: z.number().nullable(),
      stillOpen: z.number(),
      settledBySource: z.number(),
      cancelled: z.number(),
    }),
  ),
});

export const settingsAnswer = z.object({
  settings: z.array(
    z.object({
      kind: z.enum(ALERT_KIND_CODES),
      kindLabel: z.string(),
      level: z.number(),
      recipientType: z.enum(ALERT_RECIPIENT_TYPES),
      defaultMinutes: z.number(),
      minutes: z.number(),
      effectiveFrom: instantOut.nullable(),
      history: z.array(z.object({ minutes: z.number(), effectiveFrom: instantOut, reason: z.string(), setBy: person })),
    }),
  ),
  youCan: z.object({ change: z.boolean() }),
});

export const lookupsAnswer = z.object({
  kinds: z.array(
    z.object({
      kind: z.enum(ALERT_KIND_CODES),
      label: z.string(),
      severity: z.enum(ALERT_SEVERITIES),
      levels: z.array(z.object({ level: z.number(), recipientType: z.enum(ALERT_RECIPIENT_TYPES), defaultMinutes: z.number().nullable() })),
    }),
  ),
});
