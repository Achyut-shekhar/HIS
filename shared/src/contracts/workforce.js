// Request schemas and answer shapes for the roster, attendance, leave and shift swaps (Phase 2 slice 30, Hospital HR 3 to 5; the decision record is
// docs/decisions/0034-roster-attendance-leave.md), shared by the API and the web app. Every request object is strict: an unknown key (a status, a
// staff id on a self-service route, a source, a start time, a price) is a 422. Dates are YYYY-MM-DD hospital dates; instants are ISO strings (UTC);
// ids are random UUIDs; no patient or staff data in a URL or a log (a search over people is a POST). The pure rules are ../roster-rules.js and
// ../attendance-rules.js: shift bounds, the week, required staff, shortfalls, warnings, the state machines, the punch file and the attendance match.
//
// ROUTES. All under /api/v1/hr (the hr module's router, mounted at /hr). Permission in brackets; "any of" = one of them is enough; [login] = a logged-in
// user whose login is linked to a staff record in status ACTIVE or NOTICE (self-service: the staff id comes from the SESSION, never from the request;
// else 403 no_staff_record). (IK) = the creating POST takes an Idempotency-Key header (requireIdempotencyKey(scope)). Permissions are checked against
// the scope of the thing: the nursing superintendent keeps every UNIT roster, a head of department the rosters of their OWN department (the department
// of the head's own staff record), the HR manager reads all; a unit's nurses hold hr.roster.read for their unit and see only PUBLISHED rosters of it.
// An id outside the caller's reach, or unknown, is a 404. A roster's changing requests carry `version` (the roster's row version as last read): a stale
// one is 409 conflict. Every roster-changing route answers the whole roster ({ roster: Roster }). An entry on a roster belongs to the start date of its
// shift (a NIGHT shift to the day it starts).
//
// Staffing norms and scopes (E1, E2)
//   GET  /hr/roster-scopes                                  the scopes the caller may see, with whether they keep them and whether POST /hr/attendance/search accepts them (canReadAttendance): RosterScopesAnswer                [any of hr.roster.read, hr.staffing_norm.set]
//   GET  /hr/staffing-norms?unitId=|departmentId=&asOf=     the norms in force on asOf (default today) per shift, with the required number, and the history: StaffingNormsAnswer  [any of hr.roster.read, hr.staffing_norm.set; the service answers only the scope's keepers and the full readers, so a nurse who reads her unit's roster gets 404]
//   POST /hr/staffing-norms                        (IK)     set a norm (adds a row; history kept): setStaffingNormRequest -> 201 { norm: Norm }; 404 unknown unit or department; 403 outside the caller's scope; 422 shift not used by that scope  [hr.staffing_norm.set]
// Rosters (E3)
//   GET  /hr/rosters?unitId=&departmentId=&from=&to=&status=&cursor=   a page of rosters, latest week first (a unit's nurses: published rosters of their units only): RostersAnswer  [hr.roster.read]
//   POST /hr/rosters                               (IK)     make an empty DRAFT roster for a scope and a Monday: createRosterRequest -> 201 { roster: Roster }  [hr.roster.write]
//                                                           409 roster_exists { rosterId }; 422 roster_week_not_allowed (not a Monday, before this week, or over 8 weeks ahead); 403 outside the caller's scope
//   GET  /hr/rosters/:id                                    one roster: { roster: Roster } with entries, coverage, shortfalls, warnings and youCan    [hr.roster.read]
//   GET  /hr/rosters/:id/candidates                         the people the roster could take (rosterable staff of the scope, up to 500, by name): { staff: [StaffRef] }  [hr.roster.write]
//   POST /hr/rosters/:id/entries                   (IK)     add shifts to a DRAFT roster: addEntriesRequest -> { roster }   [hr.roster.write]
//                                                           409 roster_not_draft; 409 double_booked { entries }; 409 not_rosterable { entries }; 409 conflict (stale version). Warnings are in the answer, never refusals.
//   POST /hr/rosters/:id/entries/remove                     take shifts off a DRAFT roster: removeEntriesRequest -> { roster }; 409 roster_not_draft  [hr.roster.write]
//   POST /hr/rosters/:id/copy-from-previous        (IK)     copy last week's entries of people still rosterable into this empty DRAFT roster: copyRosterRequest -> { roster, copied, skipped }  [hr.roster.write]
//                                                           409 roster_not_draft; 409 conflict when the roster already has entries; copied and skipped count entries
//   POST /hr/rosters/:id/publish                            publish a DRAFT: publishRosterRequest -> { roster }  [hr.roster.write]
//                                                           409 roster_shortfall { shortfalls } unless every shortfall is acknowledged with a note of at least 10 characters; 409 roster_not_draft
//   POST /hr/rosters/:id/amend                     (IK)     change a PUBLISHED roster with a reason: amendRosterRequest -> { roster }  [hr.roster.write]
//                                                           an amendment that creates a new shortfall needs it acknowledged (409 roster_shortfall); entries added take source AMENDED; 409 double_booked, 409 not_rosterable; 409 roster_not_draft is NOT used here (a draft is edited with entries)
// Attendance (E4)
//   POST /hr/attendance/search                              the rostered shifts of published rosters in a date range with status, in, out and hours: AttendanceAnswer (a search over people, so a POST)  [hr.attendance.read]
//                                                           a head of department sees their department's; 422 when the range is over 31 days
//   POST /hr/attendance/imports                    (IK)     import the devices' punch file as CSV text in the body: importPunchesRequest -> 201 { import: ImportResult }  [hr.attendance.import]
//                                                           re-importing a file adds 0 punches; 413 punch_file_too_large { reason, limit }; the route's body limit is 6 MB (the JSON escaping of 2 MB of text)
//   GET  /hr/attendance/imports                             the last 50 imports (file name, counts, who, when; never the file): { imports: [ImportSummary] }  [hr.attendance.import]
//   POST /hr/attendance/punches                    (IK)     mark someone in or out by hand with a reason (one manual punch): manualPunchRequest -> 201 { punch: Punch }  [hr.attendance.mark]
//                                                           403 own_attendance; 422 punch_not_allowed { reason }; 404 a person outside the caller's scope
//   GET  /hr/units/:unitId/shift-staff                      the Staff this shift card of a unit: { card: ShiftStaffCard } (no leave reasons)   [any of hr.roster.read (that unit), hr.attendance.read]
// Leave (E5)
//   GET  /hr/me/leave                                       my own leave, newest first: { leave: [Leave] }                                           [login]
//   POST /hr/me/leave                              (IK)     ask for leave for myself: requestLeaveRequest -> 201 { leave: Leave, approvalRequest: ApprovalSummary } (kind hr.leave, title Leave)  [login]
//                                                           409 leave_overlaps { leaveId }; 422 leave_dates_not_allowed { reason }; 409 cover_unavailable { shifts } when a named cover is not free now
//   POST /hr/me/leave/cover-options                         my rostered shifts (draft and published) inside the dates with the people each could be covered by: coverOptionsRequest -> CoverOptionsAnswer  [login]
//   POST /hr/leave                                 (IK)     record leave for a staff member (for staff without a login too): recordLeaveRequest -> 201 { leave, approvalRequest }  [hr.leave.record]
//                                                           the maker is the HR user; the decider is chosen as for anyone (WF14)
//   POST /hr/leave/cover-options                            the same for any staff member: hrCoverOptionsRequest -> CoverOptionsAnswer             [hr.leave.record]
//   POST /hr/leave/search                                   leave by status, person and dates: leaveSearchRequest -> { leave: [Leave], nextCursor }  [any of hr.leave.record, hr.leave.approve, hr.roster.write]
//                                                           HR sees all; a decider sees the people they decide for (WF14); a roster keeper the people on their rosters. Reasons only where the reader may see them (WF16)
//   GET  /hr/leave/:id                                      one leave: { leave: Leave } to the person, HR (hr.leave.record) and the decider; 404 to anyone else
//   POST /hr/leave/:id/cancel                               cancel an APPROVED leave before its first day with a reason; its shifts are NOT restored (WF11): cancelLeaveRequest -> { leave }  [any of hr.leave.record, hr.roster.write for that roster]
//                                                           409 leave_not_cancellable
//   (A leave still WAITING is withdrawn by its maker through the approvals engine, POST /approvals/:id/withdraw; the leave becomes WITHDRAWN. Approving or rejecting is POST /approvals/:id/decide.)
// Shift swaps (E6)
//   GET  /hr/me/shifts?from=&to=                            my published shifts (default today to 27 days ahead; at most 56 days): MyShiftsAnswer    [login]
//   GET  /hr/me/swaps                                       swaps I proposed and swaps waiting for me, newest first: { swaps: [Swap] }              [login]
//   POST /hr/swaps/options                                  who a shift could be swapped with (people of the same roster not on leave, with their shifts): swapOptionsRequest -> SwapOptionsAnswer  [login]
//   POST /hr/swaps                                 (IK)     propose a swap for one of my published ON_DUTY shifts starting more than 2 hours from now: proposeSwapRequest -> 201 { swap: Swap }  [login]
//                                                           409 swap_unavailable { reason }; 404 an entry that is not mine or not on the partner's roster
//   POST /hr/swaps/:id/agree                                the OTHER person agrees: emptyRequest -> { swap, approvalRequest: ApprovalSummary } (kind hr.shift_swap, title Shift swap, decided by the roster's keeper)  [login]
//                                                           409 swap_not_open; only the partner (404 to anyone else); re-checks the swap
//   POST /hr/swaps/:id/decline                              the OTHER person declines: declineSwapRequest -> { swap }; 409 swap_not_open        [login]
//   POST /hr/swaps/:id/withdraw                             the proposer withdraws a PROPOSED swap: emptyRequest -> { swap }; once AGREED it is withdrawn by the PARTNER (who made the approval request) through POST /approvals/:id/withdraw: swap.youCan.withdraw is then true for the partner  [login]
//
// APPROVAL KINDS (platform/approvals; registered by the hr module). The detail of GET /approvals/:id is { leave: Leave, stale?: boolean, cannotApprove?: "cover_unavailable" }
// for hr.leave and { swap: Swap, stale?: boolean, cannotApprove?: "swap_unavailable" } for hr.shift_swap (leaveApprovalDetail, swapApprovalDetail below). Approving
// applies the change in the same transaction; a failed re-check refuses the approval with 409 cover_unavailable or swap_unavailable. Both require
// re-authentication (requiresRecentAuth). The permission pair is in WORKFORCE_KIND_PERMISSIONS; the decider is narrowed by canDecideFor and checkDecider (WF14, WF12).
//
// CONTRACT NOTES. Required staff = max(minimumStaff, ceil(active beds / patientsPerStaff)); a department, or a unit with no active beds, uses the minimum. Coverage
// rows exist only for the shifts that have a norm in force on that date. A shortfall created after publishing (a leave without cover, an amendment) shows with
// afterPublishing: true. A leave's `reason` is null for every reader but the person, HR and the decider; it is never on a roster, a card, a list another person
// sees, a log line or an approval summary. A leave's shifts list its rostered entries inside its dates (draft and published) with the named cover.
// Attendance rows use inAt and outAt for the first punch in and the last punch out. A list's `nextCursor` is opaque; null at the end.
import { z } from "zod";
import { daysBetween, isDateOnly } from "../dates.js";
import {
  ACK_NOTE_MAX,
  ACK_NOTE_MIN,
  COVER_SHIFTS_MAX,
  ENTRY_SOURCES,
  ENTRY_STATUSES,
  LEAVE_MAX_DAYS,
  LEAVE_REASON_MAX,
  LEAVE_STATUSES,
  LEAVE_TYPES,
  NORM_MINIMUM_STAFF_MAX,
  NORM_PATIENTS_PER_STAFF_MAX,
  ROSTER_ENTRIES_PER_REQUEST,
  ROSTER_SCOPE_KINDS,
  ROSTER_SHIFTS,
  ROSTER_STATUSES,
  SWAP_STATUSES,
  WARNING_KINDS,
  isMonday,
  shiftAllowedInScope,
} from "../roster-rules.js";
import { ATTENDANCE_FILTERS, ATTENDANCE_STATUSES, PUNCH_FILE_MAX_BYTES, PUNCH_REFUSALS, PUNCH_SOURCES } from "../attendance-rules.js";
import { emptyRequest, hold, listCursor, orNull, requiredText, rowVersion, textOrNull, uuid } from "./common.js";

export * from "../roster-rules.js";
export * from "../attendance-rules.js";

// ---- The approval kinds of this slice with their permission pairs (the maker is never the decider; the engine and the database refuse it)
export const WORKFORCE_APPROVAL_KINDS = Object.freeze({
  LEAVE: "hr.leave", // propose: any login with a staff record (self) or hr.leave.record (for someone); decide hr.leave.approve (narrowed by canDecideFor), re-authentication
  SHIFT_SWAP: "hr.shift_swap", // proposed by agreement of the partner; decide hr.swap.approve (the roster's keeper), re-authentication
});
export const WORKFORCE_KIND_PERMISSIONS = Object.freeze({
  [WORKFORCE_APPROVAL_KINDS.LEAVE]: Object.freeze({ propose: "hr.leave.record", approve: "hr.leave.approve" }),
  [WORKFORCE_APPROVAL_KINDS.SHIFT_SWAP]: Object.freeze({ propose: null, approve: "hr.swap.approve" }),
});

// ---- Field pieces
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const MONDAY_MESSAGE = "Choose a Monday";
const monday = z.string({ error: MONDAY_MESSAGE }).refine((s) => isDateOnly(s) && isMonday(s), hold(MONDAY_MESSAGE));
const shift = z.enum(ROSTER_SHIFTS, { error: "Choose Morning, Evening, Night or General" });
const INSTANT_MESSAGE = "Enter a date and time";
const instant = z.iso.datetime({ offset: true, error: INSTANT_MESSAGE }).transform((s) => new Date(s).toISOString());
const statusEnum = (list, message = "Choose a status") => z.enum(list, { error: message });
const idParams = (what) => z.object({ id: uuid(`Not a valid ${what} id`) }).strict();
const unitId = uuid("Choose the unit");
const departmentId = uuid("Choose the department");
const staffId = uuid("Choose the staff member");
const noRepeats = (list) => new Set(list).size === list.length;
const exactlyOneScope = (q) => (q.unitId === undefined) !== (q.departmentId === undefined);
const atMostOneScope = (q) => q.unitId === undefined || q.departmentId === undefined;
const ONE_SCOPE_MESSAGE = "Choose a unit or a department, not both and not neither";
const AT_MOST_ONE_SCOPE_MESSAGE = "Choose a unit or a department, not both";
const dateRange = (limitDays) => (q) => q.from === undefined || q.to === undefined || (q.from <= q.to && daysBetween(q.from, q.to) < limitDays);

// ---- Params
export const rosterIdParams = idParams("roster");
export const leaveIdParams = idParams("leave");
export const swapIdParams = idParams("swap");
export const unitIdParams = z.object({ unitId }).strict();

// ---- Staffing norms
/** GET /hr/staffing-norms?unitId=|departmentId=&asOf=: exactly one scope. */
export const staffingNormsQuery = z
  .object({ unitId: unitId.optional(), departmentId: departmentId.optional(), asOf: date.optional() })
  .strict()
  .refine(exactlyOneScope, { error: ONE_SCOPE_MESSAGE, path: ["unitId"] });

const patientsPerStaff = orNull(z.int({ error: `Enter whole patients per staff from 1 to ${NORM_PATIENTS_PER_STAFF_MAX}, or leave it empty` }).min(1, hold(`Enter 1 to ${NORM_PATIENTS_PER_STAFF_MAX}`)).max(NORM_PATIENTS_PER_STAFF_MAX, hold(`Enter 1 to ${NORM_PATIENTS_PER_STAFF_MAX}`)));
const minimumStaff = z.int({ error: `Enter the least staff, 0 to ${NORM_MINIMUM_STAFF_MAX}` }).min(0, hold(`Enter 0 to ${NORM_MINIMUM_STAFF_MAX}`)).max(NORM_MINIMUM_STAFF_MAX, hold(`Enter 0 to ${NORM_MINIMUM_STAFF_MAX}`));
/** POST /hr/staffing-norms: one unit or department, a shift, patients per staff (or empty), the least staff, and the date it applies from. A unit uses the three nursing shifts only. */
export const setStaffingNormRequest = z
  .object({ unitId: unitId.optional(), departmentId: departmentId.optional(), shift, patientsPerStaff: patientsPerStaff.default(null), minimumStaff, validFrom: date })
  .strict()
  .refine(exactlyOneScope, { error: ONE_SCOPE_MESSAGE, path: ["unitId"] })
  .refine((r) => shiftAllowedInScope(r.unitId !== undefined ? "UNIT" : "DEPARTMENT", r.shift), { error: "A unit roster uses Morning, Evening and Night only", path: ["shift"] })
  .refine((r) => r.patientsPerStaff !== null || r.minimumStaff > 0, { error: "Enter patients per staff or the least staff", path: ["minimumStaff"] });

// ---- Rosters
export const ROSTERS_PAGE_STATUSES = ROSTER_STATUSES;
/** GET /hr/rosters: weeks from..to (Mondays or any dates in them), at most one scope. */
export const rostersQuery = z
  .object({ unitId: unitId.optional(), departmentId: departmentId.optional(), from: date.optional(), to: date.optional(), status: statusEnum(ROSTER_STATUSES).optional(), cursor: listCursor.optional() })
  .strict()
  .refine(atMostOneScope, { error: AT_MOST_ONE_SCOPE_MESSAGE, path: ["unitId"] })
  .refine((q) => q.from === undefined || q.to === undefined || q.from <= q.to, { error: "The first date is after the last", path: ["from"] });

/** POST /hr/rosters. The week must be this week or up to 8 weeks ahead (checked by the server against the hospital date: 422 roster_week_not_allowed). */
export const createRosterRequest = z
  .object({ unitId: unitId.optional(), departmentId: departmentId.optional(), weekStart: monday })
  .strict()
  .refine(exactlyOneScope, { error: ONE_SCOPE_MESSAGE, path: ["unitId"] });

const entryToAdd = z.object({ staffId, date, shift }).strict();
const entryKey = (e) => `${e.staffId}|${e.date}|${e.shift}`;
const entriesToAdd = z.array(entryToAdd, { error: "Choose the shifts to add" }).max(ROSTER_ENTRIES_PER_REQUEST, hold(`At most ${ROSTER_ENTRIES_PER_REQUEST} shifts at a time`));
const entryIds = z.array(uuid("Not a valid shift"), { error: "Choose the shifts to take off" }).max(ROSTER_ENTRIES_PER_REQUEST, hold(`At most ${ROSTER_ENTRIES_PER_REQUEST} shifts at a time`));
/** POST /hr/rosters/:id/entries: each shift names a person, the date the shift starts and the shift; the server works out its start and end. */
export const addEntriesRequest = z
  .object({ version: rowVersion, entries: entriesToAdd.min(1, hold("Choose at least one shift")) })
  .strict()
  .refine((r) => noRepeats(r.entries.map(entryKey)), { error: "The same shift is listed twice", path: ["entries"] });
/** POST /hr/rosters/:id/entries/remove. */
export const removeEntriesRequest = z
  .object({ version: rowVersion, entryIds: entryIds.min(1, hold("Choose at least one shift")) })
  .strict()
  .refine((r) => noRepeats(r.entryIds), { error: "The same shift is listed twice", path: ["entryIds"] });
/** POST /hr/rosters/:id/copy-from-previous. */
export const copyRosterRequest = z.object({ version: rowVersion }).strict();

const ACK_MESSAGE = `Write why this shortfall is acceptable (at least ${ACK_NOTE_MIN} characters)`;
/** One shortfall acknowledged: the date, the shift and a note of 10 to 200 characters. */
export const shortfallAcknowledgement = z.object({ date, shift, note: requiredText(ACK_NOTE_MAX, ACK_NOTE_MIN, ACK_MESSAGE) }).strict();
const acknowledgements = z.array(shortfallAcknowledgement, { error: "Acknowledge each shortfall" }).max(400, hold("Too many acknowledgements"));
const noRepeatAcks = (list) => noRepeats(list.map((a) => `${a.date}|${a.shift}`));
/** POST /hr/rosters/:id/publish: the roster version and a note for every shortfall (409 roster_shortfall lists any missing). */
export const publishRosterRequest = z
  .object({ version: rowVersion, acknowledgements: acknowledgements.default([]) })
  .strict()
  .refine((r) => noRepeatAcks(r.acknowledgements), { error: "A shortfall is acknowledged twice", path: ["acknowledgements"] });
const AMEND_REASON_MESSAGE = "Write the reason for the change (at least 10 characters)";
/** POST /hr/rosters/:id/amend: shifts to add and entries to take off a PUBLISHED roster, with the reason (10 to 200 characters). */
export const amendRosterRequest = z
  .object({ version: rowVersion, reason: requiredText(200, 10, AMEND_REASON_MESSAGE), add: entriesToAdd.default([]), remove: entryIds.default([]), acknowledgements: acknowledgements.default([]) })
  .strict()
  .refine((r) => r.add.length + r.remove.length > 0, { error: "Add or take off at least one shift", path: ["add"] })
  .refine((r) => noRepeats(r.add.map(entryKey)) && noRepeats(r.remove), { error: "The same shift is listed twice", path: ["add"] })
  .refine((r) => noRepeatAcks(r.acknowledgements), { error: "A shortfall is acknowledged twice", path: ["acknowledgements"] });

// ---- Attendance
export const ATTENDANCE_SEARCH_DAYS = 31;
const cursor = listCursor.optional();
/** POST /hr/attendance/search: a scope (neither = everything the caller may see), the date range (at most 31 days) and a filter. */
export const attendanceSearchRequest = z
  .object({ unitId: unitId.optional(), departmentId: departmentId.optional(), from: date, to: date, filter: statusEnum(ATTENDANCE_FILTERS, "Choose All, Absent or Late").default("ALL"), cursor })
  .strict()
  .refine(atMostOneScope, { error: AT_MOST_ONE_SCOPE_MESSAGE, path: ["unitId"] })
  .refine(dateRange(ATTENDANCE_SEARCH_DAYS), { error: `Choose a range of at most ${ATTENDANCE_SEARCH_DAYS} days, first date first`, path: ["to"] });

const FILE_NAME_MESSAGE = "Enter the file's name";
/** POST /hr/attendance/imports: the file name (kept) and the CSV text (not kept; at most 2 MB; the rows and bytes are counted by parsePunchCsv). */
export const importPunchesRequest = z
  .object({
    fileName: requiredText(120, 1, FILE_NAME_MESSAGE),
    // The file is text read by parsePunchCsv, which refuses a bad cell row by row; only NUL is refused outright (a database text column cannot hold it).
    csv: z.string({ error: "Choose the punch file" }).min(1, hold("The file is empty")).max(PUNCH_FILE_MAX_BYTES, hold("The file is over 2 MB")).refine((s) => !s.includes("\u0000"), hold("This is not a text file")),
  })
  .strict();
/** POST /hr/attendance/punches: one manual punch (in or out is decided by the match: first punch in, last punch out) with a reason; never for yourself. */
export const manualPunchRequest = z.object({ staffId, punchedAt: instant, reason: requiredText(200, 5, "Write the reason (at least 5 characters)") }).strict();

// ---- Leave
const reasonField = textOrNull(LEAVE_REASON_MAX).default(null);
const cover = z.object({ entryId: uuid("Choose the shift"), coverStaffId: uuid("Choose the cover") }).strict();
const covers = z.array(cover, { error: "Choose the covers" }).max(COVER_SHIFTS_MAX, hold("Too many covers"));
const leaveType = z.enum(LEAVE_TYPES, { error: "Choose Casual, Sick, Earned, Maternity or Other" });
const leaveFields = {
  type: leaveType,
  from: date,
  to: date,
  reason: reasonField,
  covers: covers.default([]),
};
const leaveChecks = (schema) =>
  schema
    .refine((r) => r.to >= r.from, { error: "The last day is before the first day", path: ["to"] })
    .refine((r) => r.to < r.from || daysBetween(r.from, r.to) + 1 <= LEAVE_MAX_DAYS, { error: `Leave is at most ${LEAVE_MAX_DAYS} days`, path: ["to"] })
    .refine((r) => noRepeats(r.covers.map((c) => c.entryId)), { error: "A shift has two covers", path: ["covers"] });
/** POST /hr/me/leave: leave for MYSELF (the staff id is the session's). Dates against the hospital date (sick from 7 days back, else from today) are checked by the server (422 leave_dates_not_allowed). */
export const requestLeaveRequest = leaveChecks(z.object(leaveFields).strict());
/** POST /hr/leave: HR records leave for a staff member. */
export const recordLeaveRequest = leaveChecks(z.object({ staffId, ...leaveFields }).strict());
/** POST /hr/leave/:id/cancel. */
export const cancelLeaveRequest = z.object({ reason: requiredText(200, 5, "Write the reason (at least 5 characters)") }).strict();
/** POST /hr/leave/search: every filter is optional; the dates select leave overlapping them. */
export const leaveSearchRequest = z
  .object({ status: statusEnum(LEAVE_STATUSES).optional(), staffId: staffId.optional(), from: date.optional(), to: date.optional(), cursor })
  .strict()
  .refine((q) => q.from === undefined || q.to === undefined || q.from <= q.to, { error: "The first date is after the last", path: ["from"] });
const coverRange = (q) => q.to >= q.from && daysBetween(q.from, q.to) + 1 <= LEAVE_MAX_DAYS;
const COVER_RANGE_MESSAGE = `Choose dates of at most ${LEAVE_MAX_DAYS} days, first day first`;
/** POST /hr/me/leave/cover-options. */
export const coverOptionsRequest = z.object({ from: date, to: date }).strict().refine(coverRange, { error: COVER_RANGE_MESSAGE, path: ["to"] });
/** POST /hr/leave/cover-options (HR). */
export const hrCoverOptionsRequest = z.object({ staffId, from: date, to: date }).strict().refine(coverRange, { error: COVER_RANGE_MESSAGE, path: ["to"] });

// ---- Swaps and my shifts
/** GET /hr/me/shifts?from=&to=: both or neither (default today to 27 days ahead); at most 56 days. */
export const myShiftsQuery = z
  .object({ from: date.optional(), to: date.optional() })
  .strict()
  .refine((q) => (q.from === undefined) === (q.to === undefined), { error: "Give both dates or neither", path: ["from"] })
  .refine((q) => q.from === undefined || (q.from <= q.to && daysBetween(q.from, q.to) < 56), { error: "Choose at most 56 days, first date first", path: ["to"] });
/** POST /hr/swaps/options: the proposer's own published shift. */
export const swapOptionsRequest = z.object({ entryId: uuid("Choose the shift") }).strict();
/**
 * POST /hr/swaps. Exchange: partnerEntryId is the partner's shift on the same roster. Take over: partnerEntryId is null and the partner takes mine.
 * The proposer is the session's staff member.
 */
export const proposeSwapRequest = z.object({ entryId: uuid("Choose your shift"), partnerStaffId: uuid("Choose the other person"), partnerEntryId: orNull(uuid("Choose the other shift")).default(null) }).strict();
/** POST /hr/swaps/:id/decline. */
export const declineSwapRequest = z.object({ note: textOrNull(200).default(null) }).strict();
/** POST /hr/swaps/:id/agree and /withdraw take no fields. */
export const swapActionRequest = emptyRequest;

// ===================================================================================================================================================
// ANSWERS (the screens read these; extra fields from a newer server are ignored)
const iso = z.string();
const nullableIso = z.string().nullable();
const idString = z.string();

export const staffRef = z.object({ id: idString, fullName: z.string(), employeeNo: z.string(), designation: z.string().nullable() });
export const scopeRef = z.object({
  kind: z.enum(ROSTER_SCOPE_KINDS),
  id: idString,
  code: z.string().nullable(),
  name: z.string(),
  unitKind: z.string().nullable(), // WARD, ICU, EMERGENCY, OT or OPD for a unit; null for a department
});

export const rosterEntry = z.object({
  id: idString,
  staff: staffRef,
  date: z.string(),
  shift: z.enum(ROSTER_SHIFTS),
  startsAt: iso,
  endsAt: iso,
  status: z.enum(ENTRY_STATUSES),
  source: z.enum(ENTRY_SOURCES),
  note: z.string().nullable(), // never a leave reason
  leaveId: idString.nullable(), // the approved leave that made it ON_LEAVE or a COVER (the id only)
});
export const coverageRow = z.object({ date: z.string(), shift: z.enum(ROSTER_SHIFTS), required: z.number().int(), rostered: z.number().int() });
export const shortfallRow = coverageRow.extend({
  acknowledged: z.boolean(),
  note: z.string().nullable(), // the acknowledgement's note
  afterPublishing: z.boolean(), // created by a leave without cover or an amendment after publishing
});
export const rosterWarning = z.object({
  kind: z.enum(WARNING_KINDS),
  staffId: idString,
  staffName: z.string(),
  date: z.string().nullable(),
  shift: z.enum(ROSTER_SHIFTS).nullable(),
  hours: z.number().nullable(),
});
export const shortfallAcknowledgementRow = z.object({ date: z.string(), shift: z.enum(ROSTER_SHIFTS), required: z.number().int(), rostered: z.number().int(), note: z.string(), byName: z.string(), at: iso });
export const rosterYouCan = z.object({ write: z.boolean(), publish: z.boolean(), amend: z.boolean(), mark: z.boolean() });

export const rosterSummary = z.object({
  id: idString,
  scope: scopeRef,
  weekStart: z.string(),
  status: z.enum(ROSTER_STATUSES),
  version: z.number().int(),
  entryCount: z.number().int(),
  shortfallCount: z.number().int(), // unacknowledged shortfalls
  publishedAt: nullableIso,
});
export const roster = z.object({
  id: idString,
  scope: scopeRef,
  weekStart: z.string(),
  status: z.enum(ROSTER_STATUSES),
  version: z.number().int(),
  publishedAt: nullableIso,
  publishedByName: z.string().nullable(),
  activeBeds: z.number().int().nullable(), // null for a department
  entries: z.array(rosterEntry),
  coverage: z.array(coverageRow), // every shift with a norm: required against rostered
  shortfalls: z.array(shortfallRow), // coverage where rostered < required
  warnings: z.array(rosterWarning),
  acknowledgements: z.array(shortfallAcknowledgementRow),
  youCan: rosterYouCan,
});
export const rosterAnswer = z.object({ roster });
export const rostersAnswer = z.object({ rosters: z.array(rosterSummary), nextCursor: z.string().nullable() });
export const copyRosterAnswer = z.object({ roster, copied: z.number().int(), skipped: z.number().int() });
export const candidatesAnswer = z.object({ staff: z.array(staffRef) });

export const rosterScopeRow = scopeRef.extend({ activeBeds: z.number().int().nullable(), canWrite: z.boolean(), canSetNorms: z.boolean(), canReadAttendance: z.boolean().optional() });
export const rosterScopesAnswer = z.object({ scopes: z.array(rosterScopeRow) });

export const staffingNorm = z.object({
  id: idString,
  shift: z.enum(ROSTER_SHIFTS),
  patientsPerStaff: z.number().int().nullable(),
  minimumStaff: z.number().int(),
  validFrom: z.string(),
  required: z.number().int(), // requiredStaff(norm, activeBeds) now
  setByName: z.string().nullable(),
  setAt: iso,
});
export const staffingNormsAnswer = z.object({
  scope: scopeRef,
  activeBeds: z.number().int().nullable(),
  asOf: z.string(),
  norms: z.array(staffingNorm), // the norm in force per shift on asOf
  history: z.array(staffingNorm), // every row, newest first
  youCan: z.object({ set: z.boolean() }),
});
export const setStaffingNormAnswer = z.object({ norm: staffingNorm });

export const attendanceRow = z.object({
  entryId: idString,
  rosterId: idString,
  date: z.string(),
  shift: z.enum(ROSTER_SHIFTS),
  startsAt: iso,
  endsAt: iso,
  staff: staffRef,
  scopeName: z.string(),
  status: z.enum(ATTENDANCE_STATUSES),
  leftEarly: z.boolean(),
  inAt: nullableIso,
  outAt: nullableIso,
  minutes: z.number().int().nullable(),
  hours: z.number().nullable(),
  markedByHand: z.boolean(), // a manual punch is among the matched ones
  canMark: z.boolean(),
});
export const attendanceAnswer = z.object({ rows: z.array(attendanceRow), nextCursor: z.string().nullable() });
export const punchRow = z.object({ id: idString, staffId: idString, punchedAt: iso, source: z.enum(PUNCH_SOURCES), reason: z.string().nullable(), recordedByName: z.string().nullable() });
export const punchAnswer = z.object({ punch: punchRow });
export const refusedPunchRow = z.object({ line: z.number().int(), reason: z.enum(PUNCH_REFUSALS) });
export const importSummary = z.object({ id: idString, fileName: z.string(), added: z.number().int(), alreadyThere: z.number().int(), refused: z.number().int(), byName: z.string().nullable(), at: iso });
export const importResult = importSummary.extend({ refusedRows: z.array(refusedPunchRow), refusedRowsShown: z.number().int() }); // refusedRows: at most 200, by line number
export const importAnswer = z.object({ import: importResult });
export const importsAnswer = z.object({ imports: z.array(importSummary) });

export const shiftStaffMember = z.object({ staffId: idString, fullName: z.string(), designation: z.string().nullable(), status: z.enum(ATTENDANCE_STATUSES), inAt: nullableIso });
/** The Staff this shift card: the unit's current shift, its rostered staff with status (ON_LEAVE shows "On leave", never why), and how many are required. */
export const shiftStaffCard = z.object({
  unit: z.object({ id: idString, name: z.string() }),
  date: z.string(),
  shift: z.enum(ROSTER_SHIFTS),
  startsAt: iso,
  endsAt: iso,
  rosterPublished: z.boolean(), // false: there is no published roster for this week, so no staff are listed
  required: z.number().int().nullable(),
  staff: z.array(shiftStaffMember),
  absentCount: z.number().int(),
});
export const shiftStaffAnswer = z.object({ card: shiftStaffCard });

// ---- Leave and swaps
export const leaveShift = z.object({
  entryId: idString,
  rosterId: idString,
  scopeName: z.string(),
  date: z.string(),
  shift: z.enum(ROSTER_SHIFTS),
  startsAt: iso,
  endsAt: iso,
  cover: staffRef.nullable(), // the named cover, if any
});
export const leaveYouCan = z.object({ cancel: z.boolean(), decide: z.boolean() });
export const leave = z.object({
  id: idString,
  staff: staffRef,
  type: z.enum(LEAVE_TYPES),
  from: z.string(),
  to: z.string(),
  status: z.enum(LEAVE_STATUSES),
  reason: z.string().nullable(), // only for the person, HR and the decider; null for everyone else (WF16)
  requestedByName: z.string(),
  requestedByYou: z.boolean(),
  shifts: z.array(leaveShift),
  uncoveredCount: z.number().int(), // rostered shifts inside the leave with no cover named
  approvalRequestId: idString.nullable(),
  decidedByName: z.string().nullable(),
  decidedAt: nullableIso,
  cancelReason: z.string().nullable(), // seen by the same readers as `reason`
  createdAt: iso,
  youCan: leaveYouCan,
});
export const leaveAnswer = z.object({ leave });
export const leaveRequestedAnswer = z.object({ leave, approvalRequest: z.object({ id: idString }).passthrough() });
export const leavesAnswer = z.object({ leave: z.array(leave), nextCursor: z.string().nullable() });
export const myLeaveAnswer = z.object({ leave: z.array(leave) });
export const leaveApprovalDetail = z.object({ leave, stale: z.boolean().optional(), cannotApprove: z.literal("cover_unavailable").optional() });

export const coverOptionShift = z.object({
  entryId: idString,
  rosterId: idString,
  scopeName: z.string(),
  date: z.string(),
  shift: z.enum(ROSTER_SHIFTS),
  startsAt: iso,
  endsAt: iso,
  published: z.boolean(),
  options: z.array(staffRef), // free, rosterable people the same roster could take for this shift
});
export const coverOptionsAnswer = z.object({ staff: staffRef, shifts: z.array(coverOptionShift) });

export const swapEntryRef = z.object({ entryId: idString, rosterId: idString, scopeName: z.string(), date: z.string(), shift: z.enum(ROSTER_SHIFTS), startsAt: iso, endsAt: iso });
export const swapYouCan = z.object({ agree: z.boolean(), decline: z.boolean(), withdraw: z.boolean() });
export const swap = z.object({
  id: idString,
  status: z.enum(SWAP_STATUSES),
  proposer: staffRef,
  partner: staffRef,
  give: swapEntryRef, // the proposer's shift
  take: swapEntryRef.nullable(), // the partner's shift in an exchange; null when the partner takes over the proposer's shift
  approvalRequestId: idString.nullable(),
  decidedByName: z.string().nullable(),
  createdAt: iso,
  youCan: swapYouCan,
});
export const swapAnswer = z.object({ swap });
export const swapAgreedAnswer = z.object({ swap, approvalRequest: z.object({ id: idString }).passthrough() });
export const swapsAnswer = z.object({ swaps: z.array(swap) });
export const swapApprovalDetail = z.object({ swap, stale: z.boolean().optional(), cannotApprove: z.literal("swap_unavailable").optional() });
export const swapPartnerOption = z.object({ staff: staffRef, shifts: z.array(swapEntryRef) }); // the partner's own ON_DUTY shifts on the same roster, for an exchange
export const swapOptionsAnswer = z.object({ entry: swapEntryRef, partners: z.array(swapPartnerOption) });

export const myShift = z.object({
  entryId: idString,
  rosterId: idString,
  scopeName: z.string(),
  date: z.string(),
  shift: z.enum(ROSTER_SHIFTS),
  startsAt: iso,
  endsAt: iso,
  status: z.enum(ENTRY_STATUSES),
  source: z.enum(ENTRY_SOURCES),
  youCan: z.object({ proposeSwap: z.boolean() }), // ON_DUTY and starting more than 2 hours from now, with no swap open on it
});
export const myShiftsAnswer = z.object({ staff: staffRef, from: z.string(), to: z.string(), shifts: z.array(myShift) });

