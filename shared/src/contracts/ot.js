// Request schemas and answer shapes for OT booking and the OT day (Phase 2 slice 22, workflows Inpatient care 8 and 9),
// shared by the API and the web app. Every object is strict: an unknown key (a price, a status, a signer, a time of signing,
// a charge, "confirmed", a stock count, ...) is a 422. Prices, states, signing people and times, confirmation, stock and
// charges are computed by the server and never typed in. Instants (UTC, with an offset) are ISO strings; dates are YYYY-MM-DD
// hospital dates. No patient data is ever in a URL: ids are random UUIDs, queries carry ids, dates and enums only. Free text
// collapses line breaks into single spaces. Creating POSTs (marked IK) take an Idempotency-Key. Pure rules (checklist data,
// phases, times, blocks, validity windows, the close checklist) are in ../ot-rules.js, re-exported here.
// No money is ever in any answer of a clinical screen (surgeon, anaesthetist, OT nurse); charges appear only on billing's pages.
//
// Every path is under /api/v1/ot (including those that start with /admissions). Scope: ot.schedule.read (doctor: own department's bookings,
// head of department: own department, anaesthetist / OT nurse / medical superintendent: hospital-wide or per OT unit as
// granted); ot.booking.write and ot.operation_note.write for the admission's department; ot.pac.record hospital-wide;
// ot.case.run per OT unit. Anything outside scope is a 404. Opening a booking or a case writes ACCESS rows (once per session,
// patient and 15 minutes, as the chart).
//
// Shared shapes. Person: { staffId, fullName }. PatientLine: { id, uhid, fullName, sex, ageText }. Theatre: { id, code, name }.
//   Procedure: { serviceId, code, name } (a PROCEDURE service; no price). Implant need: { itemId, itemName, quantity }.
//   Missing: [{ code, text }] (confirmationMissing, closeMissing).
//   Booking: { id, version, admissionId, ipNo, patient: PatientLine, wardName | null, departmentName, procedure: Procedure, procedureText, side: SIDES,
//     surgeon: Person, assistantText | null, anaesthetist: Person | null (planned), plannedAnaesthesia: ANAESTHESIA_TYPES | null, theatre: Theatre,
//     startAt, durationMin, endAt, implantsNeeded: [ImplantNeed], implantsNote | null, notes | null, status: BOOKING_STATUSES, statusText, cancelReason | null,
//     cancelledBy: Person | null, cancelledAt | null, bookedBy: Person, bookedAt,
//     pac: Pac | null (the latest), pacValid: boolean (pacValidAt at startAt), consent: ProcedureConsent | null (the live one),
//     confirmationMissing: Missing, caseId: uuid | null,
//     youCan: { reschedule, cancel, recordConsent, voidConsent, recordPac, checkIn, writeNote: boolean } }
//   Pac: { id, bookingId, asaClass: ASA_CLASSES, emergency, mallampati: 1..4, airwayNotes | null, history, investigations | null, fitness: FITNESS_VALUES,
//     conditions | null, fastingAdvice | null, plannedAnaesthesia: ANAESTHESIA_TYPES, signedBy: Person, signedAt }
//   ProcedureConsent: { id, bookingId, formNo, signer: { kind: CONSENT_SIGNER_KINDS, name | null, relationship | null, phone | null }, language: CONSENT_LANGUAGES,
//     signedAt, anaesthesiaIncluded, recordedBy: Person, recordedAt, voidedAt | null, voidedBy: Person | null, voidReason | null }
//
// ---- Schedule and lists
// GET /schedule?date=YYYY-MM-DD&theatreId? -> { date, asOf, theatres: [{ ...Theatre, bookings: [ScheduleBooking] }] } (ot.schedule.read; by start; cancelled
//     bookings are not listed; the doctor sees his department's only, the others are hospital-wide or the unit's)
//   ScheduleBooking: { id, status: BOOKING_STATUSES, statusText, startAt, endAt, durationMin, patient: PatientLine, ipNo, wardName | null, procedureName, procedureText, side,
//     surgeon: Person, anaesthetist: Person | null, plannedAnaesthesia, pacTick: boolean (a valid check that says fit), consentTick: boolean, caseId: uuid | null }
//   The date is a hospital date (UTC 18:30 to 18:30: scheduleDayBounds).
// GET /free-slots?date=&theatreId=&durationMin= -> { date, theatreId, slots: [{ startAt, endAt }] } (ot.booking.write; the gaps of the day from now, at least durationMin long; for the Book OT screen)
// GET /theatres -> { theatres: [Theatre] } (active ones; any holder of an ot permission)
// GET /pac-queue -> { asOf, rows: [PacQueueRow] } (ot.pac.record; BOOKED or CONFIRMED bookings with no valid check or a latest one that is not fit, soonest first)
//   PacQueueRow: { bookingId, startAt, durationMin, theatre: Theatre, patient: PatientLine, ipNo, wardName | null, procedureText, side, surgeon: Person,
//     plannedAnaesthesia, latestFitness: FITNESS_VALUES | null, why: "NO_CHECK" | "TOO_OLD" | "NOT_FIT" | "DEFERRED" }
// GET /day?date= -> { date, asOf, rows: [DayRow] } (ot.case.run; the unit's theatres; CONFIRMED, IN_PROGRESS and CLOSED bookings of the day, by start)
//   DayRow: { bookingId, caseId | null, status, statusText, startAt, endAt, theatre: Theatre, patient: PatientLine, ipNo, wardName | null, procedureText, side, surgeon, anaesthetist | null,
//     checkInOpensAt: instant, canCheckIn: boolean (CONFIRMED and checkInOpen), checklist: { completed: [CHECKLIST_PHASES], next: CHECKLIST_PHASES | null } | null }
//
// ---- Booking
// (Added by the booking part, slice 22 backend 1; every path is under /api/v1/ot, including the two that start with /admissions: /api/v1/ot/admissions/:id/...)
// GET /admissions/:id/ot-options -> { procedures: [Procedure], surgeons: [Person] (staff of the admission's department who may book), anaesthetists: [Person], theatres: [Theatre] }
//     (ot.booking.write for the admission's department; what the Book OT form offers; procedures are the active PROCEDURE services whose code starts OT-PROC-)
// POST /implant-items/search implantSearchRequest -> { rows: [{ itemId, code, name, unitWord }] } (ot.booking.write; the "implants needed" picker)
// POST /admissions/:id/ot-bookings (IK) createBookingRequest -> 201 { booking: Booking }. ot.booking.write for the admission's department; the admission IN_WARD
//   (409 admission_not_in_ward); the surgeon is a doctor of the department; the service is PROCEDURE; 422 validation_failed with field startAt (in_past, too_far)
//   or durationMin; 409 theatre_slot_taken (the slot overlaps a BOOKED, CONFIRMED or IN_PROGRESS booking; one of two racing requests wins).
// GET /bookings/:id -> { booking: Booking } (writes ACCESS rows)
// POST /bookings/:id/reschedule rescheduleBookingRequest -> 200 { booking }. BOOKED or CONFIRMED only (409 booking_state_changed); the check and consent stay (the
//   booking is re-evaluated: a check now older than 7 days before the new start returns it to BOOKED); 409 theatre_slot_taken.
// POST /bookings/:id/cancel cancelBookingRequest -> 200 { booking }. The surgeon, a doctor with ot.booking.write, or an OT nurse of the unit; BOOKED or CONFIRMED only.
// GET /admissions/:id/ot -> { admissionId, bookings: [ChartBooking], youCan: { book: boolean } } (the chart's OT tab, inpatient.chart.read; newest first)
//   ChartBooking: { booking: Booking, case: ChartCase | null }; ChartCase: { id, status, inOtAt | null, outOtAt | null, operationNoteSigned: boolean, operationNote: OperationNote | null (when signed), implants: [ImplantLine] }
//
// ---- Pre-anaesthetic check and procedure consent
// POST /bookings/:id/pac (IK) createPacRequest -> 201 { pac: Pac, booking: Booking } (ot.pac.record). Append-only versions; the latest counts. The booking becomes
//   CONFIRMED in this transaction when the check is fit, valid and a consent exists; a later NOT_FIT or DEFERRED returns it to BOOKED. 409 booking_state_changed
//   for a booking that is not BOOKED or CONFIRMED.
// POST /bookings/:id/consents (IK) procedureConsentRequest -> 201 { consent: ProcedureConsent, booking: Booking } (ot.booking.write for the admission's department).
//   409 consent_exists (a live consent exists; void it first), 422 validation_failed (signedAt in the future or more than 7 days old).
// POST /bookings/:id/consents/:consentId/void voidProcedureConsentRequest -> 200 { consent, booking } (the booking returns to BOOKED).
//
// ---- The case
// POST /bookings/:id/check-in (IK) checkInRequest -> 201 { case: Case }. ot.case.run for the booking's OT unit. 409 booking_not_confirmed; 409 checkin_too_early { opensAt };
//   409 wrong_patient (the wristband's UHID is not the booking's patient; WRONG_PATIENT_TEXT; never overridable). The booking becomes IN_PROGRESS; inOtAt is now.
// GET /cases/:id -> { case: Case } (writes ACCESS rows)
//   Case: { id, bookingId, version, status: CASE_STATUSES, booking: Booking (no pac/consent details needed for display, but present), checkedInBy: Person, checkedInAt,
//     times: { inOtAt, anaesthesiaStartAt, incisionAt, closureAt, anaesthesiaEndAt, outOtAt } (each instant | null), outTo: OUT_TO_VALUES | null, outToText | null,
//     checklist: { completed: [CHECKLIST_PHASES], next: CHECKLIST_PHASES | null, phases: [ChecklistPhase] },
//     anaesthesiaRecord: AnaesthesiaRecord | null, operationNote: OperationNote | null, items: [ItemLine],
//     closeMissing: Missing (closeMissing(...)), closedBy: Person | null, closedAt | null,
//     youCan: { setTimes, completePhase: CHECKLIST_PHASES | null (the next phase when the caller may complete it), recordAnaesthesia, writeNote, recordItems, close: boolean } }
// PUT /cases/:id/times setCaseTimesRequest -> 200 { case }. Each time default-now is the client's choice (it sends the instant); up to 2 hours late, not in the future,
//   in order (422 validation_failed with field and code in_order / in_future / too_old); incisionAt needs the time-out completed and outOtAt the sign-out (409 checklist_phase_out_of_order).
// POST /cases/:id/checklist completeChecklistPhaseRequest -> 200 { case }. One phase, once; 409 checklist_phase_out_of_order, missing items are refused by the schema with 422 validation_failed; a safety item answered NO needs a reason. Completed by the caller with the server's time.
//   ChecklistPhase: { phase, completedBy: Person | null, completedAt | null, items: [{ code, text, answer: CHECKLIST_ANSWERS | null, reason | null }] }
//   (items listed from CHECKLIST_ITEMS in order, answered or not).
// PUT /cases/:id/anaesthesia-record saveAnaesthesiaRecordRequest -> 200 { case }. ot.pac.record (for LOCAL also the surgeon: ot.booking.write of the department); version is 0 for the first save.
//   409 record_signed once signed (use the addendum), 409 note_version_stale.
// POST /cases/:id/anaesthesia-record/sign signRecordRequest -> 200 { case } (freezes; 422 validation_failed listing the missing fields)
// POST /cases/:id/anaesthesia-record/addenda (IK) addendumRequest -> 201 { case } (after signing only)
//   AnaesthesiaRecord: { id, version, anaesthesiaType, asaClass, airwayDevice | null, drugsAndDoses | null, fluidsAndBlood | null, estimatedBloodLossMl | null,
//     events | null, status: "DRAFT" | "SIGNED", savedBy: Person, savedAt, signedBy: Person | null, signedAt | null, addenda: [Addendum] }
//   Addendum: { id, text, writtenBy: Person, writtenAt }
// PUT /cases/:id/operation-note saveOperationNoteRequest -> 200 { case }. ot.operation_note.write for the department; the surgeon or any doctor of the department.
// POST /cases/:id/operation-note/sign signRecordRequest -> 200 { case }; POST /cases/:id/operation-note/addenda (IK) addendumRequest -> 201 { case }
//   OperationNote: { id, version, procedure: Procedure | null, procedureText, side, findings, steps, specimens | null, estimatedBloodLossMl | null, complications | null,
//     postOpInstructions | null, implants: [ImplantLine] (listed automatically from the active IMPLANT lines), status: "DRAFT" | "SIGNED", savedBy, savedAt,
//     signedBy: Person | null, signedAt | null, addenda: [Addendum] }
//
// ---- Items used (consumables, implants, OT drugs from the OT store)
// POST /store-items/search storeItemSearchRequest -> { rows: [StoreItem] } (ot.case.run; items with stock in the OT store; a POST, never a GET with text)
//   StoreItem: { itemId, code, name, kind: ITEM_KINDS, unitWord | null, serialTracked, onHand: number (the OT store's units), batches: [{ batchId, batchNo, expiry, onHand }] (FEFO order, unexpired with stock) }
// POST /cases/:id/items (IK) recordItemUseRequest -> 201 { item: ItemLine, case }. Case IN_PROGRESS only. Writes one OT_USE stock movement and one OT_ITEM_USE charge.
//   409 item_not_in_ot_store (no stock there), 409 insufficient_stock { onHand }, 409 serial_required (IMPLANT without a serial), 409 serial_already_used,
//   409 item_inactive, 409 case_not_in_progress. (An OT drug, kind DRUG, is allowed here; item_not_a_drug is for prescriptions, medication orders and dispenses.)
// POST /cases/:id/items/:itemUseId/cancel cancelItemUseRequest -> 200 { item: ItemLine, case } (stock back, the charge reversed; refused after close)
//   ItemLine: { id, caseId, item: { id, code, name, kind }, batchId, batchNo, expiry, units, serialNo | null, status: ITEM_USE_STATUSES, cancelReason | null,
//     recordedBy: Person, recordedAt, cancelledBy: Person | null, cancelledAt | null }
//
// ---- Close
// POST /cases/:id/close (IK) closeCaseRequest -> 200 { case }. 409 case_cannot_close { missing: Missing } when anything is missing (also refused in the database);
//   posts the procedure, the anaesthesia and the OT time charges once each (a missing tariff makes a charge exception, never blocks). The booking becomes CLOSED.
//
// ---- Implant register
// POST /implants/search implantRegisterRequest -> { rows: [ImplantRegisterRow], nextCursor | null } (ot.schedule.read hospital-wide holders, the pharmacist)
//   ImplantRegisterRow: { itemUseId, itemId, itemName, batchNo, serialNo, patient: PatientLine, ipNo, caseId, procedureText, surgeon: Person, usedAt, status: ITEM_USE_STATUSES }
//   ImplantLine: { itemUseId, itemId, itemName, batchNo, serialNo, usedAt }
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  ADDENDUM_MAX,
  ANAESTHESIA_TEXT_MAX,
  ANAESTHESIA_TYPES,
  ASA_CLASSES,
  ASSISTANT_TEXT_MAX,
  BOOKING_NOTES_MAX,
  CHECKLIST_ANSWERS,
  CHECKLIST_ITEM_CODES,
  CHECKLIST_PHASES,
  CHECKLIST_REASON_MAX,
  FITNESS_VALUES,
  IMPLANT_LINES_MAX,
  IMPLANT_QUANTITY_MAX,
  IMPLANTS_NOTE_MAX,
  ITEM_KINDS,
  ITEM_UNITS_MAX,
  ITEM_UNITS_MIN,
  MALLAMPATI_CLASSES,
  MAX_DURATION_MIN,
  MIN_DURATION_MIN,
  NOTE_SHORT_MAX,
  NOTE_STEPS_MAX,
  NOTE_TEXT_MAX,
  OT_REASON_MAX,
  OUT_TO_VALUES,
  PAC_AIRWAY_NOTES_MAX,
  PAC_CONDITIONS_MAX,
  PAC_FASTING_MAX,
  PAC_HISTORY_MAX,
  PAC_INVESTIGATIONS_MAX,
  PROCEDURE_TEXT_MAX,
  SERIAL_MAX,
  SERIAL_PATTERN,
  SIDES,
  CASE_TIME_FIELDS,
  checklistProblems,
} from "../ot-rules.js";
import { shortLabel } from "./billing.js";
import { hold, HIDDEN, HIDDEN_MESSAGE, listCursor, optionalText, requiredText, rowVersion, searchText, uuid } from "./common.js";
import { CONSENT_LANGUAGES, FORM_NO_MAX } from "./inpatient.js";
import { MAX_SCAN_LENGTH } from "./medication.js";
import { mobileNumber, personName } from "./patients.js";

export * from "../ot-rules.js";

const INSTANT_MESSAGE = "Enter a real date and time";
const instant = (message = INSTANT_MESSAGE) => z.iso.datetime({ offset: true, error: message });
const reason = (message) => requiredText(OT_REASON_MAX, 3, message);
const dateOnly = z.string({ error: "Choose a date" }).refine(isDateOnly, "Choose a real date");
const text = (max, message) => requiredText(max, 3, message);

// ---- Params and queries
export const bookingIdParams = z.object({ id: uuid("Not a valid booking id") }).strict();
export const caseIdParams = z.object({ id: uuid("Not a valid case id") }).strict();
export const admissionOtParams = z.object({ id: uuid("Not a valid admission id") }).strict();
export const consentIdParams = z.object({ id: uuid("Not a valid booking id"), consentId: uuid("Not a valid consent id") }).strict();
export const itemUseParams = z.object({ id: uuid("Not a valid case id"), itemUseId: uuid("Not a valid line id") }).strict();
/** GET /schedule, GET /day, GET /free-slots take a hospital date. */
export const scheduleQuery = z.object({ date: dateOnly, theatreId: uuid("Not a valid theatre id").optional() }).strict();
export const dayQuery = z.object({ date: dateOnly }).strict();
export const freeSlotsQuery = z
  .object({
    date: dateOnly,
    theatreId: uuid("Not a valid theatre id"),
    durationMin: z.coerce
      .number({ error: "Enter the duration in minutes" })
      .int({ error: "Enter the duration in minutes" })
      .min(MIN_DURATION_MIN, `The duration is ${MIN_DURATION_MIN} to ${MAX_DURATION_MIN} minutes`)
      .max(MAX_DURATION_MIN, `The duration is ${MIN_DURATION_MIN} to ${MAX_DURATION_MIN} minutes`),
  })
  .strict();

// ---- Booking
const duration = z
  .int({ error: `Enter the duration, ${MIN_DURATION_MIN} to ${MAX_DURATION_MIN} minutes` })
  .min(MIN_DURATION_MIN, hold(`The duration is at least ${MIN_DURATION_MIN} minutes`))
  .max(MAX_DURATION_MIN, hold(`The duration is at most ${MAX_DURATION_MIN} minutes`));

const implantNeed = z
  .object({
    itemId: uuid("Choose the implant"),
    quantity: z
      .int({ error: `Enter a quantity from 1 to ${IMPLANT_QUANTITY_MAX}` })
      .min(1, hold(`Enter a quantity from 1 to ${IMPLANT_QUANTITY_MAX}`))
      .max(IMPLANT_QUANTITY_MAX, hold(`Enter a quantity from 1 to ${IMPLANT_QUANTITY_MAX}`)),
  })
  .strict();

/**
 * POST /admissions/:id/ot-bookings (IK). Never a price, a status or a confirmation. `now`-relative checks (not in the past,
 * at most 30 days ahead: bookingStartProblem) and the surgeon's, the service's and the theatre's validity are the server's.
 */
export const createBookingRequest = z
  .object({
    procedureServiceId: uuid("Choose the procedure"),
    procedureText: text(PROCEDURE_TEXT_MAX, "Say what exactly will be done"),
    side: z.enum(SIDES, { error: "Choose the side" }),
    surgeonStaffId: uuid("Choose the surgeon"),
    assistantText: optionalText(ASSISTANT_TEXT_MAX),
    anaesthetistStaffId: uuid("Choose the anaesthetist").nullable().default(null),
    plannedAnaesthesia: z.enum(ANAESTHESIA_TYPES, { error: "Choose the planned anaesthesia" }).nullable().default(null),
    theatreId: uuid("Choose the theatre"),
    startAt: instant("Enter when the operation starts"),
    durationMin: duration,
    implantsNeeded: z.array(implantNeed, { error: "Add the implants as a list" }).max(IMPLANT_LINES_MAX, `At most ${IMPLANT_LINES_MAX} implants`).default([]),
    implantsNote: optionalText(IMPLANTS_NOTE_MAX),
    notes: optionalText(BOOKING_NOTES_MAX),
  })
  .strict()
  .refine((b) => new Set(b.implantsNeeded.map((i) => i.itemId)).size === b.implantsNeeded.length, { error: "An implant is listed twice", path: ["implantsNeeded"] });

/** POST /bookings/:id/reschedule: theatre, start and duration only; the reason is recorded. */
export const rescheduleBookingRequest = z
  .object({ version: rowVersion, theatreId: uuid("Choose the theatre"), startAt: instant("Enter when the operation starts"), durationMin: duration, reason: reason("Say why it is rescheduled") })
  .strict();
/** POST /bookings/:id/cancel */
export const cancelBookingRequest = z.object({ version: rowVersion, reason: reason("Say why it is cancelled") }).strict();

// ---- Pre-anaesthetic check and procedure consent
/** POST /bookings/:id/pac (IK): the signer and the time are the server's. `conditions` is required for FIT_WITH_CONDITIONS. */
export const createPacRequest = z
  .object({
    asaClass: z.enum(ASA_CLASSES, { error: "Choose the ASA class" }),
    emergency: z.boolean({ error: "Say whether it is an emergency" }),
    mallampati: z.int({ error: "Choose the Mallampati class" }).refine((n) => MALLAMPATI_CLASSES.includes(n), "Choose the Mallampati class from 1 to 4"),
    airwayNotes: optionalText(PAC_AIRWAY_NOTES_MAX),
    history: text(PAC_HISTORY_MAX, "Write the relevant history and findings"),
    investigations: optionalText(PAC_INVESTIGATIONS_MAX),
    fitness: z.enum(FITNESS_VALUES, { error: "Choose the fitness" }),
    conditions: optionalText(PAC_CONDITIONS_MAX),
    fastingAdvice: optionalText(PAC_FASTING_MAX),
    plannedAnaesthesia: z.enum(ANAESTHESIA_TYPES, { error: "Choose the planned anaesthesia" }),
  })
  .strict()
  .refine((p) => p.fitness !== "FIT_WITH_CONDITIONS" || p.conditions !== null, { error: "Write the conditions", path: ["conditions"] });

const consentSigner = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("PATIENT") }).strict(),
    z.object({ kind: z.literal("RELATIVE"), name: personName, relationship: requiredText(40, 2, "Enter the relationship to the patient"), phone: mobileNumber }).strict(),
  ],
  { error: "Choose the patient or a relative" },
);
/** POST /bookings/:id/consents (IK): signedAt not in the future and at most 7 days old (consentSignedAtProblem, the server's). */
export const procedureConsentRequest = z
  .object({
    formNo: shortLabel(FORM_NO_MAX, "Enter the form number"),
    signer: consentSigner,
    language: z.enum(CONSENT_LANGUAGES, { error: "Choose the language" }),
    signedAt: instant("Enter when it was signed"),
    anaesthesiaIncluded: z.boolean({ error: "Say whether the consent includes anaesthesia" }),
  })
  .strict();
export const voidProcedureConsentRequest = z.object({ reason: reason("Say why the consent is voided") }).strict();

// ---- Check in, times
/** The code a Code 128 wristband scanner types (the UHID); the server compares it with the booking's patient. */
export const wristbandScan = z
  .string({ error: "Scan the wristband again" })
  .overwrite((s) => s.trim())
  .min(1, hold("Scan the wristband again"))
  .max(MAX_SCAN_LENGTH, hold("Scan the wristband again"))
  .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE));
/** POST /bookings/:id/check-in (IK): the scan is required; wrong patient is never overridable. */
export const checkInRequest = z.object({ wristbandCode: wristbandScan }).strict();

const timeFields = Object.fromEntries(CASE_TIME_FIELDS.map((f) => [f, instant("Enter a real date and time").optional()]));
/**
 * PUT /cases/:id/times: the times being set (at least one); a time already set may be corrected until the case closes.
 * Order, "not in the future", "at most 2 hours late" and the checklist gates are the server's (ot-rules).
 */
export const setCaseTimesRequest = z
  .object({
    version: rowVersion,
    ...timeFields,
    outTo: z.enum(OUT_TO_VALUES, { error: "Choose where the patient went" }).optional(),
    outToText: optionalText(100).optional(),
  })
  .strict()
  .refine((t) => CASE_TIME_FIELDS.some((f) => t[f] !== undefined), { error: "Enter at least one time", path: ["inOtAt"] })
  .refine((t) => t.outTo !== "OTHER" || (t.outToText !== undefined && t.outToText !== null), { error: "Say where the patient went", path: ["outToText"] });

// ---- The checklist
const checklistAnswer = z
  .object({
    code: z.enum(CHECKLIST_ITEM_CODES, { error: "Not an item of the checklist" }),
    answer: z.enum(CHECKLIST_ANSWERS, { error: "Answer the item" }),
    reason: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), requiredText(CHECKLIST_REASON_MAX, 3, "Write the reason").nullable()).default(null),
  })
  .strict();
const CHECKLIST_PROBLEM_TEXT = Object.freeze({
  unknown_item: "That item is not in this phase",
  duplicate_item: "The item is answered twice",
  missing_item: "Answer every item",
  answer_not_allowed: "That answer is not allowed for this item",
  reason_required: "Give a reason for this answer",
  reason_not_allowed: "A reason is not asked for here",
  unknown_phase: "Not a phase of the checklist",
});
/**
 * POST /cases/:id/checklist: one phase with every one of its items answered once (checklistProblems), a reason where the
 * answer needs one. Who completed it and when are the server's.
 */
export const completeChecklistPhaseRequest = z
  .object({
    phase: z.enum(CHECKLIST_PHASES, { error: "Choose the phase" }),
    items: z.array(checklistAnswer, { error: "Answer the items" }).max(CHECKLIST_ITEM_CODES.length, "Too many items"),
  })
  .strict()
  .superRefine((v, ctx) => {
    for (const p of checklistProblems(v.phase, v.items)) {
      const idx = v.items.findIndex((i) => i.code === p.field);
      ctx.addIssue({ code: "custom", message: CHECKLIST_PROBLEM_TEXT[p.code] ?? "Check the answers", path: idx >= 0 ? ["items", idx] : ["items"] });
    }
  });

// ---- Anaesthesia record and operation note
const bloodLoss = z
  .int({ error: "Enter the blood loss in ml, 0 to 20000" })
  .min(0, hold("Enter the blood loss in ml, 0 to 20000"))
  .max(20000, hold("Enter the blood loss in ml, 0 to 20000"))
  .nullable()
  .default(null);

/** PUT /cases/:id/anaesthesia-record: a draft, saved as often as needed; version 0 for the first save. Signing needs the type, ASA class and drugs. */
export const saveAnaesthesiaRecordRequest = z
  .object({
    version: rowVersion,
    anaesthesiaType: z.enum(ANAESTHESIA_TYPES, { error: "Choose the anaesthesia" }),
    asaClass: z.enum(ASA_CLASSES, { error: "Choose the ASA class" }),
    airwayDevice: optionalText(200),
    drugsAndDoses: optionalText(ANAESTHESIA_TEXT_MAX),
    fluidsAndBlood: optionalText(ANAESTHESIA_TEXT_MAX),
    estimatedBloodLossMl: bloodLoss,
    events: optionalText(ANAESTHESIA_TEXT_MAX),
  })
  .strict();

/** PUT /cases/:id/operation-note: a draft; signing needs the procedure text, side, findings and steps. */
export const saveOperationNoteRequest = z
  .object({
    version: rowVersion,
    procedureServiceId: uuid("Choose the procedure").nullable().default(null),
    procedureText: optionalText(PROCEDURE_TEXT_MAX),
    side: z.enum(SIDES, { error: "Choose the side" }).nullable().default(null),
    findings: optionalText(NOTE_TEXT_MAX),
    steps: optionalText(NOTE_STEPS_MAX),
    specimens: optionalText(NOTE_SHORT_MAX),
    estimatedBloodLossMl: bloodLoss,
    complications: optionalText(NOTE_TEXT_MAX),
    postOpInstructions: optionalText(NOTE_TEXT_MAX),
  })
  .strict();

/** POST .../sign: freezes the record; the version is the one the signer read. */
export const signRecordRequest = z.object({ version: rowVersion }).strict();
/** POST .../addenda (IK): only after signing; the original is never changed. */
export const addendumRequest = z.object({ text: requiredText(ADDENDUM_MAX, 3, "Write the addendum") }).strict();

// ---- Items used
/** POST /implant-items/search (the Book OT form's "implants needed"): active IMPLANT items by name or code; no stock, no price. */
export const implantSearchRequest = z.object({ q: searchText }).strict();

/** POST /store-items/search: by name or code, optionally by kind. Item names are not patient data. */
export const storeItemSearchRequest = z.object({ q: searchText, kind: z.enum(ITEM_KINDS, { error: "Choose the kind" }).optional() }).strict();

/** A serial number: trimmed, upper-cased, no spaces, letters, digits and . / _ - only, up to 60 characters. */
export const serialNumber = z
  .string({ error: "Enter the serial number" })
  .overwrite((s) => s.trim().toUpperCase())
  .min(1, hold("Enter the serial number"))
  .max(SERIAL_MAX, hold(`Use at most ${SERIAL_MAX} characters`))
  .refine((s) => SERIAL_PATTERN.test(s), hold("Use letters, digits and . / _ - only, without spaces"));

/**
 * POST /cases/:id/items (IK): the item, an optional batch (FEFO from the OT store when null), the units and, for an IMPLANT,
 * its serial number. Never a price. The kind rules (an implant is one unit with a serial; others take no serial) are the
 * server's: itemUseProblem.
 */
export const recordItemUseRequest = z
  .object({
    itemId: uuid("Choose the item"),
    batchId: uuid("Choose the batch").nullable().default(null),
    units: z
      .int({ error: `Enter the units, ${ITEM_UNITS_MIN} to ${ITEM_UNITS_MAX}` })
      .min(ITEM_UNITS_MIN, hold(`Enter the units, ${ITEM_UNITS_MIN} to ${ITEM_UNITS_MAX}`))
      .max(ITEM_UNITS_MAX, hold(`Enter the units, ${ITEM_UNITS_MIN} to ${ITEM_UNITS_MAX}`)),
    serialNo: serialNumber.nullable().default(null),
  })
  .strict();
export const cancelItemUseRequest = z.object({ reason: reason("Say why the line is cancelled") }).strict();

// ---- Close and the implant register
/** POST /cases/:id/close (IK): the case's version, so a close after a late change is refused. */
export const closeCaseRequest = z.object({ version: rowVersion }).strict();

/** POST /implants/search: by item, by serial number, by date range (hospital dates), newest first, paged. */
export const implantRegisterRequest = z
  .object({
    itemId: uuid("Choose the item").optional(),
    serialNo: serialNumber.optional(),
    from: dateOnly.optional(),
    to: dateOnly.optional(),
    cursor: listCursor.optional(),
  })
  .strict()
  .refine((r) => r.from === undefined || r.to === undefined || r.from <= r.to, { error: "The first date is after the last", path: ["from"] });

// Wording used by the screens for the structured problems the server returns with the codes of ../problems.js.
export const OT_PROBLEM_WORDS = Object.freeze({
  theatre_slot_taken: "That theatre is already booked at that time. Choose another time or theatre.",
  booking_not_confirmed: "The booking is not confirmed: it needs a pre-anaesthetic check that says fit, and the procedure consent.",
  checkin_too_early: "Check-in opens 2 hours before the start.",
  pac_not_valid: "The pre-anaesthetic check is not valid for this operation.",
  consent_missing: "The procedure consent is not recorded.",
  checklist_incomplete: "The checklist is not complete.",
  checklist_phase_out_of_order: "The checklist phases are done in order: sign-in, time-out, sign-out.",
  case_cannot_close: "The case cannot be closed yet.",
  item_not_in_ot_store: "That item has no stock in the OT store.",
  serial_required: "An implant needs its serial number.",
  serial_already_used: "That serial number is already recorded for this implant.",
  item_not_a_drug: "Only medicines can be prescribed or dispensed; this item is a consumable or an implant.",
});
