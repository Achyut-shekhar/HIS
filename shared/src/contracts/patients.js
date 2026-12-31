// Request schemas for /api/v1/patients, shared by the API (validation) and the
// web app (form checks), so a rule is written once. Every object is strict: an
// unknown key (uhid, status, nameKey, ...) is a 422, never silently dropped.
// Messages never repeat the typed value. Rules that need "today" or several
// fields at once are in ../patient-rules.js.
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import { MAX_AGE_YEARS } from "../patient-rules.js";
import { isValidUhid, normaliseUhid } from "../uhid.js";
import { collapse, HIDDEN, HIDDEN_MESSAGE, hold, noteText, optionalText, orNull, OTHER_NEEDS_NOTE, requiredText, rowVersion, textOrNull, uuid } from "./common.js";

export { optionalText } from "./common.js";

export const PATIENT_SEX = Object.freeze(["FEMALE", "MALE", "OTHER"]);
/** Every sex a stored patient can show. UNKNOWN belongs only to an unknown emergency patient (is_unknown) and is never accepted by registration, search or edit, which use PATIENT_SEX. */
export const PATIENT_SEX_STORED = Object.freeze([...PATIENT_SEX, "UNKNOWN"]);
export const RELATIONS = Object.freeze(["FATHER", "MOTHER", "HUSBAND", "WIFE", "GUARDIAN"]);
export const NOT_DUPLICATE_REASONS = Object.freeze(["DIFFERENT_RELATIVE", "DIFFERENT_BIRTH_DATE", "FAMILY_MEMBER", "TWIN", "OTHER"]);
export const CHANGE_REASONS = Object.freeze([
  "SPELLING_CORRECTION",
  "ENTRY_ERROR",
  "DOCUMENT_SEEN",
  "NAME_CHANGE",
  "CONTACT_UPDATE",
  "OTHER",
]);
// As many decisions as the duplicate check can list candidates (200 by name +
// 50 by mobile + 10 by old number, its retrieval LIMITs in the backend's
// duplicate-check.repo.js, where a test keeps the two in step). Every LIKELY
// candidate it lists must be decided, so a lower cap could make a
// registration impossible.
export const MAX_DUPLICATE_DECISIONS = 260;
const PG_INT_MAX = 2_147_483_647;

// ---- Names: Latin letters only, so look-alike letters from other scripts are refused.
const NAME_CHARS = /^[A-Za-z][A-Za-z .'-]*$/;
// A title as the whole first word: "Mr Ramesh", "Mr. Ramesh", "Mr.Ramesh", "Smt-Sunita", "Dr".
// (Stricter than \b\.?\s: the name key drops these words, so a name made only
// of a title and initials would leave nothing to match on.)
const TITLE = /^(?:mr|mrs|ms|miss|dr|smt)(?![a-z])/i;
const FULL_WORD = /[A-Za-z]{2,}/;
const INITIALS_ONLY = "Enter at least one full word, not only initials";

export const personName = z
  .string({ error: "Enter the name" })
  .overwrite(collapse)
  .min(1, hold("Enter the name"))
  .min(2, hold("Enter at least 2 letters"))
  .max(100, hold("Use at most 100 characters"))
  .regex(NAME_CHARS, hold("Use English letters, spaces, dots, apostrophes and hyphens"))
  .refine((s) => !TITLE.test(s), hold("Leave out titles such as Mr or Smt"))
  .regex(FULL_WORD, hold(INITIALS_ONLY));

// ---- Mobile: Indian mobile numbers only; prefixes +91, 0091, 91 and 0 are dropped.
const MOBILE_IN = /^(?:\+91|0091|91|0)?([6-9]\d{9})$/;
const MOBILE_MESSAGE = "Enter a 10-digit mobile number starting with 6, 7, 8 or 9";
export const mobileNumber = z
  .string({ error: MOBILE_MESSAGE })
  .overwrite((s) => {
    const compact = s.replace(/[\s-]/g, "");
    return compact.match(MOBILE_IN)?.[1] ?? compact;
  })
  .regex(/^[6-9]\d{9}$/, MOBILE_MESSAGE);

const PIN_MESSAGE = "A PIN code has 6 digits and does not start with 0";
export const pinCode = z.string({ error: PIN_MESSAGE }).trim().regex(/^[1-9]\d{5}$/, PIN_MESSAGE);

// ---- Email: trimmed, clean text, lower-cased, valid address (at most 254 characters).
const EMAIL_MESSAGE = "Enter a valid email address";
export const emailAddress = z
  .string({ error: EMAIL_MESSAGE })
  .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
  .trim()
  .max(254, hold("Use at most 254 characters"))
  .regex(/^[^ @]+@[^ @]+\.[^ @]+$/, hold(EMAIL_MESSAGE))
  .pipe(z.email(hold(EMAIL_MESSAGE)))
  .overwrite((s) => s.toLowerCase());

// Old hospital numbers: checked as typed (ASCII only), then upper-cased, so
// Unicode case mapping can never turn another character into A-Z.
const LEGACY_MRN_MESSAGE = "An old hospital number has up to 32 letters, digits, / or -, and starts with a letter or digit";
export const legacyMrn = z
  .string({ error: LEGACY_MRN_MESSAGE })
  .overwrite((s) => s.replace(/\s+/g, ""))
  .regex(/^[A-Za-z0-9][A-Za-z0-9/-]{0,31}$/, hold(LEGACY_MRN_MESSAGE))
  .overwrite((s) => s.toUpperCase());

// ---- Free text (rules in ./common.js): trimmed, inner spaces collapsed,
// blank means null, hidden characters refused.
const noteOrNull = noteText(200);

// ---- Birth: a date, or an age that the server turns into an estimated date.
const wholeNumber = (max, message) => z.int({ error: message }).min(0, message).max(max, message);
const birthDateInput = z
  .object({
    kind: z.literal("DATE"),
    date: z.string({ error: "Enter the date of birth" }).refine(isDateOnly, "Enter a real date as YYYY-MM-DD"),
  })
  .strict();
const birthAgeInput = z
  .object({
    kind: z.literal("AGE"),
    years: wholeNumber(MAX_AGE_YEARS, `Years must be a whole number from 0 to ${MAX_AGE_YEARS}`),
    months: wholeNumber(11, "Months must be a whole number from 0 to 11").default(0),
    days: wholeNumber(30, "Days must be a whole number from 0 to 30").default(0),
  })
  .strict()
  .refine((a) => a.years + a.months + a.days > 0, "For a newborn, enter the date of birth");
export const birthInput = z.discriminatedUnion("kind", [birthDateInput, birthAgeInput], {
  error: "Enter the age or the date of birth",
});

const sex = z.enum(PATIENT_SEX, { error: "Choose the sex" });

export const relative = z
  .object({
    relation: z.enum(RELATIONS, { error: "Choose the relation" }),
    name: personName,
  })
  .strict();

// ---- Registration
export const patientFields = z
  .object({
    fullName: personName,
    sex,
    birth: birthInput,
    mobile: orNull(mobileNumber).default(null),
    noMobile: z.boolean({ error: "Tick 'No mobile' or leave it clear" }).default(false),
    relative: relative.nullable().default(null),
    relativePhone: orNull(mobileNumber).default(null),
    email: orNull(emailAddress).default(null),
    addressLine: optionalText(200),
    cityOrVillage: optionalText(100),
    pinCode: orNull(pinCode).default(null),
    legacyMrn: orNull(legacyMrn).default(null),
  })
  .strict()
  // Exactly one of a mobile or "No mobile". The two cases name different
  // fields, so a badly typed number keeps its own message on `mobile`.
  .refine((p) => p.mobile !== null || p.noMobile, { error: "Enter a mobile number or tick 'No mobile'", path: ["mobile"] })
  .refine((p) => p.mobile === null || !p.noMobile, { error: "Clear the mobile number or untick 'No mobile'", path: ["noMobile"] });

const duplicateDecision = z
  .object({
    candidateId: uuid("Not a valid candidate"),
    reason: z.enum(NOT_DUPLICATE_REASONS, { error: "Choose why this is a different person" }),
    note: noteOrNull.default(null),
  })
  .strict()
  .refine((d) => d.reason !== "OTHER" || d.note !== null, { error: OTHER_NEEDS_NOTE, path: ["note"] });

const duplicateReview = z
  .object({
    seen: z.boolean().default(false),
    decisions: z
      .array(duplicateDecision)
      .max(MAX_DUPLICATE_DECISIONS, `At most ${MAX_DUPLICATE_DECISIONS} decisions`)
      .default(() => []),
  })
  .strict()
  .refine((r) => new Set(r.decisions.map((d) => d.candidateId)).size === r.decisions.length, {
    error: "Each candidate can be decided only once",
    path: ["decisions"],
  });

export const registerPatientRequest = z
  .object({
    patient: patientFields,
    duplicateReview: duplicateReview.default(() => ({ seen: false, decisions: [] })),
  })
  .strict();

// ---- Search (POST, so nothing typed appears in a URL)
const uhidInput = z
  .string({ error: "Enter the UHID" })
  .overwrite(normaliseUhid)
  .regex(/^\d+$/, hold("A UHID has 11 digits"))
  .regex(/^[1-9]\d{10}$/, hold("A UHID has 11 digits and does not start with 0"))
  .refine(isValidUhid, "One digit of this UHID is wrong; check the card");

// Looser than personName: titles and punctuation are allowed, because the
// database folds the query with the same his_name_key as the stored names.
const searchName = z
  .string({ error: "Enter a name" })
  .overwrite(collapse)
  .min(2, hold("Enter at least 2 letters"))
  .max(100, hold("Use at most 100 characters"))
  .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
  .regex(FULL_WORD, hold(INITIALS_ONLY));

export const patientSearchRequest = z.discriminatedUnion(
  "by",
  [
    z.object({ by: z.literal("uhid"), uhid: uhidInput }).strict(),
    z.object({ by: z.literal("mobile"), mobile: mobileNumber }).strict(),
    z.object({ by: z.literal("legacyMrn"), legacyMrn }).strict(),
    z.object({ by: z.literal("name"), name: searchName, birth: birthInput, sex: sex.optional() }).strict(),
  ],
  { error: "Search by uhid, mobile, legacyMrn or name" },
);

// ---- Demographic edits. No defaults inside `changes`: an absent key means "unchanged".
export const updatePatientRequest = z
  .object({
    version: z.int().min(0).max(PG_INT_MAX),
    reason: z.enum(CHANGE_REASONS, { error: "Choose the reason for the change" }),
    note: noteOrNull.default(null),
    changes: z
      .object({
        fullName: personName.optional(),
        sex: sex.optional(),
        birth: birthInput.optional(),
        mobile: orNull(mobileNumber).optional(),
        relative: relative.nullable().optional(),
        relativePhone: orNull(mobileNumber).optional(),
        email: orNull(emailAddress).optional(),
        addressLine: textOrNull(200).optional(),
        cityOrVillage: textOrNull(100).optional(),
        pinCode: orNull(pinCode).optional(),
      })
      .strict()
      // Only when everything else in `changes` is valid, so it never hides the real message.
      .refine((c) => Object.values(c).some((v) => v !== undefined), {
        error: "Change at least one field",
        when: (payload) => payload.issues.length === 0,
      }),
  })
  .strict()
  .refine((u) => u.reason !== "OTHER" || u.note !== null, { error: OTHER_NEEDS_NOTE, path: ["note"] });

/** GET/PATCH /patients/:id. */
export const patientIdParams = z.object({ id: uuid("Not a valid patient id") }).strict();

// ---- Allergies (Phase 1 slice 4, C4: the patient's own list, read and
// recorded by doctors and OPD nurses; front office and cashiers never see it).
//
// AllergyView (GET /patients/:id/allergies, and every allergy write answers
// { allergies: AllergyView }):
//   { patientId, state: ALLERGY_STATES, version (of the state: 0 while nothing was ever recorded),
//     listDigest (64 hex: the list as sent, for the visit's review),
//     allergies: [{ id, substance, reaction, severity, status, errorReason, version,
//                   recordedAt, recordedBy: { displayName } }]
//       (ACTIVE first, SEVERE first, then by substance; entered-in-error ones last),
//     review: null | { id, reviewedAt, reviewedBy: { displayName }, listDigest, current }
//       (only with ?visitId=: that visit's latest review; current: the list has not changed since) }

/** UNKNOWN: never recorded; NONE_KNOWN: "No known allergies" recorded; HAS_ALLERGIES: at least one ACTIVE allergy. */
export const ALLERGY_STATES = Object.freeze(["UNKNOWN", "NONE_KNOWN", "HAS_ALLERGIES"]);
export const ALLERGY_SEVERITIES = Object.freeze(["MILD", "MODERATE", "SEVERE", "UNKNOWN"]);
export const ALLERGY_STATUSES = Object.freeze(["ACTIVE", "ENTERED_IN_ERROR"]);

/** GET /patients/:id/allergies?visitId=: the review of one of the patient's visits too (a visit of another patient: 404). */
export const allergiesQuery = z.object({ visitId: uuid("Not a valid visit id").optional() }).strict();
/** POST /patients/:id/allergies/:allergyId/entered-in-error. */
export const allergyParams = z.object({ id: uuid("Not a valid patient id"), allergyId: uuid("Not a valid allergy id") }).strict();

/** POST /patients/:id/allergies (with an Idempotency-Key): one allergy, ACTIVE. The patient's state becomes HAS_ALLERGIES. */
export const addAllergyRequest = z
  .object({
    substance: requiredText(100, 2, "Enter what the patient is allergic to"),
    reaction: optionalText(200),
    severity: z.enum(ALLERGY_SEVERITIES, { error: "Choose the severity (Unknown if not known)" }),
  })
  .strict();

/** POST /patients/:id/allergies/:allergyId/entered-in-error: why, and the allergy's version (stale: 409 conflict). */
export const allergyInErrorRequest = z
  .object({
    reason: requiredText(200, 3, "Say why this allergy was entered in error"),
    version: rowVersion,
  })
  .strict();

/**
 * POST /patients/:id/allergies/none-known: "No known allergies", with the
 * state's version as read (stale: 409 conflict); 409 active_allergy_exists
 * while an ACTIVE allergy is on the list (mark it entered in error first).
 */
export const noKnownAllergiesRequest = z.object({ version: rowVersion }).strict();

// ---- Identify an unknown emergency patient (slice 14, E4.4): POST /patients/:id/identify (Idempotency-Key,
// ed.patient.identify). Only an is_unknown patient, once (409 patient_not_unknown after). Answers { patient: as
// GET /patients/:id } for NO_OTHER_RECORD (is_unknown becomes false, UHID kept, revision reason IDENTIFIED) and
// { patient, notedUhid } for HAS_RECORD (nothing about the person changes; the UHID is noted on the case for the
// patient merge of slice 15). The sex must become a real one: PATIENT_SEX, never UNKNOWN.
export const identifyPatientRequest = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("NO_OTHER_RECORD"), version: rowVersion, patient: patientFields }).strict(),
    z.object({ kind: z.literal("HAS_RECORD"), version: rowVersion, existingUhid: uhidInput }).strict(),
  ],
  { error: "Say whether the patient has no other record or already has a UHID" },
);
