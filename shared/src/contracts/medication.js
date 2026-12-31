// Request schemas and answer shapes for the medication loop (Phase 2 slice 20, docs/decisions/0024-medication-loop.md,
// sections M4-M10): inpatient medicine orders and their checks, the pharmacist's verification and the high-alert second check,
// dispensing to the ward with labels, charting doses (the MAR) with the bedside scan, missed doses, and returns. Shared by the
// API and the web app. Every object is strict: an unknown key (a price, a status, a batch price, a recorder, a time of
// recording, a check result, the dose unit, "matched", ...) is a 422. Check results, matches, late marks, prices, units left and
// states are computed by the server and never typed in. Instants (UTC, with an offset) are ISO strings; dates are YYYY-MM-DD
// hospital dates. No patient data is ever in a URL: ids are random UUIDs, queries carry ids, dates and enums only.
// Creating POSTs (IK) take an Idempotency-Key. The pure rules (slots, states, shifts, units, label code) are in ../medication-rules.js.
//
// Shared shapes. Person: { staffId, fullName }. Item: { id, code, name (brand), genericId, genericName, strength, form, doseUnit, highAlert }.
//   Ward nurses and doctors never see a price on these screens; the pharmacy sees line prices only on the dispense answers.
//   MedicationOrder (status is the COMPUTED status: COMPLETED once stopAt has passed):
//     { id, version, admissionId, patientId, item: Item, dose: number, doseUnit, route, frequency, startAt, stopAt: instant | null, days: number | null,
//       firstDoseNow, indication: string | null, minIntervalHours: number | null, instructions: string | null,
//       status: MED_ORDER_STATUSES, orderedBy: Person, orderedAt,
//       checks: { allergy: { result: ALLERGY_CHECKS, substances: [string], overrideReason: string | null },
//                 dose: { result: DOSE_CHECKS, dailyDose: number | null, rule: { minSingle, maxSingle, maxDaily, unit } | null, overrideReason: string | null },
//                 interactions: [{ otherOrderId, otherItemName, interactionId, severity: INTERACTION_SEVERITIES, advice, overrideReason: string | null }],
//                 interactionSet: { version, status: INTERACTION_SET_STATUSES, provisional: boolean } },
//       verification: { verifiedBy: Person | null, verifiedAt: instant | null, secondCheckedBy: Person | null, secondCheckedAt: instant | null,
//                       rejectedBy: Person | null, rejectedAt: instant | null, rejectionReason: string | null },
//       stop: { stoppedAt, stoppedBy: Person, reason } | null,
//       supply: { supplied: number, given: number (counted units charted given, in units), returned: number, unitsLeft: number,
//                 coversNext24h: boolean | null (null when units are not counted or the order is not verified),
//                 lines: [{ lineId, labelCode, quantity, batchNo, expiry, dispensedAt, cancelled: boolean, unitsLeft: number }] },
//       sos: { lastGivenAt: instant | null, nextAllowedAt: instant | null } | null (SOS orders only),
//       slots: [Slot] (the window asked for, oldest first; none for SOS),
//       youCan: { stop, change, administer, return } }
//   Slot: { scheduledFor: instant, state: SLOT_DISPLAY_STATES, record: AdministrationRecord | null }
//     record is the active record of the slot, else the latest one entered in error (status ENTERED_IN_ERROR, enteredInError set; then state is the time state, not the outcome,
//     and the dose can be charted again). Slots whose window ended before the order was verified are left out, as in the ward lists.
//   AdministrationRecord: { id, version, orderId, scheduledFor: instant | null (SOS), outcome: ADMINISTRATION_OUTCOMES, administeredAt, recordedAt,
//       recordedBy: Person, late: boolean (charted after the entry window of slice 19), labelCode: string | null (the line it came from),
//       scan: { wristbandCode: string | null, labelCode: string | null, wristbandMatched: boolean | null, labelMatched: boolean | null,
//               overrideReason: SCAN_OVERRIDE_REASONS | null, overrideNote: string | null },
//       timingReason: TIMING_REASONS | null, timingNote: string | null, heldReason: HELD_REASONS | null, note: string | null,
//       status: MED_ENTRY_STATUSES, enteredInError: { at, by: Person, reason } | null }
//
// Inpatient (module inpatient; reads need inpatient.chart.read, writes the permission named; anything outside the caller's scope is a 404):
// GET /inpatient/admissions/:id/medications?from=&to= -> { admissionId, from, to, asOf: instant, orders: [MedicationOrder] } (dates are hospital dates; default
//   yesterday to tomorrow; at most 3 days; opening it is an ACCESS read as the chart)
// POST /inpatient/admissions/:id/medication-orders/check (no write) { itemId, dose, route, frequency, startAt?, days?, firstDoseNow?, indication?, minIntervalHours?, instructions? }
//   -> { item: Item, allergy: { result, substances }, dose: { result, dailyDose, rule }, duplicate: { orderId, itemName } | null,
//        interactions: [{ otherOrderId, otherItemName, interactionId, severity, advice }], interactionSet, stopAt: instant | null,
//        needs: [{ field, code }] (orderOverrideProblems: what the save still needs) }
// POST /inpatient/admissions/:id/medication-orders (IK) { ...check fields, allergyOverrideReason?, doseOverrideReason?, interactionOverrides?: [{ otherOrderId, reason }] }
//   -> 201 { order: MedicationOrder }. 409 allergies_not_reviewed / allergies_changed / allergies_not_recorded, medicine_already_ordered, admission_not_in_ward;
//   422 medication_reasons_required { problems }, not_in_formulary, validation_failed (start time).
// POST /inpatient/medication-orders/:id/stop { version, reason } -> 200 { order: MedicationOrder } (409 order_state_changed)
// POST /inpatient/medication-orders/:id/change (IK) { version, ...the order body } -> 201 { order: MedicationOrder (the new one), stopped: MedicationOrder (the old one) }
// POST /inpatient/medication-orders/:id/administrations (IK) administerRequest -> 201 { administration: AdministrationRecord, order: MedicationOrder }.
//   409 wrong_patient, wrong_medicine, wrong_time { reason: "EARLY" | "LATE" | "TOO_SOON" }, no_units_left, slot_already_charted, order_not_verified;
//   422 not_a_dose_time, scan_required, observation-style time problems (administered_in_future / administered_too_old as validation_failed with a field).
// POST /inpatient/medication-administrations/:id/entered-in-error { version, reason } -> 200 { administration: AdministrationRecord } (409 entry_in_error)
// GET /inpatient/wards/:unitId/medicines-due -> { unitId, asOf, rows: [{ admissionId, patient: { id, uhid, fullName, sex, ageText }, bed: { id, code } | null,
//     orderId, item: Item, dose, doseUnit, route, frequency, scheduledFor: instant, state: "DUE" | "OVERDUE", instructions }] } (soonest first)
// GET /inpatient/wards/:unitId/missed-doses -> { unitId, asOf, shifts: [{ shift: SHIFTS, start, end }], rows: [{ admissionId, patient, bed, orderId, item, dose,
//     doseUnit, frequency, scheduledFor, shift: SHIFTS, shiftStart }] } (this shift and the previous one, not yet closed)
// POST /inpatient/admissions/:id/medication-returns (IK) returnRequest -> 201 { return: MedicationReturn }
// GET /inpatient/medication-times -> { times: { OD: ["09:00"], ... } (the ip_med_frequency_time table), dueWindowMinutes, statDueAfterMinutes, shifts }
//
// Pharmacy (module pharmacy; the pharmacist reads what these lists need, never the chart):
//   PharmacyOrderRow: { order: MedicationOrder (slots omitted), patient: { id, uhid, fullName, sex, ageText, ageYears }, ipNo, ward: { id, name } | null,
//     bed: { id, code } | null, allergies: { reviewed, noKnownAllergies, items: [{ substance, reaction, severity }] }, otherActiveOrders: [{ orderId, itemName, dose, doseUnit, route, frequency }],
//     approvalId: uuid | null (the high-alert second check request), youCanVerify, youCanSecondCheck: boolean }
// GET /pharmacy/medication-orders?tab=verify|second-check|rejected -> { tab, rows: [PharmacyOrderRow] } (verify: STAT first then oldest; rejected: today)
// POST /pharmacy/medication-orders/:id/verify { version } -> 200 { order } (a high-alert generic: AWAITING_SECOND_CHECK and { approvalId }; 409 order_state_changed)
// POST /pharmacy/medication-orders/:id/reject { version, reason } -> 200 { order }
// GET /pharmacy/ward-dispensing -> { rows: [{ admissionId, ipNo, patient, ward, bed, orders: [{ orderId, itemName, highAlert, frequency, supplied, given, returned, unitsLeft, coversNext24h }] }] }
// GET /pharmacy/ward-dispensing/:admissionId -> { admission: { id, ipNo, patient, ward, bed, allergies }, orders: [{ order: MedicationOrder, prefillQuantity: number | null,
//     batches: [{ batchId, batchNo, expiry, onHand }] (earliest expiry first), lines: [DispenseLine] }] }
// POST /pharmacy/ward-dispenses (IK) wardDispenseRequest -> 201 { dispense: WardDispense }. 409 order_not_verified, insufficient_stock; 422 validation_failed.
// GET /pharmacy/ward-dispenses/:id -> { dispense: WardDispense }
//   WardDispense: { id, dispenseNo, admissionId, dispensedAt, dispensedBy: Person, lines: [DispenseLine] }
//   DispenseLine: { id, orderId, itemName, genericName, quantity, batchId, batchNo, expiry, labelCode, linePricePaise (pharmacy only), cancelled: { at, by: Person, reason } | null,
//     given: number, returned: number, unitsLeft: number, prints: number }
// POST /pharmacy/ward-dispense-lines/:id/label-prints (empty body) -> 201 { label: LabelPrint } (a reprint is marked)
//   LabelPrint: { lineId, reprint: boolean, printedAt, patient: { fullName, uhid }, ipNo, ward, bed, item: { genericName, brand, strength, form }, dose, doseUnit, route,
//     frequencyText (frequencyLabelText), highAlert, batchNo, expiry, dispensedOn: date, quantity, labelCode, barcode: { symbology: "CODE128", value: labelCode } }
// POST /pharmacy/ward-dispense-lines/:id/cancel { reason } -> 200 { line: DispenseLine } (409 line_already_charted)
// GET /pharmacy/medication-returns?status=PENDING_CHECK|CHECKED -> { status, rows: [MedicationReturn] }
// POST /pharmacy/medication-returns/:id/check checkReturnRequest -> 200 { return: MedicationReturn } (409 return_already_checked, return_exceeds_units, batch expired)
//   MedicationReturn: { id, version, status: RETURN_STATUSES, admissionId, ipNo, patient: { id, uhid, fullName }, lineId, labelCode, itemName, batchNo, expiry, units, reason: RETURN_REASONS,
//     note: string | null, returnedBy: Person, returnedAt, check: { restocked, discarded, discardReason: DISCARD_REASONS | null, checkedBy: Person, checkedAt, creditPaise (pharmacy and billing only) } | null }
//
// The existing lists gain fields (all computed): My ward rows (GET /inpatient/ward) and the doctor's Inpatients rows:
//   MEDICATION_LIST_FLAGS: { dosesDue: number, dosesOverdue: number, dosesMissedThisShift: number (ward list), missedDoses24h: number, rejectedByPharmacy: number }
//   Ward rounds rows (GET /inpatient/rounds) gain { missedDoses24h: number, rejectedByPharmacy: number }.
//   The Medicines tab, Medicines due, Missed doses and My ward refresh every WARD_REFRESH_SECONDS (60).
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  DISCARD_REASONS,
  HELD_REASONS,
  MAX_ORDER_DAYS,
  MED_FREQUENCIES,
  MED_NOTE_MAX,
  MED_REASON_MAX,
  MIN_ORDER_DAYS,
  PHARMACY_ORDER_TABS,
  RETURN_REASONS,
  RETURN_STATUSES,
  SCAN_OVERRIDE_REASONS,
  SOS_INDICATION_MAX,
  SOS_INTERVAL_HOURS,
  TIMING_REASONS,
} from "../medication-rules.js";
import { INSTRUCTIONS_MAX, MAX_DOSE, ROUTES, toMilli } from "../prescription-rules.js";
import { MAX_DISPENSE_LINES, MAX_DISPENSE_QUANTITY } from "../pharmacy-rules.js";
import { HIDDEN, HIDDEN_MESSAGE, hold, noteText, optionalText, requiredText, rowVersion, uuid } from "./common.js";

export * from "../medication-rules.js";
export { admissionIdParams, unitIdParams } from "./inpatient.js";
export { enteredInErrorRequest as medicationEnteredInErrorRequest } from "./ward-care.js";

export const MAX_INTERACTION_OVERRIDES = 20;
export const MAX_SCAN_LENGTH = 40;
export const MEDICATION_MAX_DAYS_WINDOW = 3;

// ---- Ids in the path
export const medicationOrderIdParams = z.object({ id: uuid("Not a valid order id") }).strict();
export const medicationAdministrationIdParams = z.object({ id: uuid("Not a valid dose record id") }).strict();
export const medicationReturnIdParams = z.object({ id: uuid("Not a valid return id") }).strict();
export const wardDispenseIdParams = z.object({ id: uuid("Not a valid dispense id") }).strict();
export const wardDispenseLineIdParams = z.object({ id: uuid("Not a valid dispense line id") }).strict();
export const wardDispensingAdmissionParams = z.object({ admissionId: uuid("Not a valid admission id") }).strict();

// ---- Shared pieces
const INSTANT_MESSAGE = "Enter the time as a date and time with its offset";
const instant = (message = INSTANT_MESSAGE) => z.iso.datetime({ offset: true, error: message });
const DATE_MESSAGE = "Enter the day as YYYY-MM-DD";
const dateOnly = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const reason = (message = "Say why") => requiredText(MED_REASON_MAX, 3, message);
const note = (message = "Write a note") => requiredText(MED_NOTE_MAX, 3, message);

const DOSE_MESSAGE = "Enter the dose as a number above 0 (up to 3 decimal places)";
const dose = z
  .number({ error: DOSE_MESSAGE })
  .refine((n) => Number.isFinite(n) && n > 0 && n <= MAX_DOSE && toMilli(n) !== null && toMilli(n) > 0, hold(DOSE_MESSAGE));

// ---- Orders
const orderFields = {
  itemId: uuid("Choose the drug"),
  dose,
  route: z.enum(ROUTES, { error: "Choose the route" }),
  frequency: z.enum(MED_FREQUENCIES, { error: "Choose how often" }),
  /** null: now. Up to 24 hours ahead and not more than 15 minutes ago (startAtProblem, checked against the server clock). */
  startAt: instant("Enter when the order starts").nullable().default(null),
  days: z
    .int({ error: "Enter the number of days" })
    .min(MIN_ORDER_DAYS, hold(`Enter at least ${MIN_ORDER_DAYS} day`))
    .max(MAX_ORDER_DAYS, hold(`Enter at most ${MAX_ORDER_DAYS} days`))
    .nullable()
    .default(null),
  firstDoseNow: z.boolean({ error: "Say whether the first dose is given now" }).default(false),
  indication: optionalText(SOS_INDICATION_MAX),
  minIntervalHours: z
    .int({ error: "Enter the hours between doses" })
    .min(SOS_INTERVAL_HOURS.min, hold(`Enter ${SOS_INTERVAL_HOURS.min} to ${SOS_INTERVAL_HOURS.max} hours`))
    .max(SOS_INTERVAL_HOURS.max, hold(`Enter ${SOS_INTERVAL_HOURS.min} to ${SOS_INTERVAL_HOURS.max} hours`))
    .nullable()
    .default(null),
  instructions: optionalText(INSTRUCTIONS_MAX),
};

/** Which fields go with which frequency: STAT is one dose (no days, no first dose now); SOS needs an indication and an interval; the others need days. */
function orderShapeProblems(r, ctx) {
  const add = (path, message) => ctx.addIssue({ code: "custom", path: [path], message });
  if (r.frequency === "STAT") {
    if (r.days !== null) add("days", "A STAT order is one dose: leave the days empty");
    if (r.firstDoseNow) add("firstDoseNow", "A STAT order is already given at its start");
  } else {
    if (r.days === null) add("days", `Enter the number of days (${MIN_ORDER_DAYS} to ${MAX_ORDER_DAYS})`);
    if (r.frequency === "SOS" && r.firstDoseNow) add("firstDoseNow", "A when-needed order has no first dose now");
  }
  if (r.frequency === "SOS") {
    if (r.indication === null) add("indication", "Say when it may be given, for example: Temperature above 38.5");
    if (r.minIntervalHours === null) add("minIntervalHours", "Enter the least number of hours between doses");
  } else {
    if (r.indication !== null) add("indication", "An indication is only for when-needed orders");
    if (r.minIntervalHours !== null) add("minIntervalHours", "The interval is only for when-needed orders");
  }
}

const interactionOverride = z.object({ otherOrderId: uuid("Choose the other order"), reason: reason() }).strict();
const overrideFields = {
  allergyOverrideReason: noteText(MED_REASON_MAX).default(null),
  doseOverrideReason: noteText(MED_REASON_MAX).default(null),
  interactionOverrides: z
    .array(interactionOverride, { error: "Not a valid list of interaction reasons" })
    .max(MAX_INTERACTION_OVERRIDES, hold("Too many interaction reasons"))
    .default([]),
};
const noDuplicateOverrides = (r, ctx) => {
  const seen = new Set();
  for (const o of r.interactionOverrides ?? []) {
    if (seen.has(o.otherOrderId)) ctx.addIssue({ code: "custom", path: ["interactionOverrides"], message: "Give one reason for each interaction" });
    seen.add(o.otherOrderId);
  }
};

/** POST .../medication-orders/check: the order without its override reasons; nothing is saved. */
export const checkMedicationOrderRequest = z.object(orderFields).strict().superRefine(orderShapeProblems);
/** POST .../medication-orders (IK): the order with the reasons the checks asked for. */
export const placeMedicationOrderRequest = z.object({ ...orderFields, ...overrideFields }).strict().superRefine(orderShapeProblems).superRefine(noDuplicateOverrides);
/** POST /medication-orders/:id/change (IK): the old order's version and the new order's body. */
export const changeMedicationOrderRequest = z.object({ version: rowVersion, ...orderFields, ...overrideFields }).strict().superRefine(orderShapeProblems).superRefine(noDuplicateOverrides);
export const stopMedicationOrderRequest = z.object({ version: rowVersion, reason: reason("Say why the order is stopped") }).strict();

export const medicationsQuery = z
  .object({ from: dateOnly.optional(), to: dateOnly.optional() })
  .strict()
  .refine((q) => !q.from || !q.to || q.from <= q.to, { error: "The window must start before it ends", path: ["to"] })
  .refine((q) => !q.from || !q.to || (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < MEDICATION_MAX_DAYS_WINDOW, { error: `Choose at most ${MEDICATION_MAX_DAYS_WINDOW} days`, path: ["to"] });

// ---- Pharmacist
export const verifyMedicationOrderRequest = z.object({ version: rowVersion }).strict();
export const rejectMedicationOrderRequest = z.object({ version: rowVersion, reason: reason("Say why the order is rejected") }).strict();
export const pharmacyMedicationOrdersQuery = z.object({ tab: z.enum(PHARMACY_ORDER_TABS, { error: "Choose a tab" }) }).strict();
export const medicationReturnsQuery = z.object({ status: z.enum(RETURN_STATUSES, { error: "Choose a status" }) }).strict();

// ---- Dispensing to the ward
const quantity = z
  .int({ error: "Enter a whole number of units" })
  .min(1, hold("Enter at least 1 unit"))
  .max(MAX_DISPENSE_QUANTITY, hold(`Enter at most ${MAX_DISPENSE_QUANTITY} units`));
const wardDispenseLine = z
  .object({ orderId: uuid("Choose the order"), quantity, batchId: uuid("Choose the batch").nullable().default(null) })
  .strict();
/** POST /pharmacy/ward-dispenses (IK): lines of { orderId, quantity, batchId? } for one admission; no price. batchId null: earliest expiry that has enough. */
export const wardDispenseRequest = z
  .object({
    admissionId: uuid("Choose the admission"),
    lines: z
      .array(wardDispenseLine, { error: "Add at least one line" })
      .min(1, hold("Add at least one line"))
      .max(MAX_DISPENSE_LINES, hold(`Dispense at most ${MAX_DISPENSE_LINES} lines at a time`)),
  })
  .strict();
export const labelPrintRequest = z.object({}).strict();
export const cancelDispenseLineRequest = z.object({ reason: reason("Say why the line is cancelled") }).strict();

// ---- Charting a dose (the MAR)
const scanned = z
  .string({ error: "Scan the code again" })
  .overwrite((s) => s.trim())
  .min(1, hold("Scan the code again"))
  .max(MAX_SCAN_LENGTH, hold("Scan the code again"))
  .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE));
const adminBase = {
  /** The slot's time (an instant of the order's dose times); null only for an SOS dose. The server checks it is a real slot. */
  scheduledFor: instant("Choose the dose").nullable().default(null),
  /** Default now; up to 2 hours ago, never later than 3 minutes ahead (administeredAtProblem). */
  administeredAt: instant("Enter when it was given").nullable().default(null),
};
const given = z
  .object({
    outcome: z.literal("GIVEN"),
    ...adminBase,
    wristbandCode: scanned.nullable().default(null),
    labelCode: scanned.nullable().default(null),
    scanOverrideReason: z.enum(SCAN_OVERRIDE_REASONS, { error: "Choose why it was not scanned" }).nullable().default(null),
    scanOverrideNote: noteText(MED_NOTE_MAX).default(null),
    timingReason: z.enum(TIMING_REASONS, { error: "Choose given early or given late" }).nullable().default(null),
    timingNote: noteText(MED_NOTE_MAX).default(null),
  })
  .strict()
  .superRefine((r, ctx) => {
    const add = (path, message) => ctx.addIssue({ code: "custom", path: [path], message });
    const both = r.wristbandCode !== null && r.labelCode !== null;
    if (r.scanOverrideReason === null) {
      if (!both) add("wristbandCode", "Scan the wristband and the medicine label, or say why you cannot");
      if (r.scanOverrideNote !== null) add("scanOverrideNote", "A scan note goes with a reason");
    } else {
      if (both) add("scanOverrideReason", "Scan both codes, or give a reason, not both");
      if (r.scanOverrideNote === null) add("scanOverrideNote", "Add a note: how was the patient or the medicine checked?");
    }
    if (r.timingReason === null && r.timingNote !== null) add("timingNote", "A timing note goes with a reason");
    if (r.timingReason !== null && r.timingNote === null) add("timingNote", "Add a note for the timing");
  });
const held = z
  .object({ outcome: z.literal("HELD"), ...adminBase, heldReason: z.enum(HELD_REASONS, { error: "Choose why it is held" }), note: noteText(MED_NOTE_MAX).default(null) })
  .strict()
  .refine((r) => r.heldReason !== "OTHER" || r.note !== null, { error: "Add a note when the reason is Other", path: ["note"] });
const refused = z.object({ outcome: z.literal("REFUSED"), ...adminBase, note: note("Write what the patient said or did") }).strict();
const missed = z
  .object({ outcome: z.literal("MISSED"), ...adminBase, note: note("Say why it was not given, for example: Patient in theatre") })
  .strict()
  .refine((r) => r.scheduledFor !== null, { error: "Choose the missed dose", path: ["scheduledFor"] });

/** POST /medication-orders/:id/administrations (IK): one record per outcome. */
export const administerMedicationRequest = z.discriminatedUnion("outcome", [given, held, refused, missed], { error: "Choose given, held, refused or missed" });

// ---- Returns
/** POST /admissions/:id/medication-returns (IK): the label by lineId or by its scanned code (exactly one), the units and the reason. */
export const medicationReturnRequest = z
  .object({
    lineId: uuid("Choose the label").nullable().default(null),
    labelCode: scanned.nullable().default(null),
    units: z.int({ error: "Enter a whole number of units" }).min(1, hold("Enter at least 1 unit")).max(MAX_DISPENSE_QUANTITY, hold(`Enter at most ${MAX_DISPENSE_QUANTITY} units`)),
    reason: z.enum(RETURN_REASONS, { error: "Choose why it is returned" }),
    note: noteText(MED_NOTE_MAX).default(null),
  })
  .strict()
  .refine((r) => (r.lineId === null) !== (r.labelCode === null), { error: "Scan the label or choose it, not both", path: ["labelCode"] });

/** POST /medication-returns/:id/check: units back on the shelf and discarded (they must add up to the units returned: the server checks). */
export const checkReturnRequest = z
  .object({
    version: rowVersion,
    restocked: z.int({ error: "Enter a whole number of units" }).min(0, hold("Enter 0 or more")).max(MAX_DISPENSE_QUANTITY, hold(`Enter at most ${MAX_DISPENSE_QUANTITY} units`)),
    discarded: z.int({ error: "Enter a whole number of units" }).min(0, hold("Enter 0 or more")).max(MAX_DISPENSE_QUANTITY, hold(`Enter at most ${MAX_DISPENSE_QUANTITY} units`)),
    discardReason: z.enum(DISCARD_REASONS, { error: "Choose why they are discarded" }).nullable().default(null),
  })
  .strict()
  .refine((r) => r.restocked + r.discarded >= 1, { error: "Account for at least one unit", path: ["restocked"] })
  .refine((r) => (r.discarded > 0) === (r.discardReason !== null), { error: "Give a reason for discarded units, and only then", path: ["discardReason"] });
