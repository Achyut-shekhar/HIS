// Request schemas for radiology (Phase 1 slice 12,
// docs/decisions/0016-radiology.md, API table), shared by the API and the
// web app. Every object is strict: an unknown key (a price, a status, an
// accession number, an end time, a creatinine value) is a 422. The server decides
// times, statuses, accession numbers and the contrast check. Timestamps in
// requests carry a zone (instants); dates are YYYY-MM-DD hospital dates.
// Creatinine travels as a decimal STRING ("1.2").
//
// The answers (the API builds them in one place each; times are UTC ISO strings, dates YYYY-MM-DD;
// no patient data is ever in a URL). Person: { staffId, fullName }.
// PatientBrief: { id, uhid, fullName, sex, ageText, ageEstimated }. Modality: MODALITIES.
//
// Machine: { id, version, code, name, modality, active }
// Downtime: { id, version, machineId, from, to, reason, endedAt: instant|null, createdBy: Person }
//
// POST /radiology/to-book/search -> { items: [{ orderItemId, encounterId, visitNo, serviceDate, serviceName, modality,
//     slotMinutes, usesContrast, clinicalQuestion, priority: "ROUTINE"|"URGENT", patient: PatientBrief, doctor: { fullName },
//     state: TO_BOOK_STATES, contrast: { status: CONTRAST_CHECK_STATUSES, creatinine: { value, at, fromUhid? } | null } | null,
//     cancelledBooking: { cancelledAt, reason } | null, missedBooking: { missedAt } | null }], nextCursor }       Urgent first.
//   missedBooking: an earlier booking of the study was marked "Did not come"; the study is back in To book.
//
// POST /radiology/calendar -> { date, hours: { opensAt, closesAt },
//     machines: [{ machine: Machine, bookings: [BookingCell], downtime: [Downtime], free: [{ startsAt, endsAt }],
//                  machineMinutes }] }
//   BookingCell: { id, version, accession, status: BOOKING_STATUSES, startsAt, endsAt, studyName, modality, orderCancelled: boolean,
//     patient: PatientBrief }   machineMinutes: minutes of STARTED..FINISHED studies that day (machine hours).
//
// POST /radiology/bookings (201, Idempotency-Key) -> { booking: Booking, slip: Slip }
//   Booking: { id, version, accession, status, orderItemId, encounterId, machine: { id, code, name, modality }, startsAt, endsAt,
//     studyName, modality, usesContrast, slotMinutes, clinicalQuestion, cancelReason: string|null, orderCancelled: boolean,
//     idConfirmedAt: instant|null, idConfirmedBy: Person|null, consentAt: instant|null, consentBy: Person|null,
//     startedAt: instant|null, finishedAt: instant|null, patient: PatientBrief, doctor: { fullName } }
// POST /radiology/bookings/:id/reschedule, /cancel, /no-show -> { booking: Booking }
// GET  /radiology/bookings/:id/slip -> { slip: Slip }
//   Slip: { hospitalName, accession, patient: { fullName, uhid, ageText, sex }, studyName, modality, machineName,
//           startsAt, endsAt, preparation: string|null, usesContrast, printedAt }
//
// GET  /radiology/machines -> { machines: [Machine] }   (calendar.read or machine.manage; inactive ones included)
// POST /radiology/machines (201, Idempotency-Key) and PUT /radiology/machines/:id -> { machine: Machine }
// POST /radiology/machines/:id/downtime (201, Idempotency-Key) and .../downtime/:downtimeId/end -> { downtime: Downtime }
//
// POST /radiology/today/search -> { date, studies: [{ bookingId, version, accession, status, startsAt, endsAt, studyName,
//     modality, usesContrast, machine: { id, code, name }, patient: PatientBrief, clinicalQuestion, priority,
//     idConfirmed: boolean, consentRecorded: boolean, orderCancelled: boolean,
//     contrast: { status: CONTRAST_CHECK_STATUSES, creatinine: { value, at, fromUhid? } | null } | null }], nextCursor }
// POST /radiology/studies/:bookingId/check-in, /consent, /start, /finish -> { booking: Booking }
//   (start stores the contrast check on the study: creatinine value, its date and the lab report version)
//
// POST /radiology/reporting/search -> { studies: [{ bookingId, version, accession, studyName, modality, patient: PatientBrief,
//     doctor: { fullName }, finishedAt, hasDraft: boolean, critical: boolean, releasedAt: instant|null, latestVersionNo: number|null,
//     priority }], nextCursor }
// GET  /radiology/studies/:bookingId/report-draft and PUT (same body back) -> { draft: Draft }
//   Draft: { bookingId, version, accession, studyName, modality, clinicalQuestion, patient: PatientBrief, technique, findings,
//     impression, critical: boolean, templateFilled: boolean (nothing saved yet: the text is the template's), savedAt: instant|null,
//     savedBy: Person|null, released: boolean, versions: [{ versionNo, releasedAt, amendReason }] }
// POST /radiology/studies/:bookingId/release (201) and /amend (201) -> { draft: Draft, report: ReportSummary, critical: { id } | null }
//   ReportSummary: { versionNo, releasedAt }
//
// GET  /radiology/visits/:encounterId/imaging -> { visitId, studies: [{ orderItemId, name, modality, usesContrast,
//       status: IMAGING_STATUS_WORDS, statusText, booking: { startsAt, machineName, text } | null, accession: string|null,
//       contrast: { status: CONTRAST_CHECK_STATUSES, text, creatinine: { value, at, fromUhid? } | null } | null,
//       released: ReportView | null, criticalPending: boolean (finished, critical draft not released: never the text),
//       critical: { id, status: "open"|"overdue"|"closed", acknowledgeable: boolean } | null, pacsUrl: string|null,
//       pacsSearchText: string|null }] }
//   pacsUrl is set when PACS_VIEWER_URL_TEMPLATE is; else pacsSearchText is "Search the PACS for accession RD-...".
//   The OPD nurse (radiology.status.read only) gets the same list with released, pacsUrl always null and criticalPending false.
//   Writes an access event for a reader of reports.
// GET  /radiology/studies/:bookingId/report?version= -> { report: ReportView }   Writes an access event.
//   ReportView: { versionNo, latestVersionNo, amended: boolean, amendReason, releasedAt, hospitalName, accession,
//     patient: PatientBrief, studyName, modality, clinicalQuestion, technique, findings, impression, critical: boolean,
//     doctor: { fullName }, performedAt: instant (startedAt), releasedBy: Person, versions: [{ versionNo, releasedAt, amendReason }] }
//
// POST /radiology/critical/search -> the lab's { entries, overdueCount, nextCursor } with each entry
//     { id, source: "RADIOLOGY", status, openedAt, ageMinutes, testName (the study), parameter: null, value: null (never report text),
//       flag: null, patient, doctor, verifiedBy: Person (the releasing radiologist), closedAt, closedHow, recipient, bookingId }
// POST /radiology/critical/:id/communication (201) and /acknowledge -> { entry }
// GET  /opd/visits/:id/contrast-check -> { check: { status: CONTRAST_CHECK_STATUSES, text, creatinine: { value, at, fromUhid? } | null } }
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import { MACHINE_CODE_PATTERN, MAX_CALENDAR_MACHINES, MAX_DOWNTIME_DAYS, MAX_REPORT_FINDINGS, MAX_REPORT_IMPRESSION, MAX_REPORT_TECHNIQUE, MODALITIES, REPORTING_TABS } from "../radiology-rules.js";
import { HIDDEN, HIDDEN_MESSAGE, hold, listCursor, requiredText, rowVersion, uuid } from "./common.js";
import { communicationRequest, criticalIdParams, criticalSearchRequest, reportQuery } from "./lab.js";

export * from "../radiology-rules.js";
export { communicationRequest, criticalIdParams, criticalSearchRequest, reportQuery };
export { acknowledgeRequest } from "./lab.js";

// ---- Params
export const bookingIdParams = z.object({ id: uuid("Not a valid booking id") }).strict();
export const studyBookingParams = z.object({ bookingId: uuid("Not a valid booking id") }).strict();
export const machineIdParams = z.object({ id: uuid("Not a valid machine id") }).strict();
export const downtimeParams = z.object({ id: uuid("Not a valid machine id"), downtimeId: uuid("Not a valid downtime id") }).strict();
export const imagingEncounterParams = z.object({ encounterId: uuid("Not a valid visit id") }).strict();

const isoInstant = z
  .string({ error: "Enter the time as a date and time" })
  .refine(
    (s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(s) && isDateOnly(s.slice(0, 10)) && !Number.isNaN(Date.parse(s)),
    hold("Enter the time as a date and time with its zone"),
  );
const dateOnly = z.string({ error: "Choose the date" }).refine(isDateOnly, hold("Enter the date as YYYY-MM-DD"));
const reason = requiredText(200, 5, "Write the reason (at least 5 characters)");

// ---- Booking
/** POST /radiology/to-book/search */
export const toBookSearchRequest = z.object({ cursor: listCursor.optional() }).strict();

/** POST /radiology/calendar: a hospital date (any day; past days show machine hours) and optionally some machines. */
export const calendarRequest = z
  .object({
    date: dateOnly,
    machineIds: z
      .array(uuid("Not a valid machine id"), { error: "Choose the machines" })
      .min(1, "Choose at least one machine")
      .max(MAX_CALENDAR_MACHINES, `At most ${MAX_CALENDAR_MACHINES} machines`)
      .refine((l) => new Set(l).size === l.length, hold("A machine is listed twice"))
      .optional(),
  })
  .strict();

/** POST /radiology/bookings (Idempotency-Key). The slot length comes from the study; the server checks hours, window and overlap. */
export const bookRequest = z.object({ orderItemId: uuid("Not a valid order item id"), machineId: uuid("Not a valid machine id"), startsAt: isoInstant }).strict();
/** POST /radiology/bookings/:id/reschedule */
export const rescheduleRequest = z.object({ version: rowVersion, machineId: uuid("Not a valid machine id"), startsAt: isoInstant }).strict();
/** POST /radiology/bookings/:id/cancel (needs a reason) */
export const cancelBookingRequest = z.object({ version: rowVersion, reason }).strict();
/** POST /radiology/bookings/:id/no-show, and the study steps consent, start, finish */
export const bookingVersionRequest = z.object({ version: rowVersion }).strict();
export const noShowRequest = bookingVersionRequest;
export const consentRequest = bookingVersionRequest;
export const startRequest = bookingVersionRequest;
export const finishRequest = bookingVersionRequest;

// ---- Machines
const machineName = requiredText(60, 2, "Enter the machine's name");
/** POST /radiology/machines (Idempotency-Key). The code is upper-cased and cannot change later. */
export const machineCreateRequest = z
  .object({
    code: z
      .string({ error: "Enter the machine code" })
      .overwrite((s) => s.trim().toUpperCase())
      .refine((s) => MACHINE_CODE_PATTERN.test(s), hold("Use 2 to 12 letters, digits or dashes, starting with a letter, like CT-1")),
    name: machineName,
    modality: z.enum(MODALITIES, { error: "Choose the modality" }),
  })
  .strict();
/** PUT /radiology/machines/:id: the name and the active flag; the code and modality do not change. */
export const machineUpdateRequest = z.object({ version: rowVersion, name: machineName, active: z.boolean({ error: "Choose active or not" }) }).strict();

/** POST /radiology/machines/:id/downtime (Idempotency-Key): a period of at most 30 days with a reason. The server refuses one over a booking. */
export const downtimeRequest = z
  .object({ from: isoInstant, to: isoInstant, reason: requiredText(200, 3, "Write the reason (at least 3 characters)") })
  .strict()
  .superRefine((v, ctx) => {
    const a = Date.parse(v.from);
    const b = Date.parse(v.to);
    if (!(b > a)) ctx.addIssue({ code: "custom", message: "The end must be after the start", path: ["to"] });
    else if (b - a > MAX_DOWNTIME_DAYS * 86_400_000) ctx.addIssue({ code: "custom", message: `Downtime is at most ${MAX_DOWNTIME_DAYS} days`, path: ["to"] });
  });
/** POST /radiology/machines/:id/downtime/:downtimeId/end */
export const downtimeEndRequest = z.object({ version: rowVersion }).strict();

// ---- Performing
/** POST /radiology/today/search */
export const todaySearchRequest = z.object({ machineId: uuid("Not a valid machine id").optional(), cursor: listCursor.optional() }).strict();
/** POST /radiology/studies/:bookingId/check-in: the server requires idChecked to be literally true. */
export const checkInRequest = z
  .object({ version: rowVersion, idChecked: z.literal(true, { error: "Confirm the patient's name and UHID with the patient first" }) })
  .strict();

// ---- Reports
/** POST /radiology/reporting/search */
export const reportingSearchRequest = z.object({ tab: z.enum(REPORTING_TABS, { error: "Choose a list" }), cursor: listCursor.optional() }).strict();

/** Report text keeps its line breaks (CRLF becomes LF, the edges are trimmed); other hidden characters are refused. */
const reportText = (max, required) =>
  z
    .string({ error: "Enter the text" })
    .overwrite((s) => s.replace(/\r\n?/g, "\n").replace(/\t/g, " ").trim())
    .refine((s) => !HIDDEN.test(s.replace(/[\n\t]/g, " ")), hold(HIDDEN_MESSAGE))
    .refine((s) => s.length <= max, hold(`Use at most ${max} characters`))
    .refine((s) => !required || s.length > 0, hold("This section cannot be empty"));
const sections = (required) => ({
  technique: reportText(MAX_REPORT_TECHNIQUE, required),
  findings: reportText(MAX_REPORT_FINDINGS, required),
  impression: reportText(MAX_REPORT_IMPRESSION, required),
  critical: z.boolean({ error: "Say whether there is a critical finding" }),
});
/** PUT /radiology/studies/:bookingId/report-draft: any section may be empty while drafting; release needs all three. */
export const saveDraftRequest = z.object({ version: rowVersion, ...sections(false) }).strict();
/** POST /radiology/studies/:bookingId/release */
export const releaseRequest = z.object({ version: rowVersion }).strict();
/** POST /radiology/studies/:bookingId/amend (Idempotency-Key): the reason and every section as amended (none empty). */
export const amendRequest = z.object({ version: rowVersion, reason, ...sections(true) }).strict();
