// Request schemas for the visit outcome and the admission requests (Phase 1
// slice 7, docs/decisions/0010-visit-outcome.md, section 4), shared by
// the API and the web app. Every object is strict: an unknown key (status,
// referralId on the outcome, requestedAt, ...) is a 422. Nothing here carries
// a price. Messages never repeat the typed value.
//
// The answers (the API builds them in one place each):
//
// Outcome (GET and PUT /opd/visits/:id/outcome): { visitId, outcome: null | {
//     kind: OUTCOME_KINDS, version, followUpDate: "YYYY-MM-DD" | null,
//     referral: null | { id, status: REFERRAL_STATUSES, department: { id, name },
//                        doctor: { staffId, fullName } | null, reason? },
//     admission: null | { id, status: ADMISSION_STATUSES, department: { id, name },
//                         consultant: { staffId, fullName }, wardType, urgency,
//                         diagnosis?: { code, text }, note? },
//     note?, decidedAt, decidedBy: { fullName } } }
//   reason, diagnosis and the notes only for holders of opd.note.read (front office never gets them).
//
// Follow-ups (GET /opd/follow-ups?date=): { date, followUps: [{ visitId, patient: { id, uhid, fullName },
//   department: { id, name }, doctor: { staffId, fullName }, hasVisitOnDate,
//   appointment: { id, date, slotStart } | null }] }
//   appointment (slice 18): a live appointment of the patient (or their merged records) with that doctor on or after the date.
//
// Referrals (GET /opd/referrals?status=): { referrals: [{ id, version, patient: { id, uhid, fullName },
//   toDepartment: { id, name }, toDoctor: { staffId, fullName } | null, fromDoctor: { fullName }, referredOn,
//   appointment: { id, date, slotStart } | null }] }
//   (no reason; appointment: the live appointment made from this referral, slice 18)
//
// Admission requests (GET /inpatient/admission-requests?status=): { requests: [{ id, version, status,
//   patient: { id, uhid, fullName, ageText, sex }, department: { id, name }, consultant: { staffId, fullName },
//   wardType, urgency, diagnosis: { code, text }, requestedAt, waitingMinutes }] }
//   urgent first, then oldest; waitingMinutes counts to the desk's action once handled.
// One request (GET /inpatient/admission-requests/:id; admitted and cancel answer it too): { request: as above
//   plus { note, handledAt, handledBy, externalIpNumber, cancelReason } }
//
// Rejections: 404 when the caller is not the visit's doctor; 409 invalid_state { status }, conflict,
//   outcome_required (finishing without an outcome); 422 on a date out of range, a referral to the visit's own
//   department, or a consultant who is not an eligible doctor of the chosen department.
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import { icd10Code } from "./clinical.js";
import { hold, noteText, orNull, requiredText, rowVersion, textOrNull, uuid } from "./common.js";

export const OUTCOME_KINDS = Object.freeze(["NONE", "FOLLOW_UP", "REFERRAL", "ADMISSION"]);
export const REFERRAL_STATUSES = Object.freeze(["OPEN", "VISITED", "CANCELLED"]);
export const ADMISSION_STATUSES = Object.freeze(["REQUESTED", "ADMITTED", "ADMITTED_EXTERNALLY", "CANCELLED"]);
/** Fixed for now; bed classes come with the inpatient phase. */
export const WARD_TYPES = Object.freeze(["GENERAL", "SEMI_PRIVATE", "PRIVATE", "ICU", "HDU"]);
export const ADMISSION_URGENCIES = Object.freeze(["ROUTINE", "URGENT"]);
/** A follow-up date is after the visit's service date and at most this many days ahead of it. */
export const FOLLOW_UP_MAX_DAYS = 365;
export const OUTCOME_NOTE_MAX = 500;
export const REFERRAL_REASON_MAX = 500;
export const DIAGNOSIS_TEXT_MAX = 200;
export const EXTERNAL_IP_NUMBER_MAX = 30;

const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const dateOnly = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));

// ---- Params and queries
export const admissionRequestIdParams = z.object({ id: uuid("Not a valid admission request id") }).strict();
export const followUpsQuery = z.object({ date: dateOnly.optional() }).strict();
export const referralsQuery = z.object({ status: z.enum(REFERRAL_STATUSES, { error: "Choose Open, Visited or Cancelled" }).default("OPEN") }).strict();
export const admissionRequestsQuery = z
  .object({ status: z.enum(ADMISSION_STATUSES, { error: "Choose Requested, Admitted or Cancelled" }).default("REQUESTED") })
  .strict();

// ---- PUT /opd/visits/:id/outcome
const version = { version: rowVersion }; // 0 when no outcome is recorded yet; stale: 409 conflict
const note = { note: noteText(OUTCOME_NOTE_MAX).default(null) };

export const referralInput = z
  .object({
    departmentId: uuid("Choose the department"),
    doctorStaffId: orNull(uuid("Choose the doctor")).default(null),
    reason: requiredText(REFERRAL_REASON_MAX, 3, "Say why the patient is referred"),
  })
  .strict();

export const admissionInput = z
  .object({
    departmentId: uuid("Choose the department"),
    consultantStaffId: uuid("Choose the consultant"),
    wardType: z.enum(WARD_TYPES, { error: "Choose the ward type" }),
    urgency: z.enum(ADMISSION_URGENCIES, { error: "Choose Routine or Urgent" }),
    diagnosisCode: orNull(icd10Code).default(null),
    diagnosisText: textOrNull(DIAGNOSIS_TEXT_MAX, 3).default(null),
    note: noteText(OUTCOME_NOTE_MAX).default(null),
  })
  .strict()
  .refine((a) => a.diagnosisCode !== null || a.diagnosisText !== null, { error: "Give the provisional diagnosis: choose a code or write it", path: ["diagnosisCode"] });

/** The outcome of the visit: the whole of it, replacing an earlier one. Only the fields of the chosen kind are accepted. */
export const putOutcomeRequest = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("NONE"), ...version, ...note }).strict(),
    z.object({ kind: z.literal("FOLLOW_UP"), ...version, followUpDate: dateOnly, ...note }).strict(),
    z.object({ kind: z.literal("REFERRAL"), ...version, referral: referralInput, ...note }).strict(),
    z.object({ kind: z.literal("ADMISSION"), ...version, admission: admissionInput, ...note }).strict(),
  ],
  { error: "Choose the outcome of the visit" },
);

// ---- Admission desk
/** POST /inpatient/admission-requests/:id/admitted: the patient was admitted outside the portal (the current process). */
export const admittedRequest = z
  .object({ version: rowVersion, externalIpNumber: textOrNull(EXTERNAL_IP_NUMBER_MAX).default(null) })
  .strict();

/** POST /inpatient/admission-requests/:id/cancel */
export const cancelAdmissionRequest = z
  .object({ version: rowVersion, reason: requiredText(200, 3, "Say why the request is cancelled") })
  .strict();

