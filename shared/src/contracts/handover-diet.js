// Request schemas and answer shapes for nursing handover and diet (Phase 2 slice 21, workflows Inpatient care 6 and 7),
// shared by the API and the web app. Every object is strict: an unknown key (a status, a score, a frozen fact, a time of
// writing, a price, ...) is a 422. Frozen facts (early-warning score, missed doses, diet words, in-ward flag), times, authors
// and states are computed by the server and never typed in. Instants (UTC, with an offset) are ISO strings; dates are
// YYYY-MM-DD hospital dates. No patient data is ever in a URL: ids are random UUIDs, queries carry ids, dates and enums only.
// Paths are under /api/v1/inpatient. Creating POSTs (marked IK) take an Idempotency-Key. Free text collapses line breaks into
// single spaces. Pure rules (shifts, windows, flags, meals, diet in words, initials) are in ../handover-rules.js,
// ../diet-rules.js and ../shifts.js, re-exported here. No money is ever in any of these answers.
//
// Shared shapes. Person: { staffId, fullName }. ShiftKey: { date, shift: SHIFTS }. Shift: { date, shift, start, end } (ISO instants).
//   PatientLine: { id, uhid, fullName, sex, ageText } (ward nurses and doctors only; the kitchen never gets one).
//   Bed: { id, code } | null. Flag (handover): "NOT_ACCEPTED" | "NOT_HANDED_OVER" (HANDOVER_FLAGS).
//   HandoverFlag: { unitId, unitName, date, shift, start, end, flag, flaggedFrom: instant (end + 30 min), handoverId: uuid | null, status | null }.
//   DietOrder: { id, admissionId, version, status: DIET_STATUSES, dietType, modifiers: [DIET_MODIFIERS], foodPreference: FOOD_PREFERENCES | null,
//     foodAllergies: string | null, fluidLimitMl: number | null, energyKcal: number | null, proteinG: number | null, instructions: string | null,
//     nbmReason: string | null, nbmUntil: instant | null, nbmState: "NONE" | "ACTIVE" | "ENDED" (nbmState(order, now)),
//     words: string (dietInWords(order, now)), orderedAt, orderedBy: Person, orderedByRole: DIET_ORDERED_BY_ROLES,
//     replacedById: uuid | null, supersededAt: instant | null }.
//   DietSummary (on My ward rows, Inpatients rows and the chart banner): { words: string ("No diet order" when none), flag: "NO_DIET_ORDER" | "DIET_TO_CONFIRM" | null,
//     nilByMouth: boolean (the order is nil by mouth and not ended), orderId: uuid | null }.
//
// ---- Handover
// Scope: handover.write is per ward or ICU unit (a guessed unit or id elsewhere is a 404); handover.oversee is hospital-wide.
// A reader needs a unit grant of inpatient.handover.write or the oversee permission; a doctor reads a patient's notes on the chart.
//
// GET /wards/:unitId/handover -> { unitId, unitName, asOf: instant, handoverFirstDate: date | null,
//     current: Handover | null (the shift in progress, null until a first note is saved), currentShift: Shift,
//     previous: Handover | null, previousShift: Shift, waiting: { handoverId, date, shift } | null (built: the SUBMITTED handover awaiting acceptance, not in a schema), flags: [HandoverFlag] (this unit, the last 3 days),
//     patients: [PatientToHand], youCan: { write: boolean, submit: boolean, submitOpensAt: instant, accept: boolean, acceptRefusal: "SUBMITTER" | "NOTE_AUTHOR" | null,
//       addendum: boolean, close: boolean, writePrevious: boolean (the previous shift is still DRAFT or missing and may be written late) } }
//   PatientToHand (every patient in a bed of the unit at asOf, by bed): { admissionId, bed: Bed, patient: PatientLine, ipNo,
//     ews: { score: number | null, band: EWS_BANDS | null, scoredAt: instant | null }, missedDoses: number (this shift, slice 20), diet: DietSummary,
//     previousNote: HandoverNote | null (the previous shift's note, for late writing; built, not in a schema),
//     newOrders: number (orders placed since the shift began), note: HandoverNote | null (the draft note of the current shift) }
//   The page refreshes every HANDOVER_REFRESH_SECONDS (60). Opening it writes ACCESS rows, once per session, patient and 15 minutes.
// PUT /wards/:unitId/handover/notes/:admissionId saveHandoverNoteRequest -> 200 { handover: Handover, note: HandoverNote }
//   Creates the DRAFT on the first save. `version` is the note's version (0 when the patient has no note yet; a saved note shows 1 or more, the stored version plus one, so a first save never matches a note saved meanwhile). 409 handover_not_editable
//   (not a draft, or neither the shift in progress nor the previous one), note_version_stale, admission_not_in_ward.
// POST /wards/:unitId/handover/submit (IK) submitHandoverRequest -> 200 { handover: Handover } (the unit with no patients submits empty).
//   409 handover_too_early { opensAt } (before 60 minutes ahead of the shift's end), handover_incomplete { beds: [{ admissionId, bedCode }] },
//   handover_already_closed (not a draft any more, or the version moved).
// POST /handovers/:id/accept acceptHandoverRequest -> 200 { handover: Handover }. 409 handover_not_submitted, handover_too_early { opensAt }
//   (before 30 minutes ahead of the shift's end), same_nurse (wrote a note or submitted it), handover_already_closed (accepted or closed meanwhile).
// POST /handover-notes/:id/addenda (IK) handoverAddendumRequest -> 201 { addendum: HandoverAddendum, note: HandoverNote }. Ward nurses of the unit and the
//   nursing superintendent, after submission, until 48 hours after the shift's end (409 addendum_window_passed; 409 handover_not_editable while a draft).
// POST /wards/:unitId/handover/close (IK) closeHandoverRequest -> 200 { handover: Handover } (oversee only; a SUBMITTED handover not accepted, or a shift
//   with no submitted handover, in which case `version` is null and the row is created CLOSED; a DRAFT is closed with its own version). 409 handover_already_closed.
// GET /handovers/:id -> { handover: Handover } (ward nurses of the unit, oversee; opening it writes ACCESS rows for the notes shown)
// GET /handovers?unitId=&flagged=true -> { asOf, handoverFirstDate: date | null, rows: [OversightRow] } (oversee; the last 3 days, newest shift first, every unit
//   with a handover or a flag; units with nothing to report are not listed)
//   OversightRow: { unitId, unitName, date, shift, start, end, handoverId: uuid | null, status: HANDOVER_STATUSES | null, submittedAt, submittedBy: Person | null,
//     acceptedAt, acceptedBy: Person | null, closedAt, closedBy: Person | null, closeReason: string | null, flag: Flag | null, noteCount: number }
// GET /admissions/:id/handover-notes -> { admissionId, from: date, notes: [ChartHandoverNote] } (chart section, inpatient.chart.read, the last 3 days, newest first)
//   ChartHandoverNote: { handoverId, unitName, date, shift, status, note: HandoverNote }
//
//   Handover: { id, unitId, unitName, date, shift, start, end, status: HANDOVER_STATUSES, version, submittedAt, submittedBy: Person | null,
//     acceptedAt, acceptedBy: Person | null, acceptComment: string | null, closedAt, closedBy: Person | null, closeReason: string | null,
//     flag: Flag | null, notes: [HandoverNote] (by bed), counts: { written: number, patientsInBeds: number } (a draft: notes saved and patients left),
//     addendaOpenUntil: instant (end + 48 h) }
//   HandoverNote: { id, handoverId, admissionId, version, bed: Bed (the bed at read time; null when the patient left), patient: PatientLine,
//     situation: string, background: string | null, assessment: string | null, recommendation: string | null,
//     writtenBy: Person, writtenAt: instant, facts: { ewsScore: number | null, ewsBand: EWS_BANDS | null, missedDoses: number | null, dietSummary: string | null,
//       inWardAtSubmit: boolean | null } | null (null until submitted; frozen at submission),
//     addenda: [HandoverAddendum] }
//   HandoverAddendum: { id, noteId, text, writtenBy: Person, writtenAt }
//
// The existing lists gain fields. My ward (as built: GET /wards/:unitId/census), patient rows and the unit block: each patient row gains { diet: DietSummary } (IN_WARD patients only);
//   `unit` gains { handover: { status: HANDOVER_STATUSES | null, statusText: string (HANDOVER_NOT_STARTED_TEXT or HANDOVER_STATUS_LABELS), handoverId: uuid | null, shift: Shift,
//     waiting: { handoverId, status, date, shift, statusText } | null (the SUBMITTED handover awaiting acceptance), flags: [HandoverFlag], youCan: { write: boolean, accept: boolean } } } (null when the caller has no inpatient.handover.write for the unit).
//   Doctor's Inpatients rows (GET /inpatient/rounds and the lists) gain { diet: DietSummary }. The chart (GET /admissions/:id/chart) gains { diet: DietSummary }
//   and youCan.orderDiet: boolean (inpatient.diet.order in scope and the admission IN_WARD).
//
// ---- Diet
// Scope: a ward nurse of the patient's unit, or a dietician (hospital-wide); anything else is a 404. Only for an admission IN_WARD in a bed (409 not_in_ward).
// GET /admissions/:id/diet -> { admission: { id, ipNo, status, patient: PatientLine, bed: Bed, unitName, allergies: { reviewed, noKnownAllergies, items: [{ substance, reaction, severity }] }
//     (items only with patients.allergy.read) }, current: DietOrder | null, history: [DietOrder] (newest first, the current one included),
//     youCan: { order: boolean } } (a dietician reads this page without inpatient.chart.read; a ward nurse also reads it on the chart's Diet tab)
// POST /admissions/:id/diet-orders (IK) dietOrderRequest -> 201 { order: DietOrder, replaced: DietOrder | null }. `replacesOrderId` names the active order being replaced
//   (null for the first); 409 diet_order_changed when it is no longer the active one (or the active one is not the one named, or an order exists and null was sent);
//   409 not_in_ward; 422 validation_failed (nbmUntil more than 72 hours ahead or in the past). The new order and its words are on the kitchen list at once.
// GET /diet-orders?unitId=&flag= -> { asOf, rows: [DietListRow] } (as built: hospital-wide inpatient.diet.order only, so the dietician; every patient in a bed, by unit then bed)
//   DietListRow: { admissionId, ipNo, unitId, unitName, bed: Bed, patient: PatientLine, diet: DietSummary, orderedAt: instant | null, orderedByRole: DIET_ORDERED_BY_ROLES | null,
//     flags: [DIET_FLAGS] (NO_DIET_ORDER, DIET_TO_CONFIRM, CHANGED_TODAY) }
//
// ---- Kitchen list (inpatient.kitchen.list; no ACCESS event: initials and diet only)
// GET /kitchen-list?date=&meal= -> { asOf, meal: { date, meal: MEALS, label, at, cutoffAt }, meals: [{ date, meal, label, at, cutoffAt }] (today's, for the picker),
//     lastSeenAt: instant | null (when the last Mark changes seen was clicked), lastSeenUpTo: instant | null (the greatest seenUpTo: the asOf of the list the kitchen saw), lastSeenBy: Person | null, units: [KitchenUnit], totals: [{ unitId, unitName, counts: [{ dietType: DIET_TYPES | "NO_DIET_ORDER", words: string, count }] }],
//     printedForMeal: the same meal object } with the meal defaulting to nextMealAt(now) and `date` requiring `meal`.
//   KitchenUnit: { unitId, unitName, rows: [KitchenRow] } (by bed)
//   KitchenRow: { admissionId, bed: Bed, initials: string (initialsOf; never a name, UHID, diagnosis or allergy list), dietType: DIET_TYPES | null (null: no order),
//     words: string, nilByMouth: boolean (no tray: nil by mouth and not ended), noOrder: boolean (ask the ward), toConfirm: boolean (nil by mouth ended),
//     foodAllergies: string | null, fluidLimitMl: number | null, instructions: string | null, orderedAt: instant | null,
//     lateChange: boolean (written after the cut-off and before the meal), isNew: boolean (written after lastSeenUpTo) }
//   The list refreshes every KITCHEN_REFRESH_SECONDS (30). A transfer moves the row to the new unit at once.
// POST /kitchen-list/seen (IK) markChangesSeenRequest { seenUpTo: instant (the asOf of the kitchen list on screen; the server keeps the earlier of it and now,
//   and refuses one more than 24 hours old: 422) } -> 201 { seenAt: instant (the click), seenUpTo: instant (as kept), seenBy: Person }
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  ACCEPT_COMMENT_MAX,
  ADDENDUM_MAX,
  CLOSE_REASON_MAX,
  SBAR_OPTIONAL_MAX,
  SITUATION_MAX,
} from "../handover-rules.js";
import {
  DIET_FLAGS,
  DIET_INSTRUCTIONS_MAX,
  DIET_MODIFIERS,
  DIET_TYPES,
  ENERGY_RANGE,
  FLUID_LIMIT_RANGE,
  FOOD_ALLERGIES_MAX,
  FOOD_PREFERENCES,
  MEALS,
  NBM_REASON_MAX,
  PROTEIN_RANGE,
} from "../diet-rules.js";
import { SHIFTS } from "../shifts.js";
import { hold, requiredText, optionalText, rowVersion, uuid } from "./common.js";

export * from "../handover-rules.js";
export * from "../diet-rules.js";
export { SHIFTS, SHIFT_LABELS, shiftOf, shiftKeyOf, shiftBounds, previousShift, nextShift, shiftsEndedIn } from "../shifts.js";
export { admissionIdParams, unitIdParams } from "./inpatient.js";

export const HANDOVER_REFRESH_SECONDS = 60;

// ---- Ids in the path
export const handoverIdParams = z.object({ id: uuid("Not a valid handover id") }).strict();
export const handoverNoteIdParams = z.object({ id: uuid("Not a valid handover note id") }).strict();
export const handoverNoteAdmissionParams = z.object({ unitId: uuid("Not a valid ward id"), admissionId: uuid("Not a valid admission id") }).strict();

// ---- Shared pieces
const INSTANT_MESSAGE = "Enter the time as a date and time with its offset";
const instant = (message = INSTANT_MESSAGE) => z.iso.datetime({ offset: true, error: message });
const DATE_MESSAGE = "Enter the day as YYYY-MM-DD";
const dateOnly = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const shiftFields = {
  shiftDate: dateOnly,
  shift: z.enum(SHIFTS, { error: "Choose the shift" }),
};
const whole = (range, message) => z.int({ error: message }).min(range.min, message).max(range.max, message);

// ---- Handover requests
const sbar = {
  situation: requiredText(SITUATION_MAX, 1, "Write the situation"),
  background: optionalText(SBAR_OPTIONAL_MAX),
  assessment: optionalText(SBAR_OPTIONAL_MAX),
  recommendation: optionalText(SBAR_OPTIONAL_MAX),
};
/** Save a patient's note in the draft. `version` is the note's version (0 for a patient's first note of the handover). */
export const saveHandoverNoteRequest = z.object({ ...shiftFields, version: rowVersion, ...sbar }).strict();
/** Hand over. `version` is the draft's version, or null when no draft exists (a unit with no patients). */
export const submitHandoverRequest = z.object({ ...shiftFields, version: rowVersion.nullable() }).strict();
export const acceptHandoverRequest = z.object({ version: rowVersion, comment: optionalText(ACCEPT_COMMENT_MAX) }).strict();
export const handoverAddendumRequest = z.object({ text: requiredText(ADDENDUM_MAX, 1, "Write the addendum") }).strict();
/** Close with a reason. `version` is the submitted handover's version, or null for a shift with no submitted handover. */
export const closeHandoverRequest = z
  .object({ ...shiftFields, version: rowVersion.nullable(), reason: requiredText(CLOSE_REASON_MAX, 3, "Say why the handover is closed") })
  .strict();
export const handoversOversightQuery = z.object({ unitId: uuid("Choose the ward").optional(), flagged: z.literal("true", { error: "Use flagged=true" }).optional() }).strict();

// ---- Diet requests
const NBM_NEEDS_REASON = "Say why the patient is nil by mouth";
const NBM_TAKES_NONE = "Nil by mouth takes no modifiers, food preference or fluid limit";
const NOT_NBM_NO_REASON = "A nil by mouth reason and end belong only to a nil by mouth order";
export const dietOrderRequest = z
  .object({
    replacesOrderId: uuid("Not a valid diet order id").nullable(),
    dietType: z.enum(DIET_TYPES, { error: "Choose the diet" }),
    modifiers: z
      .array(z.enum(DIET_MODIFIERS, { error: "Choose a listed modifier" }), { error: "Choose the modifiers" })
      .max(DIET_MODIFIERS.length, "Too many modifiers")
      .refine((a) => new Set(a).size === a.length, "Each modifier once")
      .default([]),
    foodPreference: z.enum(FOOD_PREFERENCES, { error: "Choose the food preference" }).nullable().default(null),
    foodAllergies: optionalText(FOOD_ALLERGIES_MAX),
    fluidLimitMl: whole(FLUID_LIMIT_RANGE, `Enter ${FLUID_LIMIT_RANGE.min} to ${FLUID_LIMIT_RANGE.max} mL a day`).nullable().default(null),
    energyKcal: whole(ENERGY_RANGE, `Enter ${ENERGY_RANGE.min} to ${ENERGY_RANGE.max} kcal`).nullable().default(null),
    proteinG: whole(PROTEIN_RANGE, `Enter ${PROTEIN_RANGE.min} to ${PROTEIN_RANGE.max} g`).nullable().default(null),
    instructions: optionalText(DIET_INSTRUCTIONS_MAX),
    nbmReason: optionalText(NBM_REASON_MAX),
    nbmUntil: instant("Enter when nil by mouth ends as a date and time with its offset").nullable().default(null),
  })
  .strict()
  .refine((r) => r.dietType !== "NIL_BY_MOUTH" || r.nbmReason !== null, { error: NBM_NEEDS_REASON, path: ["nbmReason"] })
  .refine((r) => r.dietType !== "NIL_BY_MOUTH" || (r.modifiers.length === 0 && r.foodPreference === null && r.fluidLimitMl === null), { error: NBM_TAKES_NONE, path: ["dietType"] })
  .refine((r) => r.dietType === "NIL_BY_MOUTH" || (r.nbmReason === null && r.nbmUntil === null), { error: NOT_NBM_NO_REASON, path: ["nbmReason"] });

export const dietListQuery = z
  .object({ unitId: uuid("Choose the ward").optional(), flag: z.enum(DIET_FLAGS, { error: "Choose a listed flag" }).optional() })
  .strict();

export const kitchenListQuery = z
  .object({ date: dateOnly.optional(), meal: z.enum(MEALS, { error: "Choose the meal" }).optional() })
  .strict()
  .refine((q) => q.date === undefined || q.meal !== undefined, { error: "Choose the meal with the day", path: ["meal"] });
/** Mark changes seen: the asOf of the list the kitchen was looking at. */
export const markChangesSeenRequest = z.object({ seenUpTo: instant("Refresh the kitchen list, then mark the changes seen") }).strict();
