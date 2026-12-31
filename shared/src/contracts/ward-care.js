// Request schemas and answer shapes for ward care (Phase 2 slice 19, docs/decisions/0023-ward-care.md): round notes, nursing
// observations with the early-warning score, intake and output, fall and pressure-sore reassessments, inpatient lab
// and imaging orders and Ward rounds. Shared by the API and the web app. Every object is strict: an unknown key (a
// price, a score, a band, a status, a recorder, a time of recording, ...) is a 422. Scores, bands, late marks, times of
// recording and prices are computed by the server and never typed in. Instants (UTC, with an offset) are ISO strings;
// dates are YYYY-MM-DD hospital dates. No patient data is ever in a URL: ids are random UUIDs, queries carry ids,
// dates and enums only. Paths are under /api/v1/inpatient. Creating POSTs (marked IK) take an Idempotency-Key.
// Free text collapses line breaks into single spaces (the shared text helpers), so findings and plans are one paragraph.
// The pure rules (scoring, needs review, due times, not seen today, fluid totals) are in ../ews-rules.js.
//
// Shared shapes of the answers (the server builds each in one place). Person: { staffId, fullName }.
//   Band: "ZERO" | "LOW" | "LOW_MEDIUM" | "MEDIUM" | "HIGH" (EWS_BANDS).
//   Score: { calculated: boolean, recorded: number (of 7), total: number | null, highestSingle: number | null, band: Band | null,
//            points: { RESPIRATORY_RATE, SPO2, OXYGEN, SYSTOLIC_BP, PULSE, CONSCIOUSNESS, TEMPERATURE: number } | null,
//            scaleVersion: number, provisional: boolean (the scale version is PROVISIONAL) }.
//     calculated is false with fewer than seven parameters: the screen says scoreNotCalculatedText(recorded).
//   Scale flags carried by the lists: { band, scoredAt, needsReview, observationsDueAt, observationsOverdue }.
//
// Writes need the admission IN_WARD (409 admission_not_in_ward otherwise) and the caller's scope (a doctor or HOD of the
// admission's department, a ward nurse of the ward it is in); anything else is 404. Reads need inpatient.chart.read.
// Every write below answers 201 (IK) or 200 with the part it changed in the same shape the matching GET gives.
//
// GET /admissions/:id/chart -> { chart: Chart } (opening it writes an ACCESS row, once per session, patient and 15 minutes)
//   Chart: { admissionId, admissionNo, status: INPATIENT_ADMISSION_STATUSES, patient: { id, uhid, fullName, sex, ageText, ageYears },
//     ipNo (the admission number), department: { id, name }, consultant: Person, bed: { id, code, unitId, unitName } | null,
//     wardArrivedAt: instant | null, dayOfStay: number | null, allergies: { reviewed: boolean, noKnownAllergies: boolean, items: [{ substance, reaction | null, severity | null }] },
//     latest: { observationId, observedAt, score: Score, enteredBy: Person } | null (latest scored, not in error),
//     scale: { version, status: EWS_STATUSES, provisional: boolean, name },
//     needsReview: boolean, observationsDueAt: instant | null, observationsOverdue: boolean,
//     seenToday: boolean, notSeenToday: boolean, lastRoundAt: instant | null, lastRoundBy: Person | null,
//     fluidBalanceTodayMl: number, risksDue: [RISK_KINDS],
//     youCan: { writeRound, placeOrders, recordObservations, review (inpatient.ews.review and the admission IN_WARD), amendableNoteIds: [uuid] } }
//   No money is ever in a ward answer. allergies.items come only for a reader with patients.allergy.read, else { reviewed } alone.
//
// GET /admissions/:id/rounds?cursor= -> { notes: [RoundNote], nextCursor: string | null } (newest first, ROUNDS_PAGE a page)
//   RoundNote: { id, admissionId, author: Person, firstSignedAt, latestSignedAt, currentVersionNo,
//     versions: [{ versionNo, findings: string | null, assessment, plan, signedAt, signedBy: Person, amendmentReason: string | null }] (newest first; the first has no reason),
//     youCanAmend: boolean (the author, the admission IN_WARD) }
// POST /admissions/:id/rounds (IK) { findings?, assessment, plan } -> 201 { note: RoundNote }. Needs the allergy list reviewed on this
//   admission's encounter (409 allergies_not_reviewed / allergies_not_recorded / allergies_changed as in the OPD note); the round
//   time is when it is signed. 403 forbidden without inpatient.round.write.
// POST /round-notes/:id/amend { version, findings?, assessment, plan, reason } -> 200 { note: RoundNote } (version = currentVersionNo the
//   author based it on: 409 note_version_changed; 403 not_your_note for another doctor).
//
// GET /admissions/:id/observations?from=&to= -> { from, to, observations: [Observation], dueAt: instant | null, overdue: boolean, needsReview: boolean, scale: { version, status, provisional, name } }
//   (oldest first; default window the last OBSERVATION_DEFAULT_HOURS hours; at most OBSERVATION_MAX_DAYS days)
//   Observation: { id, version, observedAt, recordedAt, recordedBy: Person, late: boolean, status: ENTRY_STATUSES,
//     icuEntry: boolean (the observation belongs to an hourly ICU entry: it is entered in error only through the ICU tab, and the route below answers 404 for it),
//     enteredInError: { at, by: Person, reason } | null,
//     respiratoryRate, spo2, onOxygen, systolicBp, diastolicBp, pulse, temperatureTenths, consciousness: OBS_CONSCIOUSNESS | null, painScore, note (each null when not taken),
//     score: Score, review: { id, reviewedAt, reviewedBy: Person, note } | null,
//     canReview: boolean (scored MEDIUM or HIGH, not in error, no review, and the caller holds inpatient.ews.review), flagged: boolean (part of the current needs-review run) }
// POST /admissions/:id/observations (IK) { observedAt, respiratoryRate?, spo2?, onOxygen?, systolicBp?, diastolicBp?, pulse?, temperatureTenths?,
//   consciousness?, painScore?, note? } -> 201 { observation: Observation }. 422 observation_in_future / observation_too_old /
//   observation_before_arrival (observedAtProblem); the score is computed on the server and stored.
// POST /observations/:id/entered-in-error { version, reason } -> 200 { observation: Observation } (any ward nurse of that ward; 409 entry_in_error when it already is)
// POST /observations/:id/review { note } -> 201 { observation: Observation } (a doctor of the department; 409 already_reviewed / review_not_needed)
//
// GET /admissions/:id/fluids?date= -> { date, entries: [FluidEntry] (oldest first), totals: { date, inMl, outMl, balanceMl }, previousDays: [{ date, inMl, outMl, balanceMl }] (the three days before, most recent first) }
//   FluidEntry: { id, version, observedAt, recordedAt, recordedBy: Person, late, direction: FLUID_DIRECTIONS, route: FLUID_ROUTES[direction], volumeMl, note, status, enteredInError: {at, by, reason} | null }
//   Totals count active entries only. The date defaults to today (hospital date).
// POST /admissions/:id/fluids (IK) { observedAt, direction, route, volumeMl, note? } -> 201 { entry: FluidEntry }
// POST /fluid-entries/:id/entered-in-error { version, reason } -> 200 { entry: FluidEntry }
//
// GET /admissions/:id/risks -> { risks: [{ kind: RISK_KINDS, latest: RiskAssessment | null, dueAt: instant | null, due: boolean, history: [RiskAssessment] (newest first, in error included) }] }
//   RiskAssessment: { id, version, kind, level: RISK_LEVEL_VALUES, score: number | null, note, assessedAt, assessedBy: Person, source: "ADMISSION" | "WARD" (ADMISSION is the slice 16 nursing assessment, read only), status, enteredInError | null }
// POST /admissions/:id/risks (IK) { kind, level, score?, note? } -> 201 { risk: RiskAssessment }
// POST /risk-assessments/:id/entered-in-error { version, reason } -> 200 { risk: RiskAssessment }
//
// GET /admissions/:id/orders -> { admissionId, items: [InpatientOrderItem] } (oldest first; no price for anyone on a ward screen)
//   InpatientOrderItem: { id, version, orderId, service: { id, code, name, category, departmentName }, priority: ORDER_PRIORITIES, note,
//     status: ORDER_ITEM_STATUSES, orderedAt, orderedOn: date, orderedBy: Person, cancelledAt, cancelReason,
//     progress: INPATIENT_ORDER_PROGRESS, kind: "LAB" | "IMAGING" | "OTHER",
//     report: { kind: "LAB", resultId } | { kind: "RADIOLOGY", reportId } (reportId is the radiology booking id) | null (present once released or reported, opened with the existing report views),
//     critical: boolean (an open critical value), canCancel: boolean }
// POST /admissions/:id/orders (IK) { items: [{ serviceId, priority, note? }] } -> 201 { admissionId, items } (the reused OPD order item schema;
//   charged to the admission's price list at once; 409 already_ordered_today { serviceIds } for a test already ordered today; 422 service_not_set_up,
//   not_orderable, clinical_question_required as OPD; 409 allergies_not_reviewed)
// POST /order-items/:id/cancel { reason, version } -> 200 { admissionId, items } (409 order_too_late once collected or checked in)
//
// GET /rounds?date=&departmentId= -> { date, dueTime: "HH:MM", asOf: instant, departmentId: uuid | null, rows: [WardRoundRow] }
//   WardRoundRow: { admissionId, admissionNo, patient: { id, uhid, fullName, sex, ageText }, ward: { id, name } | null, bed: { id, code } | null,
//     consultant: Person, department: { id, name }, daysSinceAdmission: number, lastRoundAt: instant | null, lastRoundBy: Person | null,
//     seenToday: boolean, notSeenToday: boolean, band: Band | null, scoredAt: instant | null, needsReview: boolean }
//   Not-seen patients first, then needs-review, then by ward and bed. departmentId is required for a department-scoped caller with more than one
//   department and optional for hospital-wide callers (null: every department). Past dates are recomputed as of that day's due time.
//
// The existing ward list (GET /inpatient/ward) and doctor's inpatients list gain on every row:
//   WARD_LIST_FLAGS: { latestScore: number | null, band: Band | null, scoredAt: instant | null, needsReview: boolean, observationsDueAt: instant | null,
//     observationsOverdue: boolean, notSeenToday: boolean, lastRoundAt: instant | null, risksDue: [RISK_KINDS] }
//   (Inpatients lists needs-review patients first, then Not seen today.) Both lists are refreshed every WARD_REFRESH_SECONDS.
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  FLUID_DIRECTIONS,
  FLUID_ROUTES,
  FLUID_VOLUME_RANGE,
  OBS_CONSCIOUSNESS,
  OBSERVATION_MEASURES,
  OBSERVATION_RANGES,
  RISK_KINDS,
  RISK_LEVEL_VALUES,
  RISK_SCORE_RANGE,
} from "../ews-rules.js";
import { hold, listCursor, optionalText, requiredText, rowVersion, uuid } from "./common.js";
import { cancelOrderItemRequest, orderItemInput, ORDER_NOTE_MAX, placeOrdersRequest } from "./orders.js";

export * from "../ews-rules.js";
export { admissionIdParams } from "./inpatient.js";
export { orderItemIdParams, ORDER_PRIORITIES } from "./orders.js";

export const ROUNDS_PAGE = 20;
export const WARD_REFRESH_SECONDS = 60;
export const OBSERVATION_DEFAULT_HOURS = 48;
export const OBSERVATION_MAX_DAYS = 14;
export const FINDINGS_MAX = 4000;
export const ASSESSMENT_MAX = 2000;
export const PLAN_MAX = 2000;
export const OBSERVATION_NOTE_MAX = 500;
export const REVIEW_NOTE_MAX = 500;
export const ENTRY_NOTE_MAX = 200;
export const ERROR_REASON_MAX = 200;
/** Progress shown for an inpatient order item (W3). */
export const INPATIENT_ORDER_PROGRESS = Object.freeze(["ORDERED", "COLLECTED", "IN_LAB", "RELEASED", "BOOKED", "DONE", "REPORTED", "CANCELLED"]);
export const INPATIENT_ORDER_PROGRESS_LABELS = Object.freeze({
  ORDERED: "Ordered",
  COLLECTED: "Collected",
  IN_LAB: "In the lab",
  RELEASED: "Released",
  BOOKED: "Booked",
  DONE: "Done",
  REPORTED: "Reported",
  CANCELLED: "Cancelled",
});

// ---- Ids in the path
export const roundNoteIdParams = z.object({ id: uuid("Not a valid round note id") }).strict();
export const observationIdParams = z.object({ id: uuid("Not a valid observation id") }).strict();
export const fluidEntryIdParams = z.object({ id: uuid("Not a valid entry id") }).strict();
export const riskAssessmentIdParams = z.object({ id: uuid("Not a valid assessment id") }).strict();

// ---- Shared pieces
const reasonText = requiredText(ERROR_REASON_MAX, 3, "Say why");
const INSTANT_MESSAGE = "Enter the time as a date and time with its offset";
/** An instant with its offset (what Date#toISOString gives), kept as the same string. */
const instant = (message = INSTANT_MESSAGE) => z.iso.datetime({ offset: true, error: message });
const whole = (range, message) => z.int({ error: message }).min(range.min, message).max(range.max, message);
const measure = (range, message) => whole(range, message).nullable().default(null);

// ---- Round notes
const noteBody = {
  findings: optionalText(FINDINGS_MAX),
  assessment: requiredText(ASSESSMENT_MAX, 3, "Write the assessment"),
  plan: requiredText(PLAN_MAX, 3, "Write the plan"),
};
export const writeRoundNoteRequest = z.object(noteBody).strict();
export const amendRoundNoteRequest = z
  .object({ version: rowVersion, ...noteBody, reason: requiredText(ERROR_REASON_MAX, 3, "Say why the note is amended") })
  .strict();

// ---- Observations
const SYSTOLIC_BELOW_DIASTOLIC = "The diastolic pressure must be below the systolic";
const NEEDS_A_MEASURE = "Record at least one measure";

export const recordObservationRequest = z
  .object({
    observedAt: instant("Enter when the observation was taken"),
    respiratoryRate: measure(OBSERVATION_RANGES.respiratoryRate, "Respiratory rate is 0 to 80 breaths a minute"),
    spo2: measure(OBSERVATION_RANGES.spo2, "SpO2 is 50 to 100 percent"),
    onOxygen: z.boolean({ error: "Say whether the patient is on oxygen" }).nullable().default(null),
    systolicBp: measure(OBSERVATION_RANGES.systolicBp, "Systolic pressure is 40 to 300"),
    diastolicBp: measure(OBSERVATION_RANGES.diastolicBp, "Diastolic pressure is 20 to 200"),
    pulse: measure(OBSERVATION_RANGES.pulse, "Pulse is 20 to 300 a minute"),
    temperatureTenths: measure(OBSERVATION_RANGES.temperatureTenths, "Temperature is 25.0 to 45.0 degrees, sent in tenths (36.1 is 361)"),
    consciousness: z.enum(OBS_CONSCIOUSNESS, { error: "Choose how alert the patient is" }).nullable().default(null),
    painScore: measure(OBSERVATION_RANGES.painScore, "Pain score is 0 to 10"),
    note: optionalText(OBSERVATION_NOTE_MAX),
  })
  .strict()
  .refine((r) => OBSERVATION_MEASURES.some((k) => r[k] !== null), { error: NEEDS_A_MEASURE, path: ["respiratoryRate"] })
  .refine((r) => r.systolicBp === null || r.diastolicBp === null || r.diastolicBp < r.systolicBp, { error: SYSTOLIC_BELOW_DIASTOLIC, path: ["diastolicBp"] });

/** Entered in error: the row's version and a reason. Used for observations, fluid entries and risk assessments. */
export const enteredInErrorRequest = z.object({ version: rowVersion, reason: reasonText }).strict();
export const ewsReviewRequest = z.object({ note: requiredText(REVIEW_NOTE_MAX, 3, "Write what was done, for example: Seen, fluids started, repeat in 1 hour") }).strict();

const windowInstant = (name) => instant(`Enter the ${name} of the window as a date and time with its offset`);
export const observationsQuery = z
  .object({ from: windowInstant("start").optional(), to: windowInstant("end").optional() })
  .strict()
  .refine((q) => !q.from || !q.to || new Date(q.from) < new Date(q.to), { error: "The window must start before it ends", path: ["to"] })
  .refine((q) => !q.from || !q.to || new Date(q.to) - new Date(q.from) <= OBSERVATION_MAX_DAYS * 86_400_000, { error: `Choose at most ${OBSERVATION_MAX_DAYS} days`, path: ["to"] });

export const roundsQuery = z.object({ cursor: listCursor.optional() }).strict();

// ---- Intake and output
const DATE_MESSAGE = "Enter the day as YYYY-MM-DD";
const dateOnly = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
export const fluidsQuery = z.object({ date: dateOnly.optional() }).strict();

export const fluidEntryRequest = z
  .object({
    observedAt: instant("Enter when it was measured"),
    direction: z.enum(FLUID_DIRECTIONS, { error: "Choose In or Out" }),
    route: z.enum([...new Set([...FLUID_ROUTES.IN, ...FLUID_ROUTES.OUT])], { error: "Choose the route" }),
    volumeMl: whole(FLUID_VOLUME_RANGE, `Enter 1 to ${FLUID_VOLUME_RANGE.max} mL`),
    note: optionalText(ENTRY_NOTE_MAX),
  })
  .strict()
  .refine((r) => FLUID_ROUTES[r.direction].includes(r.route), { error: "That route does not fit In or Out", path: ["route"] });

// ---- Risk reassessments
export const riskAssessmentRequest = z
  .object({
    kind: z.enum(RISK_KINDS, { error: "Choose fall or pressure-sore risk" }),
    level: z.enum(RISK_LEVEL_VALUES, { error: "Choose Low or High" }),
    score: whole(RISK_SCORE_RANGE, "The score is 0 to 100").nullable().default(null),
    note: optionalText(OBSERVATION_NOTE_MAX),
  })
  .strict();

// ---- Orders: the OPD order item schema and cancel, reused (never a price)
export const placeInpatientOrdersRequest = placeOrdersRequest;
export const inpatientOrderItem = orderItemInput;
export const cancelInpatientOrderRequest = cancelOrderItemRequest;
export { ORDER_NOTE_MAX };

// ---- Ward rounds (menu Wards and beds)
export const wardRoundsQuery = z
  .object({ date: dateOnly.optional(), departmentId: uuid("Choose the department").optional() })
  .strict();
