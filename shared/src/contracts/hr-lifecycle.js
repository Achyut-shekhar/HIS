// Request schemas and answer shapes for training, renewals and exit (Phase 2 slice 31, Hospital HR 6 to 8), shared by the API and the web app. Every request
// object is strict: an unknown key (a status, a staff id on a self-service route, a valid_until, a price) is a 422. Dates are YYYY-MM-DD hospital dates;
// instants are ISO strings (UTC); ids are random UUIDs; no personal data in a URL or a log (a search over people is a POST). The pure rules are
// ../training-rules.js (valid_until, the due status, the attendance window, renewal thresholds, the session machine) and ../exit-rules.js (the access end
// instant, the exit machine, the clearance items and their roles); the SQL of the backend that needs them mirrors them exactly and a test proves both agree.
//
// ROUTES. All under /api/v1/hr (the hr module's router, mounted at /hr). Permission in brackets; "any of" = one of them is enough; [login] = a logged-in
// user whose login is linked to a staff record in status ACTIVE or NOTICE (self-service: the staff id comes from the SESSION, never from the request;
// else 403 no_staff_record). (IK) = the creating POST takes an Idempotency-Key header (requireIdempotencyKey(scope)). (RA) = needs re-authentication within
// 5 minutes (requireRecentAuth, as everywhere). Every id outside the caller's reach, or unknown, is 404 not_found.
// Scope (E1): a head of department reads the training of their OWN department's staff; the nursing superintendent reads and manages NURSING staff (a staff
// member whose designation suggests a role with required_profession NURSING); HR and the medical superintendent read everyone. Nobody acts on their own
// record: 403 own_record (training attendance, a certificate, an exit, a clearance item, an acknowledgement).
//
// Training courses and the mandatory list (E2)
//   GET  /hr/training/courses?includeInactive=true|false      the courses by code: coursesQuery -> { courses: [Course] } (default active only)         [hr.training.read]
//   POST /hr/training/courses                    (IK)         add a course: createCourseRequest -> 201 { course: Course }; 409 conflict (code in use)  [hr.training.manage]
//   PATCH /hr/training/courses/:id                            change name, validity or active: updateCourseRequest -> { course }; 409 conflict (stale version). A new validity
//                                                             applies to FUTURE completions only (a completion keeps its valid_until)                  [hr.training.manage]
//   GET  /hr/training/requirements                            the mandatory list: { requirements: [Requirement] } (active and removed)                  [hr.training.read]
//   POST /hr/training/requirements               (IK)         make a course mandatory for a designation, or for everyone (designationId null): createRequirementRequest -> 201 { requirement }
//                                                             a removed pair becomes active again; 409 conflict when it is already active; 404 unknown course or designation  [hr.training.manage]
//   POST /hr/training/requirements/:id/remove                 take a course off the list: emptyRequest -> { requirement } (kept, active false)         [hr.training.manage]
//   GET  /hr/training/lookups                                 the job titles and departments for the training pickers (TE-A1; needs no hr.staff.read): { designations: [{ id, name }], departments: [{ id, name }] }
//                                                             active ones; the nursing superintendent sees NURSING job titles only, a head of department none  [hr.training.read]
// Sessions (E2)
//   GET  /hr/training/sessions?from=&to=&courseId=&status=    the sessions starting on the hospital dates from..to (a month at a time; at most 62 days): sessionsQuery -> { sessions: [SessionSummary] }  [hr.training.read]
//   POST /hr/training/sessions                   (IK)         schedule a session (the start must be in the future): createSessionRequest -> 201 { session: Session }  [hr.training.manage]
//   GET  /hr/training/sessions/:id                            one session with its attendees: { session: Session } (a head of department sees the attendees of their own
//                                                             department; attendeesNotShown counts the others)                                          [hr.training.read]
//   PATCH /hr/training/sessions/:id                           change place, trainer, capacity or times of a SCHEDULED session that has not started: updateSessionRequest -> { session }; 409 training_not_bookable { staffIds } (moved to a date after a booked person's last working date)
//                                                             409 session_not_open; 409 session_full when capacity goes below the booked; 409 conflict (stale version)  [hr.training.manage]
//   POST /hr/training/sessions/:id/attendees     (IK)         book people: bookAttendeesRequest -> { session }; 409 session_not_open; 409 session_full { seatsLeft } (two people taking the last seat
//                                                             cannot both get it); 409 training_not_bookable { staffIds } (not ACTIVE or NOTICE, leaves before the session, or already booked)  [hr.training.manage]
//   POST /hr/training/sessions/:id/attendees/remove           take people off before the session starts: removeAttendeesRequest -> { session }; 409 session_not_open  [hr.training.manage]
//   POST /hr/training/sessions/:id/attendance                 record attendance and results from the start until 7 days after the end: recordAttendanceRequest -> { session }
//                                                             409 attendance_window_closed { opensAt, closesAt }; 409 session_not_open (cancelled); 403 own_record when the caller is among the people marked;
//                                                             the session becomes HELD; ATTENDED with PASSED or no result makes a SESSION completion in the same transaction; marking again corrects
//                                                             the mark (a completion made is voided when the new mark is FAILED or ABSENT)  [hr.training.manage]
//   POST /hr/training/sessions/:id/cancel                     cancel a SCHEDULED session before it starts, with a reason: cancelSessionRequest -> { session }; 409 session_not_open  [hr.training.manage]
// Due, completions and a person's training (E2)
//   POST /hr/training/due/search                              people with DUE, EXPIRING or EXPIRED mandatory training (people who left are not shown, TE16): dueSearchRequest -> { rows: [DueRow], nextCursor }  [hr.training.read]
//   POST /hr/training/completions                (IK)         record a certificate obtained outside: externalCompletionRequest -> 201 { completion: Completion }; 403 own_record; 409 conflict (the same course and completion date is already recorded)  [hr.training.manage]
//   POST /hr/training/completions/:id/void                    void a wrong completion with a reason (the row is kept): voidCompletionRequest -> { completion }; 409 conflict (already voided)  [hr.training.manage]
//   POST /hr/training/people/search                           the staff picker: staffPickerRequest -> { staff: [PickerRow] } (at most 50; ACTIVE or NOTICE staff; each with the due status for courseId when given)  [any of hr.training.manage, hr.exit.manage]
//   GET  /hr/staff/:id/training                               a person's mandatory courses with status, completions and booked sessions: StaffTrainingAnswer (the Training card of the staff page)  [hr.training.read, in scope]
//   GET  /hr/me/training                                      the same for me, the staff id taken from the session: StaffTrainingAnswer (youCan.recordCertificate is false)  [login]
// Renewals (E3)
//   POST /hr/renewals/search                                  registrations and mandatory certificates expiring within 90 days, or expired and not renewed: renewalsSearchRequest -> { rows: [RenewalRow], nextCursor }, fewest days left first  [hr.renewal.read]
//   POST /hr/renewals/alerts/search                           the alerts: alertsSearchRequest -> { alerts: [Alert], nextCursor, waiting } (waiting = expired registration reports not yet acknowledged, in scope)  [hr.renewal.read]
//   GET  /hr/renewals/expired-count                           the count the Expired registrations menu place shows: { waiting: number }                  [hr.renewal.acknowledge]
//   POST /hr/renewals/alerts/:id/acknowledge                  acknowledge an expired registration report with a note: acknowledgeAlertRequest -> { alert }
//                                                             403 own_record (the person themselves); 409 conflict (already acknowledged, or not an expired registration report)  [hr.renewal.acknowledge]
// Exits and clearance (E4)
//   POST /hr/exits                    (IK, RA)                record an exit: recordExitRequest -> 201 { exit: Exit }  (exit.warnings lists what the last working day leaves behind)
//                                                             403 own_record; 404 unknown staff; 409 exit_open { exitId }; 409 exit_not_allowed { reason: "STAFF_EXITED" }; 422 last_working_date_not_allowed { reason }; 409 last_admin (D3, under the platform.admins lock)  [hr.exit.manage]
//   POST /hr/exits/search                                     exitsSearchRequest -> { exits: [ExitSummary], nextCursor } (a search over people: a POST; never the note)  [hr.exit.read]
//   GET  /hr/exits/:id                                        one exit: { exit: Exit } with its clearance items and warnings; `note` only to a holder of hr.exit.manage (null for everyone else)  [hr.exit.read]
//   POST /hr/exits/:id/last-working-date                      change the last working day (today or later) with a reason: changeLastWorkingDateRequest -> { exit }
//                                                             moves the login's access end; 409 exit_not_open; 409 access_already_ended; 422 last_working_date_not_allowed; 409 last_admin; 403 own_record; 409 conflict (stale version)  [hr.exit.manage]
//   POST /hr/exits/:id/withdraw                               withdraw an exit before access ends, with a reason: withdrawExitRequest -> { exit }; 409 exit_not_open; 409 access_already_ended; 403 own_record  [hr.exit.manage]
//   POST /hr/exits/:id/end-access     (RA)                    end the login's access now, with a reason: endAccessRequest -> { exit }; 409 exit_not_open; 409 access_already_ended; 409 last_admin; 403 own_record  [hr.exit.manage]
//   POST /hr/exits/:id/clearance/:itemId/clear                clear an item of your function: clearItemRequest -> { item: ClearanceRow }; 403 own_record (the leaver); 403 clearance_not_yours; 409 conflict (already cleared); 409 exit_not_open  [hr.exit.clear, and a role of the item hospital-wide]
//   POST /hr/exits/:id/clearance/:itemId/reopen               reopen a wrongly cleared item with a reason: reopenItemRequest -> { exit }; 409 conflict (not cleared)  [hr.exit.manage]
//   POST /hr/clearance/search                                 the items waiting for (or cleared by) my function: clearanceSearchRequest -> { items: [ClearanceRow], nextCursor } (no exit kind, no note, never the exit's note)  [hr.exit.clear]
//   GET  /hr/staff/:id/exit                                   the Exit card of the staff page: StaffExitAnswer { exit: Exit | null (the OPEN exit, else the latest), history: [ExitSummary], youCan }  [hr.exit.read]
//
// CONTRACT NOTES. The exit's `note` is the only free text about a person's leaving that is private: it is `null` unless the reader holds hr.exit.manage, and
// it is never on ExitSummary, ClearanceRow, a log line or the approvals inbox. A clearance item's note (DUES_NOTED) holds no amount. Money never appears. The
// access end of an exit is accessEndsAt (00:00 Asia/Kolkata of the day after the last working date, exit-rules accessEndsAtFor), moved to "now" by End access
// now. Only the hr.staff_exit job (00:01 IST) sets the staff record EXITED and the exit COMPLETED. A list's `nextCursor` is opaque; null at the end.
// A Completion is never edited, only voided. Training due statuses and renewal thresholds are training-rules.js.
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  ACK_NOTE_MAX,
  ACK_NOTE_MIN,
  ALL_RENEWAL_THRESHOLDS,
  ATTENDANCE_MARKS,
  ATTENDANCE_STATES,
  COURSE_CODE_PATTERN,
  COURSE_VALIDITY_MAX_MONTHS,
  COURSE_VALIDITY_MIN_MONTHS,
  RENEWAL_KINDS,
  RENEWAL_LIST_DAYS,
  SESSION_CAPACITY_MAX,
  SESSION_CAPACITY_MIN,
  SESSION_STATUSES,
  TRAINING_DUE_LIST_STATUSES,
  TRAINING_DUE_STATUSES,
  TRAINING_RESULTS,
  sessionLengthOk,
} from "../training-rules.js";
import {
  CLEARANCE_ITEMS,
  CLEARANCE_NOTE_MAX,
  CLEARANCE_OUTCOMES,
  CLEARANCE_STATES,
  EXIT_KINDS,
  EXIT_NOTE_MAX,
  EXIT_REASON_MAX,
  EXIT_REASON_MIN,
  EXIT_STATUSES,
  EXIT_WARNING_KINDS,
  clearanceNoteRequired,
} from "../exit-rules.js";
import { hold, orNull, requiredText, rowVersion, searchText, textOrNull, uuid } from "./common.js";

export * from "../training-rules.js";
export * from "../exit-rules.js";

// ---- Permissions each kind of route needs (the router uses these; the screens read them)
export const LIFECYCLE_PERMISSIONS = Object.freeze({
  trainingRead: "hr.training.read",
  trainingManage: "hr.training.manage",
  renewalRead: "hr.renewal.read",
  renewalAcknowledge: "hr.renewal.acknowledge",
  exitManage: "hr.exit.manage",
  exitRead: "hr.exit.read",
  exitClear: "hr.exit.clear",
});

// ---- Field pieces
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const INSTANT_MESSAGE = "Enter a date and time";
const instant = z.iso.datetime({ offset: true, error: INSTANT_MESSAGE }).transform((s) => new Date(s).toISOString());
const idParams = (what) => z.object({ id: uuid(`Not a valid ${what} id`) }).strict();
const staffId = uuid("Choose the staff member");
const courseId = uuid("Choose the course");
const designationId = uuid("Choose the designation");
const departmentId = uuid("Choose the department");
const noRepeats = (list) => new Set(list).size === list.length;
// A cursor of the due list and the renewals carries a name, an id and a code (base64 of a few lines of JSON), about 150 characters: the shared 100-character list cursor refused every second page.
const cursor = z.string({ error: "Not a valid page" }).max(400, "Not a valid page").optional();
const reason = (what = "the reason") => requiredText(EXIT_REASON_MAX, EXIT_REASON_MIN, `Write ${what} (at least ${EXIT_REASON_MIN} characters)`);
export const STAFF_IDS_PER_REQUEST = 50;
const staffIds = z.array(staffId, { error: "Choose the people" }).min(1, hold("Choose at least one person")).max(STAFF_IDS_PER_REQUEST, hold(`At most ${STAFF_IDS_PER_REQUEST} people at a time`));
export const SESSIONS_RANGE_DAYS = 62;

// ---- Params
export const courseIdParams = idParams("course");
export const requirementIdParams = idParams("requirement");
export const sessionIdParams = idParams("session");
export const completionIdParams = idParams("completion");
export const alertIdParams = idParams("alert");
export const exitIdParams = idParams("exit");
export const staffIdParams = idParams("staff");
export const clearanceItemParams = z.object({ id: uuid("Not a valid exit id"), itemId: uuid("Not a valid clearance item id") }).strict();

// ---- Courses and the mandatory list
/** GET /hr/training/courses?includeInactive=. */
export const coursesQuery = z.object({ includeInactive: z.enum(["true", "false"], { error: "Use true or false" }).optional() }).strict();
const courseName = requiredText(120, 3, "Enter the course name (at least 3 characters)");
const validityMonths = orNull(
  z
    .int({ error: `Enter whole months from ${COURSE_VALIDITY_MIN_MONTHS} to ${COURSE_VALIDITY_MAX_MONTHS}, or leave it empty for a course that never expires` })
    .min(COURSE_VALIDITY_MIN_MONTHS, hold(`Enter ${COURSE_VALIDITY_MIN_MONTHS} to ${COURSE_VALIDITY_MAX_MONTHS} months`))
    .max(COURSE_VALIDITY_MAX_MONTHS, hold(`Enter ${COURSE_VALIDITY_MIN_MONTHS} to ${COURSE_VALIDITY_MAX_MONTHS} months`)),
);
const courseCode = z
  .string({ error: "Enter the course code" })
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9_]{1,19}$/, hold("A course code has 2 to 20 letters, digits or underscores, and starts with a letter"))
  .overwrite((s) => s.toUpperCase())
  .refine((s) => COURSE_CODE_PATTERN.test(s));
/** POST /hr/training/courses. A code is upper-cased; validityMonths null = never expires. */
export const createCourseRequest = z.object({ code: courseCode, name: courseName, validityMonths: validityMonths.default(null) }).strict();
/** PATCH /hr/training/courses/:id: the version the screen showed and at least one change (the code never changes). */
export const updateCourseRequest = z
  .object({ version: rowVersion, name: courseName.optional(), validityMonths: validityMonths.optional(), active: z.boolean({ error: "Choose active or not" }).optional() })
  .strict()
  .refine((r) => r.name !== undefined || r.validityMonths !== undefined || r.active !== undefined, { error: "Change at least one thing", path: ["name"] });
/** POST /hr/training/requirements: designationId null = for everyone. */
export const createRequirementRequest = z.object({ courseId, designationId: orNull(designationId) }).strict();

// ---- Sessions
/** GET /hr/training/sessions: the hospital dates from..to (both required, at most 62 days), optional course and status. */
export const sessionsQuery = z
  .object({ from: date, to: date, courseId: courseId.optional(), status: z.enum(SESSION_STATUSES, { error: "Choose a status" }).optional() })
  .strict()
  .refine((q) => q.from <= q.to, { error: "The first date is after the last", path: ["from"] })
  .refine((q) => q.from > q.to || (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < SESSIONS_RANGE_DAYS, { error: `Choose at most ${SESSIONS_RANGE_DAYS} days`, path: ["to"] });
const sessionTimes = (r) => r.startsAt === undefined || r.endsAt === undefined || sessionLengthOk(r.startsAt, r.endsAt);
const SESSION_TIMES_MESSAGE = "A session ends after it starts and lasts at most 12 hours";
const capacity = z
  .int({ error: `Enter the seats, ${SESSION_CAPACITY_MIN} to ${SESSION_CAPACITY_MAX}` })
  .min(SESSION_CAPACITY_MIN, hold(`Enter ${SESSION_CAPACITY_MIN} to ${SESSION_CAPACITY_MAX} seats`))
  .max(SESSION_CAPACITY_MAX, hold(`Enter ${SESSION_CAPACITY_MIN} to ${SESSION_CAPACITY_MAX} seats`));
const place = requiredText(120, 2, "Enter the place");
const trainer = requiredText(120, 2, "Enter the trainer (an outside trainer is allowed)");
/** POST /hr/training/sessions. The start must be in the future (checked by the server against the clock). */
export const createSessionRequest = z.object({ courseId, startsAt: instant, endsAt: instant, place, trainer, capacity }).strict().refine(sessionTimes, { error: SESSION_TIMES_MESSAGE, path: ["endsAt"] });
/** PATCH /hr/training/sessions/:id. Times are both or neither. */
export const updateSessionRequest = z
  .object({ version: rowVersion, startsAt: instant.optional(), endsAt: instant.optional(), place: place.optional(), trainer: trainer.optional(), capacity: capacity.optional() })
  .strict()
  .refine((r) => (r.startsAt === undefined) === (r.endsAt === undefined), { error: "Change the start and the end together", path: ["endsAt"] })
  .refine(sessionTimes, { error: SESSION_TIMES_MESSAGE, path: ["endsAt"] })
  .refine((r) => r.startsAt !== undefined || r.place !== undefined || r.trainer !== undefined || r.capacity !== undefined, { error: "Change at least one thing", path: ["place"] });
/** POST /hr/training/sessions/:id/attendees. */
export const bookAttendeesRequest = z.object({ staffIds }).strict().refine((r) => noRepeats(r.staffIds), { error: "The same person is listed twice", path: ["staffIds"] });
/** POST /hr/training/sessions/:id/attendees/remove. */
export const removeAttendeesRequest = bookAttendeesRequest;
const mark = z
  .object({ staffId, attendance: z.enum(ATTENDANCE_MARKS, { error: "Choose Attended or Absent" }), result: orNull(z.enum(TRAINING_RESULTS, { error: "Choose Passed or Failed" })).default(null) })
  .strict()
  .refine((m) => m.attendance === "ATTENDED" || m.result === null, { error: "A person who was absent has no result", path: ["result"] });
/** POST /hr/training/sessions/:id/attendance: one mark per person (ATTENDED with PASSED, FAILED or no result; ABSENT with none). */
export const recordAttendanceRequest = z
  .object({ marks: z.array(mark, { error: "Mark the people" }).min(1, hold("Mark at least one person")).max(200, hold("Too many people at a time")) })
  .strict()
  .refine((r) => noRepeats(r.marks.map((m) => m.staffId)), { error: "The same person is listed twice", path: ["marks"] });
/** POST /hr/training/sessions/:id/cancel. */
export const cancelSessionRequest = z.object({ reason: reason() }).strict();

// ---- Due, completions, picker
/** POST /hr/training/due/search: every filter optional; with no status all three due statuses are listed. */
export const dueSearchRequest = z
  .object({ departmentId: departmentId.optional(), designationId: designationId.optional(), courseId: courseId.optional(), status: z.enum(TRAINING_DUE_LIST_STATUSES, { error: "Choose Not done, Expiring soon or Expired" }).optional(), cursor })
  .strict();
/** POST /hr/training/completions: a certificate obtained outside (valid_until is worked out by the rule from the course's validity). */
export const externalCompletionRequest = z
  .object({ staffId, courseId, completedOn: date, issuer: requiredText(120, 2, "Enter who issued the certificate"), certificateNo: requiredText(60, 1, "Enter the certificate number") })
  .strict();
/** POST /hr/training/completions/:id/void. */
export const voidCompletionRequest = z.object({ reason: reason() }).strict();
/** POST /hr/training/people/search: the text (2 to 60 characters) is the start of a name or employee number; courseId adds the due status for that course. */
export const staffPickerRequest = z.object({ q: searchText, courseId: courseId.optional() }).strict();

// ---- Renewals
/** POST /hr/renewals/search: withinDays 1 to 90 (default 90); state EXPIRING (not yet expired), EXPIRED or ALL (default). */
export const renewalsSearchRequest = z
  .object({
    kind: z.enum(RENEWAL_KINDS, { error: "Choose registrations or certificates" }).optional(),
    departmentId: departmentId.optional(),
    designationId: designationId.optional(),
    withinDays: z.int({ error: `Enter 1 to ${RENEWAL_LIST_DAYS} days` }).min(1, hold(`Enter 1 to ${RENEWAL_LIST_DAYS} days`)).max(RENEWAL_LIST_DAYS, hold(`Enter 1 to ${RENEWAL_LIST_DAYS} days`)).default(RENEWAL_LIST_DAYS),
    state: z.enum(["ALL", "EXPIRING", "EXPIRED"], { error: "Choose All, Expiring or Expired" }).default("ALL"),
    cursor,
  })
  .strict();
/** POST /hr/renewals/alerts/search: acknowledgement WAITING | ACKNOWLEDGED | ALL (only expired registration reports have one); openOnly hides resolved alerts (default true). */
export const alertsSearchRequest = z
  .object({
    kind: z.enum(RENEWAL_KINDS, { error: "Choose registrations or certificates" }).optional(),
    threshold: z.enum(ALL_RENEWAL_THRESHOLDS, { error: "Choose 60 days, 30 days, 7 days or Expired" }).optional(),
    acknowledgement: z.enum(["ALL", "WAITING", "ACKNOWLEDGED"], { error: "Choose All, Waiting or Acknowledged" }).default("ALL"),
    openOnly: z.boolean({ error: "Choose yes or no" }).default(true),
    cursor,
  })
  .strict();
/** POST /hr/renewals/alerts/:id/acknowledge. */
export const acknowledgeAlertRequest = z.object({ note: requiredText(ACK_NOTE_MAX, ACK_NOTE_MIN, `Write the note (at least ${ACK_NOTE_MIN} characters)`) }).strict();

// ---- Exits
/** POST /hr/exits. The note is private to hr.exit.manage holders. The last working date (today or later, not before the notice date) is checked by the rule and the server. */
export const recordExitRequest = z
  .object({ staffId, kind: z.enum(EXIT_KINDS, { error: "Choose the kind of exit" }), noticeGivenOn: date, lastWorkingDate: date, note: textOrNull(EXIT_NOTE_MAX).default(null) })
  .strict()
  .refine((r) => r.lastWorkingDate >= r.noticeGivenOn, { error: "The last working day is before the notice date", path: ["lastWorkingDate"] });
/** POST /hr/exits/search. */
export const exitsSearchRequest = z
  .object({ status: z.enum(EXIT_STATUSES, { error: "Choose Serving notice, Left or Withdrawn" }).optional(), kind: z.enum(EXIT_KINDS, { error: "Choose the kind of exit" }).optional(), departmentId: departmentId.optional(), cursor })
  .strict();
/** POST /hr/exits/:id/last-working-date. */
export const changeLastWorkingDateRequest = z.object({ version: rowVersion, lastWorkingDate: date, reason: reason() }).strict();
/** POST /hr/exits/:id/withdraw. */
export const withdrawExitRequest = z.object({ version: rowVersion, reason: reason() }).strict();
/** POST /hr/exits/:id/end-access. */
export const endAccessRequest = z.object({ version: rowVersion, reason: reason() }).strict();
/** POST /hr/exits/:id/clearance/:itemId/clear: a note is required when the outcome is DUES_NOTED (no amounts: money stays out of it). */
export const clearItemRequest = z
  .object({ outcome: z.enum(CLEARANCE_OUTCOMES, { error: "Choose Clear or Dues noted" }), note: textOrNull(CLEARANCE_NOTE_MAX).default(null) })
  .strict()
  .refine((r) => !clearanceNoteRequired(r.outcome) || r.note !== null, { error: "Write what is due (no amounts)", path: ["note"] });
/** POST /hr/exits/:id/clearance/:itemId/reopen. */
export const reopenItemRequest = z.object({ reason: reason() }).strict();
/** POST /hr/clearance/search: state WAITING (default) or CLEARED; item narrows to one function. */
export const clearanceSearchRequest = z
  .object({ state: z.enum(CLEARANCE_STATES, { error: "Choose Waiting or Cleared" }).default("WAITING"), item: z.enum(CLEARANCE_ITEMS, { error: "Choose the item" }).optional(), cursor })
  .strict();

// ===================================================================================================================================================
// ANSWERS (the screens read these; extra fields from a newer server are ignored)
const iso = z.string();
const nullableIso = z.string().nullable();
const idString = z.string();
const int = z.number().int();

export const lifecycleStaffRef = z.object({ id: idString, fullName: z.string(), employeeNo: z.string(), designation: z.string().nullable(), department: z.string().nullable() });
export const courseRef = z.object({ id: idString, code: z.string(), name: z.string() });

export const course = z.object({ id: idString, code: z.string(), name: z.string(), validityMonths: int.nullable(), active: z.boolean(), version: int });
export const coursesAnswer = z.object({ courses: z.array(course) });
export const courseAnswer = z.object({ course });
export const requirement = z.object({ id: idString, course: courseRef, designation: z.object({ id: idString, name: z.string() }).nullable(), active: z.boolean() }); // designation null = for everyone
export const trainingLookupsAnswer = z.object({
  designations: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  departments: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
});
export const requirementsAnswer = z.object({ requirements: z.array(requirement) });
export const requirementAnswer = z.object({ requirement });

export const sessionSummary = z.object({
  id: idString,
  course: courseRef,
  startsAt: iso,
  endsAt: iso,
  place: z.string(),
  trainer: z.string(),
  capacity: int,
  booked: int,
  seatsLeft: int,
  status: z.enum(SESSION_STATUSES),
  cancelReason: z.string().nullable(),
});
export const sessionsAnswer = z.object({ sessions: z.array(sessionSummary) });
export const sessionAttendee = z.object({
  staff: lifecycleStaffRef,
  attendance: z.enum(ATTENDANCE_STATES),
  result: z.enum(TRAINING_RESULTS).nullable(),
  dueStatus: z.enum(TRAINING_DUE_STATUSES).nullable(), // the person's status for this course (null for a course that is not mandatory for them)
  markedByName: z.string().nullable(),
  markedAt: nullableIso,
});
export const sessionYouCan = z.object({ edit: z.boolean(), book: z.boolean(), cancel: z.boolean(), mark: z.boolean() });
export const session = sessionSummary.extend({
  version: int,
  attendees: z.array(sessionAttendee),
  attendeesNotShown: int, // attendees outside the reader's scope (a head of department)
  attendanceOpensAt: iso,
  attendanceClosesAt: iso,
  youCan: sessionYouCan,
});
export const sessionAnswer = z.object({ session });

export const completion = z.object({
  id: idString,
  course: courseRef,
  completedOn: z.string(),
  validUntil: z.string().nullable(),
  source: z.enum(["SESSION", "EXTERNAL"]),
  sessionId: idString.nullable(),
  issuer: z.string().nullable(),
  certificateNo: z.string().nullable(),
  voided: z.boolean(),
  voidReason: z.string().nullable(),
});
export const completionAnswer = z.object({ completion });
export const dueCourse = z.object({ course: courseRef, status: z.enum(TRAINING_DUE_STATUSES), completedOn: z.string().nullable(), validUntil: z.string().nullable(), daysLeft: int.nullable() });
export const dueRow = dueCourse.extend({ staff: lifecycleStaffRef });
export const dueAnswer = z.object({ rows: z.array(dueRow), nextCursor: z.string().nullable() });
export const pickerRow = lifecycleStaffRef.extend({ dueStatus: z.enum(TRAINING_DUE_STATUSES).nullable() });
export const pickerAnswer = z.object({ staff: z.array(pickerRow) });
export const staffTrainingAnswer = z.object({
  staff: lifecycleStaffRef,
  due: z.array(dueCourse), // every mandatory course of the person with its status, worst first
  completions: z.array(completion), // newest first, voided ones included (voided: true)
  sessions: z.array(z.object({ session: sessionSummary, attendance: z.enum(ATTENDANCE_STATES), result: z.enum(TRAINING_RESULTS).nullable() })), // booked and held sessions, newest first
  youCan: z.object({ recordCertificate: z.boolean() }),
});

export const renewalRow = z.object({
  kind: z.enum(RENEWAL_KINDS),
  subjectId: idString,
  staff: lifecycleStaffRef,
  label: z.string(), // the profession (Medical, Nursing, Pharmacy) or the course name
  validUntil: z.string(),
  daysLeft: int, // negative once expired
  threshold: z.enum(ALL_RENEWAL_THRESHOLDS).nullable(), // the most severe threshold reached today
  alertId: idString.nullable(),
});
export const renewalsAnswer = z.object({ rows: z.array(renewalRow), nextCursor: z.string().nullable() });
export const renewalAlert = z.object({
  id: idString,
  kind: z.enum(RENEWAL_KINDS),
  subjectId: idString,
  staff: lifecycleStaffRef,
  label: z.string(),
  threshold: z.enum(ALL_RENEWAL_THRESHOLDS),
  validUntil: z.string(),
  raisedOn: z.string(),
  resolvedOn: z.string().nullable(), // set when the subject was renewed
  needsAcknowledgement: z.boolean(), // an expired registration, reported to the medical superintendent
  acknowledgement: z.object({ byName: z.string(), at: iso, note: z.string() }).nullable(),
  youCan: z.object({ acknowledge: z.boolean() }),
});
export const alertsAnswer = z.object({ alerts: z.array(renewalAlert), nextCursor: z.string().nullable(), waiting: int });
export const alertAnswer = z.object({ alert: renewalAlert });
export const expiredCountAnswer = z.object({ waiting: int });

export const clearanceItem = z.object({
  id: idString,
  item: z.enum(CLEARANCE_ITEMS),
  state: z.enum(CLEARANCE_STATES),
  outcome: z.enum(CLEARANCE_OUTCOMES).nullable(),
  note: z.string().nullable(), // what is due (no amounts)
  clearedByName: z.string().nullable(),
  clearedAt: nullableIso,
  youCanClear: z.boolean(),
  youCanReopen: z.boolean(),
});
/** One clearance item on the Clearance page: no exit kind, no note of the exit. */
export const clearanceRow = z.object({
  id: idString,
  exitId: idString,
  item: z.enum(CLEARANCE_ITEMS),
  state: z.enum(CLEARANCE_STATES),
  staff: lifecycleStaffRef,
  lastWorkingDate: z.string(),
  accessEnded: z.boolean(),
  outcome: z.enum(CLEARANCE_OUTCOMES).nullable(),
  clearedByName: z.string().nullable(),
  clearedAt: nullableIso,
});
export const clearanceAnswer = z.object({ items: z.array(clearanceRow), nextCursor: z.string().nullable() });
export const clearItemAnswer = z.object({ item: clearanceRow });
export const exitWarning = z.object({ kind: z.enum(EXIT_WARNING_KINDS), count: int, firstDate: z.string().nullable() }); // counts only, never names
export const exitSummary = z.object({
  id: idString,
  staff: lifecycleStaffRef,
  kind: z.enum(EXIT_KINDS),
  status: z.enum(EXIT_STATUSES),
  noticeGivenOn: z.string(),
  lastWorkingDate: z.string(),
  daysLeft: int.nullable(), // null once completed or withdrawn
  accessEndsAt: nullableIso,
  accessEndedAt: nullableIso,
  clearanceCleared: int,
  clearanceTotal: int,
});
export const exitsAnswer = z.object({ exits: z.array(exitSummary), nextCursor: z.string().nullable() });
export const exitYouCan = z.object({ changeDate: z.boolean(), withdraw: z.boolean(), endAccess: z.boolean() });
export const exitRecord = exitSummary.extend({
  version: int,
  note: z.string().nullable(), // only for a holder of hr.exit.manage; null for everyone else
  endedNowReason: z.string().nullable(),
  recordedByName: z.string().nullable(),
  clearance: z.array(clearanceItem),
  clearanceComplete: z.boolean(),
  warnings: z.array(exitWarning),
  youCan: exitYouCan,
});
export const exitAnswer = z.object({ exit: exitRecord });
export const staffExitAnswer = z.object({
  exit: exitRecord.nullable(),
  history: z.array(exitSummary),
  youCan: z.object({ record: z.boolean() }),
});
