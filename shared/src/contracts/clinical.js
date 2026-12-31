// Request schemas for the OPD's clinical routes (Phase 1 slice 4: vitals, the
// allergy review, ICD-10 diagnoses and the consultation note,
// docs/decisions/0007-vitals-allergies-and-consultation.md), under /api/v1/opd,
// shared by the API (validation) and the web app (form checks). Every object
// is strict: an unknown key (bmi, flags, status, signedAt, doctorStaffId,
// patientId, ...) is a 422, never silently dropped. Messages never repeat the
// typed value. The patient's allergies themselves are the patients module's
// (contracts/patients.js); units, BMI and flags are in ../vitals.js.
//
// The answers, for the screens (the API builds each in one place):
//
// VitalsSet (in GET /opd/visits/:id/vitals, and as { vitals } from POST
// /opd/visits/:id/vitals (201) and POST /opd/vitals/:id/entered-in-error):
//   { id, visitId, recordedAt, recordedBy: { displayName },
//     heightCm, weightKg, bmi, systolic, diastolic, pulse, temperatureC, spo2,
//     (each a number in natural units, or null when not taken)
//     ageYears (the patient's completed years when recorded, which chose the band),
//     rangeSet: { id, version, status } | null (the set it was checked against; null: none in force),
//     flags: { BMI?, SYSTOLIC?, DIASTOLIC?, PULSE?, TEMPERATURE?, SPO2? } (LOW | NORMAL | HIGH | NO_RANGE, for the values taken),
//     status: ACTIVE | ENTERED_IN_ERROR, errorReason, version }
//
// Visit vitals (GET /opd/visits/:id/vitals):
//   { visit: { id, status, serviceDate, patient: { id, uhid, fullName, sex, ageText } },
//     ageYears (today; null when the birth date is after today),
//     rangeSet: { id, version, status, effectiveFrom } | null (the set in force today),
//     ranges: { MEASURE: { low, high } } (the set's ranges for the patient's age today; a measure missing: no range),
//     sets: [VitalsSet] (newest first, entered-in-error ones included) }
//
// Vitals worklist (GET /opd/vitals/worklist): { serviceDate, rangeSet (as above) | null,
//   doctors: [{ doctor: { staffId, fullName }, department: { id, name },
//     visits: [{ id, version, status, token: { no, issuedAt }, visitType,
//               patient: { id, uhid, fullName, sex, ageText },
//               vitals: { count, lastRecordedAt, outOfRange } }] }] }
//   Today's WAITING and IN_CONSULTATION visits, by department and doctor, in token order;
//   vitals.count counts the ACTIVE sets; outOfRange: the latest ACTIVE set has a LOW or HIGH flag;
//   noRange: the latest ACTIVE set has a NO_RANGE value (e.g. a child under the range set's lowest age).
//   My queue items carry the same two as vitalsFlagged / vitalsNoRange, plus serviceDate and carriedOver
//   (an earlier day's visit still IN_CONSULTATION).
//
// Diagnosis search (GET /opd/diagnosis-codes?q=): { codes: [{ code, title }] }, at most 20,
//   codes starting with the query first, then titles holding every word.
//
// Allergy review (POST /opd/visits/:id/allergy-review, 201):
//   { review: { id, visitId, reviewedAt, reviewedBy: { displayName }, listDigest } }
//
// The note (GET /opd/visits/:id/note, and as { note } from every note write):
//   { visitId, note: null | {
//       id, status: DRAFT | SIGNED, version, currentVersion (signed versions so far),
//       doctor: { staffId, fullName },
//       draft: null | { complaints, history, examination, advice,
//                        diagnoses: [{ code, title, qualifier, isPrincipal }] }
//         (only to the visit's own doctor, and only while DRAFT),
//       versions: [{ versionNo, complaints, history, examination, advice,
//                    diagnoses: [{ code, title, qualifier, isPrincipal }],
//                    signedAt, signedBy: { displayName }, amendmentReason,
//                    allergyReview: { reviewedAt, listDigest } }] (newest first) },
//     mine: true when the signed-in user is the visit's doctor (may write) }
import { z } from "zod";
import { MEASURE_SCALE, TEMPERATURE_UNITS, VITAL_LIMITS, fromScaled, hasAtMostDecimals, temperatureCTenthsOf, toScaled } from "../vitals.js";
import { HIDDEN, HIDDEN_MESSAGE, hold, orNull, requiredText, rowVersion, searchText, uuid } from "./common.js";

export { VITAL_FLAGS, VITAL_MEASURES, RANGE_SET_STATUSES, TEMPERATURE_UNITS } from "../vitals.js";

export const VITALS_STATUSES = Object.freeze(["ACTIVE", "ENTERED_IN_ERROR"]);
export const NOTE_STATUSES = Object.freeze(["DRAFT", "SIGNED"]);

/** Lengths of the note's four sections (characters, after normalising). */
export const NOTE_SECTION_LIMITS = Object.freeze({ complaints: 2000, history: 4000, examination: 4000, advice: 2000 });
/** The most diagnoses one note version holds. */
export const MAX_DIAGNOSES = 12;
/** The most codes one diagnosis search returns. */
export const MAX_DIAGNOSIS_RESULTS = 20;

// ---- Params and queries
export const vitalsIdParams = z.object({ id: uuid("Not a valid vitals id") }).strict();
export { visitIdParams } from "./opd.js";

/** GET /opd/diagnosis-codes?q=: a code ("J06", "j06.9") or words of a title. Never patient data. */
export const diagnosisSearchQuery = z.object({ q: searchText }).strict();

// ---- Vitals (POST /opd/visits/:id/vitals, with an Idempotency-Key)

const NUMBER_MESSAGE = "Enter a number";

/**
 * An optional measurement in natural units: a number with at most `decimals`
 * decimals within [min, max] (natural units), or null / absent when not taken.
 * Never a string: the form sends numbers.
 */
export const measurement = (min, max, decimals, unit) => {
  const range = `Enter a value from ${min} to ${max} ${unit}`.trimEnd();
  return z
    .number({ error: NUMBER_MESSAGE })
    .refine(Number.isFinite, hold(NUMBER_MESSAGE))
    .refine((v) => hasAtMostDecimals(v, decimals), hold(decimals === 0 ? "Enter a whole number" : `Use at most ${decimals} decimal${decimals > 1 ? "s" : ""}`))
    .refine((v) => v >= min && v <= max, range)
    .nullable()
    .default(null);
};

const L = VITAL_LIMITS;
const TEMP_RANGE_C = "Enter a temperature from 25.0 to 45.0 °C";
const TEMP_RANGE_F = "Enter a temperature from 77.0 to 113.0 °F";

/** A temperature as typed: { value (one decimal), unit: "C" | "F" }; stored in tenths of °C. */
export const temperatureInput = z
  .object({
    value: z
      .number({ error: "Enter the temperature" })
      .refine(Number.isFinite, hold("Enter the temperature"))
      .refine((v) => hasAtMostDecimals(v, 1), hold("Use at most 1 decimal")),
    unit: z.enum(TEMPERATURE_UNITS, { error: "Choose °C or °F" }),
  })
  .strict()
  .superRefine((t, ctx) => {
    const c = temperatureCTenthsOf(t);
    if (c < L.temperatureCTenths.min || c > L.temperatureCTenths.max) {
      ctx.addIssue({ code: "custom", path: ["value"], message: t.unit === "F" ? TEMP_RANGE_F : TEMP_RANGE_C });
    }
  });

const VITALS_FIELDS = ["heightCm", "weightKg", "systolic", "diastolic", "pulse", "temperature", "spo2"];

/**
 * A set of vitals. Every field is optional; at least one is required. Blood
 * pressure is a pair (both or neither, the diastolic below the systolic). The
 * server computes BMI (when height and weight are both given) and the flags,
 * and takes the time from its own clock.
 */
export const recordVitalsRequest = z
  .object({
    heightCm: measurement(L.heightMm.min / 10, L.heightMm.max / 10, 1, "cm"),
    weightKg: measurement(L.weightG.min / 1000, L.weightG.max / 1000, 3, "kg"),
    systolic: measurement(L.systolic.min, L.systolic.max, 0, "mmHg"),
    diastolic: measurement(L.diastolic.min, L.diastolic.max, 0, "mmHg"),
    pulse: measurement(L.pulse.min, L.pulse.max, 0, "per minute"),
    temperature: temperatureInput.nullable().default(null),
    spo2: measurement(L.spo2.min, L.spo2.max, 0, "%"),
  })
  .strict()
  .refine((v) => VITALS_FIELDS.some((f) => v[f] !== null), { error: "Enter at least one value", when: (p) => p.issues.length === 0 })
  .refine((v) => (v.systolic === null) === (v.diastolic === null), {
    error: "Enter both the systolic and the diastolic pressure",
    path: ["diastolic"],
    when: (p) => p.issues.length === 0,
  })
  .refine((v) => v.systolic === null || v.diastolic === null || v.diastolic < v.systolic, {
    error: "The diastolic pressure must be below the systolic",
    path: ["diastolic"],
    when: (p) => p.issues.length === 0,
  });

/**
 * A parsed recordVitalsRequest in stored units: { heightMm, weightG, systolic,
 * diastolic, pulse, temperatureCTenths, spo2 }, null where not taken.
 */
export function vitalsToStored(v) {
  return {
    heightMm: toScaled(v.heightCm, 10),
    weightG: toScaled(v.weightKg, 1000),
    systolic: v.systolic,
    diastolic: v.diastolic,
    pulse: v.pulse,
    temperatureCTenths: v.temperature === null ? null : temperatureCTenthsOf(v.temperature),
    spo2: v.spo2,
  };
}

/** Stored units back to the reading the API shows: { heightCm, weightKg, bmi, systolic, diastolic, pulse, temperatureC, spo2 }. */
export function storedToReading(s) {
  return {
    heightCm: fromScaled(s.heightMm, 10),
    weightKg: fromScaled(s.weightG, 1000),
    bmi: fromScaled(s.bmiTenths, MEASURE_SCALE.BMI),
    systolic: s.systolic,
    diastolic: s.diastolic,
    pulse: s.pulse,
    temperatureC: fromScaled(s.temperatureCTenths, MEASURE_SCALE.TEMPERATURE),
    spo2: s.spo2,
  };
}

/** POST /opd/vitals/:id/entered-in-error: why, and the set's version (stale: 409 conflict). */
export const vitalsInErrorRequest = z
  .object({
    reason: requiredText(200, 3, "Say why this set was entered in error"),
    version: rowVersion,
  })
  .strict();

// ---- The allergy review (POST /opd/visits/:id/allergy-review, with an Idempotency-Key)

/** The listDigest GET /patients/:id/allergies gave: 64 lower-case hex characters. */
export const listDigest = z
  .string({ error: "Reload the allergies: the list on your screen is missing" })
  .regex(/^[0-9a-f]{64}$/, "Reload the allergies: the list on your screen is missing");

/**
 * The visit's doctor confirms the allergy list as shown. 409 allergies_changed
 * when the list changed since it was read; 409 allergies_not_recorded while
 * nothing is recorded (add the allergies, or record "No known allergies", first).
 */
export const allergyReviewRequest = z.object({ listDigest }).strict();

// ---- The note

/**
 * One section of the note: free text over several lines. Line breaks are
 * kept (\r\n and \r become \n; three or more in a row become two), tabs become
 * spaces, spaces at the ends of lines and of the whole text go; other control
 * and format characters are refused. Blank means null (a draft may be empty).
 */
export const noteSection = (max) =>
  orNull(
    z
      .string({ error: "Enter text" })
      .overwrite((s) =>
        s
          .replace(/\r\n?/g, "\n")
          .replace(/\t/g, " ")
          .replace(/[ ]+\n/g, "\n")
          .replace(/\n{3,}/g, "\n\n")
          .trim(),
      )
      .refine((s) => !HIDDEN.test(s.replace(/\n/g, " ")), hold(HIDDEN_MESSAGE))
      .max(max, `Use at most ${max} characters`),
  ).default(null);

/** An ICD-10 code as WHO writes it (J06.9, I10, A97.0), upper-cased; the server checks it is in the master and active. */
export const icd10Code = z
  .string({ error: "Choose a diagnosis" })
  .overwrite((s) => s.trim().toUpperCase())
  .regex(/^[A-Z][0-9]{2}(?:\.[0-9]{1,2})?$/, "Choose a diagnosis from the ICD-10 list");

export const diagnosisInput = z
  .object({
    code: icd10Code,
    qualifier: orNull(requiredText(200, 2, "Write at least 2 characters")).default(null),
    isPrincipal: z.boolean({ error: "Say whether this is the principal diagnosis" }),
  })
  .strict();

/**
 * PUT /opd/visits/:id/note/draft: the whole draft, and the note's version
 * (0 for a note not started yet; stale: 409 conflict). A draft may be
 * incomplete: no diagnosis, or none principal yet. Each code once; at most
 * one principal.
 */
export const noteDraftRequest = z
  .object({
    complaints: noteSection(NOTE_SECTION_LIMITS.complaints),
    history: noteSection(NOTE_SECTION_LIMITS.history),
    examination: noteSection(NOTE_SECTION_LIMITS.examination),
    advice: noteSection(NOTE_SECTION_LIMITS.advice),
    diagnoses: z
      .array(diagnosisInput, { error: "Send the list of diagnoses" })
      .max(MAX_DIAGNOSES, `At most ${MAX_DIAGNOSES} diagnoses`)
      .default(() => []),
    version: rowVersion,
  })
  .strict()
  .refine((d) => new Set(d.diagnoses.map((x) => x.code)).size === d.diagnoses.length, {
    error: "Each diagnosis can be listed only once",
    path: ["diagnoses"],
    when: (p) => p.issues.length === 0,
  })
  .refine((d) => d.diagnoses.filter((x) => x.isPrincipal).length <= 1, {
    error: "Only one diagnosis can be the principal one",
    path: ["diagnoses"],
    when: (p) => p.issues.length === 0,
  });

/**
 * POST /opd/visits/:id/note/sign: the note's version and, when this signing
 * is an amendment (a version was signed before), the reason for it (409
 * reason_required without one; a first signing takes none: 422). Refused:
 * 409 allergies_not_reviewed (no review in this visit), allergies_changed
 * (the list changed after the review), no_principal_diagnosis.
 */
export const signNoteRequest = z
  .object({
    version: rowVersion,
    amendmentReason: orNull(requiredText(500, 3, "Say why the note is amended")).default(null),
  })
  .strict();

/** POST /opd/visits/:id/note/amend: opens a draft from the last signed version (the note's version; stale: 409 conflict). */
export const amendNoteRequest = z.object({ version: rowVersion }).strict();
