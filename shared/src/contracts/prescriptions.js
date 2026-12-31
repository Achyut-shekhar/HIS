// Request schemas for e-prescriptions (Phase 1 slice 6,
// docs/decisions/0009-e-prescription.md, section 4), shared by the API
// and the web app. Every object is strict: an unknown key (price, status,
// doctorStaffId, allergyCheck, ...) is a 422. Nothing here carries a price or a
// check result: the server runs the checks itself on every request.
//
// The answers (the API builds them in one place each):
//
// Formulary (GET /pharmacy/items?q=): { items: [{ id, code, name, genericName, brandName,
//   form, strength, doseUnit, defaultRoute, schedule }] }   up to MAX_FORMULARY_ITEMS active formulary items
//
// Check (POST /opd/visits/:id/prescriptions/check): { ruleSet: { version, status },
//   lines: [{ index, allergy: { match, substances: [..] },
//     dose: { result: DOSE_CHECKS, rule: { minSingle, maxSingle, maxDaily, unit } | null, dailyDose },
//     duplicate: { generic, where: DUPLICATE_PLACES } | null }] }       saves nothing
//
// Prescriptions (GET /opd/visits/:id/prescriptions; POST .../prescriptions answers 201 with
//   { prescription } as one element of the list; cancel answers 200 with the same):
//   { visitId, prescriptions: [{ id, version, status, signedAt, doctor: { fullName }, cancelledAt, cancelReason,
//       lines: [{ item: { code, name, genericName, strength, form }, dose, doseUnit, route, frequency,
//         durationDays, instructions, allergyCheck, allergyOverrideReason, doseCheck, doseOverrideReason }] }] }
//   newest first
//
// Today's prescriptions (GET /opd/prescriptions/today): { prescriptions: [{ id, visitId, signedAt,
//   patient: { id, uhid, fullName, ageText, sex }, doctor: { fullName }, lineCount }] }
//
// Rejections: 409 prescription_checks { lines: [{ index, problems: ["duplicate" | "allergy_reason_required" |
//   "dose_reason_required"] }] } (nothing saved); 409 allergies_not_reviewed / allergies_changed;
//   404 when the caller is not the visit's doctor; 422 not_in_formulary { itemIds }.
import { z } from "zod";
import {
  DOSE_UNITS,
  FREQUENCIES,
  INSTRUCTIONS_MAX,
  MAX_DOSE,
  MAX_DURATION_DAYS,
  MAX_PRESCRIPTION_LINES,
  MIN_DURATION_DAYS,
  ROUTES,
  toMilli,
} from "../prescription-rules.js";
import { hold, noteText, optionalText, orNull, requiredText, rowVersion, searchText, uuid } from "./common.js";

export * from "../prescription-rules.js";

// ---- Params and queries
export const prescriptionIdParams = z.object({ id: uuid("Not a valid prescription id") }).strict();
export { visitIdParams } from "./opd.js";

/** GET /pharmacy/items?q=: a code, brand or words of a drug name; blank or absent lists the first ones by name. */
export const formularyQuery = z
  .object({
    q: orNull(searchText).optional(),
    // Slice 29 (E2): with the visit or admission being prescribed for (random ids, never patient data), the answer also lists that patient's approved
    // non-formulary medicines, each marked nonFormularyApproved: true. At most one of the two.
    visitId: uuid("Not a valid visit id").optional(),
    admissionId: uuid("Not a valid admission id").optional(),
  })
  .strict()
  .refine((q) => q.visitId === undefined || q.admissionId === undefined, { error: "Give a visit or an admission, not both", path: ["admissionId"] });

// ---- Lines
const DOSE_MESSAGE = "Enter the dose as a number above 0 (up to 3 decimal places)";
const dose = z
  .number({ error: DOSE_MESSAGE })
  .refine((n) => Number.isFinite(n) && n > 0 && n <= MAX_DOSE && toMilli(n) !== null && toMilli(n) > 0, hold(DOSE_MESSAGE));

const lineFields = {
  itemId: uuid("Choose the drug"),
  dose,
  doseUnit: z.enum(DOSE_UNITS, { error: "Choose the dose unit" }),
  route: z.enum(ROUTES, { error: "Choose the route" }),
  frequency: z.enum(FREQUENCIES, { error: "Choose how often" }),
  durationDays: z
    .int({ error: "Enter the number of days" })
    .min(MIN_DURATION_DAYS, hold("Enter at least 1 day"))
    .max(MAX_DURATION_DAYS, hold(`Enter at most ${MAX_DURATION_DAYS} days`)),
  instructions: optionalText(INSTRUCTIONS_MAX),
};

const checkLine = z.object(lineFields).strict();
const signLine = z
  .object({
    ...lineFields,
    allergyOverrideReason: noteText(200).default(null),
    doseOverrideReason: noteText(200).default(null),
  })
  .strict();

const linesOf = (line) =>
  z
    .array(line, { error: "Add at least one drug" })
    .min(1, hold("Add at least one drug"))
    .max(MAX_PRESCRIPTION_LINES, hold(`Prescribe at most ${MAX_PRESCRIPTION_LINES} drugs at a time`));

/** POST /opd/visits/:id/prescriptions/check: 1 to 20 lines. The same drug twice is answered as a duplicate, not refused here. */
export const checkPrescriptionRequest = z.object({ lines: linesOf(checkLine) }).strict();

/** POST /opd/visits/:id/prescriptions (with an Idempotency-Key): the lines, each with the reasons the checks asked for. */
export const signPrescriptionRequest = z.object({ lines: linesOf(signLine) }).strict();

// ---- Cancel (POST /opd/prescriptions/:id/cancel)
export const cancelPrescriptionRequest = z
  .object({
    reason: requiredText(200, 3, "Say why the prescription is cancelled"),
    version: rowVersion,
  })
  .strict();
