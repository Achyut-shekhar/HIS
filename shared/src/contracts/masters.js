// Request schemas and answer shapes of the masters screens (Phase 1 slice 13,
// docs/decisions/0017-masters.md), for all three owning departments in one
// file, shared by the API and the web app. Every object is strict: an unknown key
// (a price, a status, a version of the new set, an approver, a name that is fixed
// after creation) is a 422. Doses and limits travel as decimal STRINGS, never
// floats. Times are UTC ISO strings, dates YYYY-MM-DD. No free text is ever in a URL:
// searches are POSTs and ids are random UUIDs.
//
// EVERY CHANGE IS A REQUEST: the three propose routes create an approval request
// ({ change }) and answer { requestId, status: "PENDING" } (201, Idempotency-Key).
// Each `.../check` route takes the same body and validates without saving: 200
// { ok: true } or 422 rule_violated { errors: [{ path, code, message }] }.
// The decision, withdrawing and the inbox are the platform's /approvals routes.
//
// Kinds (permission pair, see shared/src/permissions.js):
//   PHARMACY_FORMULARY_CHANGE "pharmacy.formulary_change"  pharmacy.master.propose / .approve  ops FORMULARY_OPS
//   LAB_TEST_SETUP_CHANGE     "lab.test_setup_change"      lab.master.propose / .approve       ops LAB_SETUP_OPS
//   RADIOLOGY_STUDY_SETUP_CHANGE "radiology.study_setup_change" radiology.master.propose / .approve  ops RADIOLOGY_SETUP_OPS
//
// ---- Routes (read permission = <module>.master.read; GETs for ids, POST searches for free text)
// POST /pharmacy/masters/formulary/search  (formularySearchRequest)
//      -> { items: [FormularyItem], generics: [FormularyGeneric], nextCursor }   (kind ITEMS fills items, GENERICS fills generics; the other is [])
// GET  /pharmacy/masters/generics/:id      -> { generic: FormularyGeneric, items: [FormularyItem] }
// GET  /pharmacy/masters/items/:id         -> { item: FormularyItem }
// GET  /pharmacy/masters/dose-rules        -> { doseRules: DoseRuleSet }
// POST /pharmacy/masters/vendors/search    (vendorSearchRequest) -> { vendors: [Vendor], nextCursor }
// POST /pharmacy/masters/changes (201, Idempotency-Key) and /changes/check   (formularyChangeRequest)
// POST /lab/masters/tests/search           (setupSearchRequest) -> { tests: [LabTestSetup], nextCursor }
// GET  /lab/masters/tests/:serviceId       -> { test: LabTestSetup, definition: LabDefinition | null }
// POST /lab/masters/changes (201, Idempotency-Key) and /changes/check        (labSetupChangeRequest)
// POST /radiology/masters/studies/search   (setupSearchRequest) -> { studies: [StudySetup], nextCursor }
// GET  /radiology/masters/studies/:serviceId -> { study: StudySetup, definition: StudyDefinition | null }
// POST /radiology/masters/changes (201, Idempotency-Key) and /changes/check  (radiologySetupChangeRequest)
//
// ---- Answers
// Person: { staffId, fullName }.
// Pending: { requestId, op: <the kind's ops>, proposedBy: Person, proposedAt, note: string|null, summary: string }
//   (one per waiting request about the subject; the lists show "Waiting for approval" when pending is not empty).
//
// FormularyGeneric: { id, name, allergyTerms: [string] (lower case), active, highAlert (slice 20: a second pharmacist checks an inpatient order), itemCount, activeItemCount, pending: [Pending] }
// FormularyItem: { id, code, genericId, genericName, brandName: string|null, form: DRUG_FORMS, strength, doseUnit: DOSE_UNITS,
//     defaultRoute: ROUTES, schedule: DRUG_SCHEDULES, inFormulary, active, pending: [Pending] }
// Vendor: { id, name, gstin: string|null, active, pending: [Pending] }
// DoseRuleSet: { version, status: MASTER_STATUSES, effectiveFrom, note: string|null,
//     rules: [{ genericId, genericName, route: ROUTES, doseUnit: DOSE_UNITS, minSingle, maxSingle, maxDaily }]   (canonical decimal strings, sorted by genericName then route),
//     pending: [Pending] }
//
// LabTestSetup (one row per active Laboratory-department service): { serviceId, code, name, state: SETUP_STATES,
//     container: SAMPLE_CONTAINERS|null, needsPathologist: boolean|null, version: number|null (the current set), status: MASTER_STATUSES|null,
//     parameterCount: number|null, pending: [Pending] }
//   state: NOT_SET_UP (no definition, nothing pending), WAITING (no definition and a DEFINITION_CREATE is pending),
//   else the current set's status (PROVISIONAL or APPROVED). A set-up test with a pending change keeps its state; see pending.
// LabDefinition: { id, serviceId, container, needsPathologist, parameters: [{ code, name, unit: string|null, kind: PARAMETER_KINDS, decimals, position }],
//     currentSet: { version, status: MASTER_STATUSES, effectiveFrom, note: string|null,
//        ranges: [{ parameterCode, sex: RANGE_SEXES, ageMinDays, ageMaxDays: number|null (exclusive), low: string|null, high: string|null }],
//        rules: [{ parameterCode, criticalLow, criticalHigh, deltaKind: DELTA_KINDS|null, deltaThreshold: string|null, deltaWindowDays: number|null }] },
//     versions: [{ version, status, effectiveFrom }] }
// StudySetup (one row per active Radiology-department service): { serviceId, code, name, state: SETUP_STATES, modality: MODALITIES|null,
//     version: number|null, status: MASTER_STATUSES|null, slotMinutes: number|null, usesContrast: boolean|null, pending: [Pending] }
// StudyDefinition: { id, serviceId, modality, currentVersion: { version, status, effectiveFrom, slotMinutes, usesContrast, preparation: string|null,
//     templateTechnique, templateFindings, templateImpression, note: string|null }, versions: [{ version, status, effectiveFrom }] }
//
// ---- Approval payloads. The stored payload of a request is exactly the request body ({ note, change }) with
// the change as validated here (strings trimmed, codes upper-cased). GET /approvals/:id also carries the kind's
// annotation, so a Review screen shows old against new without another call:
//   Annotation (all three kinds): { subject: { label: string, code: string|null }, stale: boolean (a base version is no longer current),
//     existsNow: boolean (a create whose service, code or name has since been taken), before: Before | null; ITEM_CREATE only: genericName: string (the generic's name, existing or new) }
//   Before, by op (the current values of the fields the op can change; null for creates):
//     GENERIC_UPDATE: { name, allergyTerms, active, highAlert }        ITEM_UPDATE: { code, genericName, brandName, defaultRoute, schedule, inFormulary, active }
//     STOCK_ITEM_UPDATE (slice 22): { code, kind, name, unitWord, active }   (STOCK_ITEM_CREATE: { op, code, kind: CONSUMABLE | IMPLANT, name, unitWord }; subject label is the name)
//     VENDOR_UPDATE: { name, active }                        DOSE_RULES: { version, status, rules: [DoseRuleSet rule] }  (the base version)
//     DEFINITION_UPDATE (lab): { needsPathologist }          RANGE_SET: { version, status, parameters: [LabDefinition parameter], ranges, rules }
//     VERSION (radiology): the StudyDefinition currentVersion of baseVersion
//   DOSE_RULES: the Review merges `before.rules` and `change.changes` with mergeDoseRules (masters-rules.js), as the apply does.
//   Creates (GENERIC_CREATE, ITEM_CREATE, VENDOR_CREATE, DEFINITION_CREATE) show their fields only.
//
// ---- The orderables gate (M7). GET /opd/orderables answers each orderable with two more fields (contracts/orders.js header):
//   ready: boolean (false for a Laboratory or Radiology service with no definition), notReadyText: string|null
//   (NOT_SET_UP_TEXT.LAB or NOT_SET_UP_TEXT.RADIOLOGY when not ready). Placing such an order is 422 service_not_set_up { serviceIds }.
import { z } from "zod";
import { DELTA_KINDS, PARAMETER_KINDS, RANGE_SEXES, SAMPLE_CONTAINERS } from "../lab-rules.js";
import {
  STOCK_ITEM_KINDS,
  STOCK_UNIT_WORD_PATTERN,
  DRUG_ITEM_CODE_PATTERN,
  ERROR_TEXT,
  FORMULARY_OPS,
  GSTIN_PATTERN,
  LAB_PARAMETER_CODE_PATTERN,
  LAB_SETUP_OPS,
  MAX_ALLERGY_TERM_LENGTH,
  MAX_ALLERGY_TERMS,
  MAX_DOSE_CHANGES,
  MAX_LAB_PARAMETERS,
  MAX_LAB_RANGES,
  MAX_AGE_DAYS,
  MIN_ALLERGY_TERM_LETTERS,
  RADIOLOGY_SETUP_OPS,
  SETUP_STATES,
  validateDoseRules,
  validateRangeSet,
  doseRuleKey,
} from "../masters-rules.js";
import { DOSE_UNITS, DRUG_FORMS, DRUG_SCHEDULES, ROUTES, toMilli } from "../prescription-rules.js";
import { MAX_REPORT_FINDINGS, MAX_REPORT_IMPRESSION, MAX_REPORT_TECHNIQUE, MAX_SLOT_MINUTES, MIN_SLOT_MINUTES, MODALITIES } from "../radiology-rules.js";
import { HIDDEN, HIDDEN_MESSAGE, collapse, hold, listCursor, noteText, orNull, searchText, textOrNull, uuid } from "./common.js";

export * from "../masters-rules.js";

export const PHARMACY_FORMULARY_CHANGE = "pharmacy.formulary_change";
export const LAB_TEST_SETUP_CHANGE = "lab.test_setup_change";
export const RADIOLOGY_STUDY_SETUP_CHANGE = "radiology.study_setup_change";

// ---- Params
export const masterIdParams = z.object({ id: uuid("Not a valid id") }).strict();
export const serviceIdParams = z.object({ serviceId: uuid("Not a valid service id") }).strict();

// ---- Searches (POST; a blank q lists the first ones by name)
/** POST /pharmacy/masters/formulary/search */
export const formularySearchRequest = z
  .object({
    q: orNull(searchText).optional(),
    kind: z.enum(["ITEMS", "GENERICS"], { error: "Choose items or generics" }).default("ITEMS"),
    includeInactive: z.boolean({ error: "Say whether inactive ones are shown" }).default(false),
    cursor: listCursor.optional(),
  })
  .strict();
/** POST /pharmacy/masters/vendors/search */
export const vendorSearchRequest = z
  .object({ q: orNull(searchText).optional(), includeInactive: z.boolean({ error: "Say whether inactive ones are shown" }).default(false), cursor: listCursor.optional() })
  .strict();
/** POST /lab/masters/tests/search and /radiology/masters/studies/search; `modality` is for radiology only (the lab refuses it in its service). */
export const setupSearchRequest = z
  .object({
    q: orNull(searchText).optional(),
    state: z.enum(SETUP_STATES, { error: "Choose a state" }).optional(),
    modality: z.enum(MODALITIES, { error: "Choose the modality" }).optional(),
    cursor: listCursor.optional(),
  })
  .strict();

// ---- Building blocks
const note = noteText(500).default(null);
const NAME_START = /^[A-Za-z0-9]/;
const masterName = (max, missing) =>
  z
    .string({ error: missing })
    .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
    .overwrite(collapse)
    .min(2, hold("Use at least 2 characters"))
    .max(max, hold(`Use at most ${max} characters`))
    .regex(NAME_START, hold("Start the name with a letter or digit"));
const optionalLabel = (max, min = 2) => textOrNull(max, min).default(null);
const bool = (error) => z.boolean({ error });
const decimalDose = z
  .string({ error: "Enter the dose as a number, up to 3 decimal places" })
  .refine((s) => toMilli(s) !== null, hold(ERROR_TEXT.not_a_dose))
  .overwrite((s) => s.trim());
const limit = z.string({ error: ERROR_TEXT.not_a_decimal }).overwrite((s) => s.trim());
const nullableLimit = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), limit.nullable()).default(null);
const noRepeats = (list) => new Set(list).size === list.length;

/** Pushes validateRangeSet / validateDoseRules errors onto a zod context, as the form's field paths. */
const addIssues = (ctx, errors, prefix = []) => {
  for (const e of errors) {
    const path = [...prefix, ...e.path.split(/[.[\]]+/).filter(Boolean).map((p) => (/^\d+$/.test(p) ? Number(p) : p))];
    ctx.addIssue({ code: "custom", message: ERROR_TEXT[e.code] ?? e.code, path, params: { code: e.code } });
  }
};

// ---- Pharmacy: generics, items, dose rules, vendors
const allergyTerms = z
  .array(
    z
      .string({ error: "Enter an allergy term" })
      .overwrite((s) => collapse(s).toLowerCase())
      .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
      .refine((s) => s.length >= MIN_ALLERGY_TERM_LETTERS, hold(`A term has at least ${MIN_ALLERGY_TERM_LETTERS} letters (shorter ones are never matched)`))
      .refine((s) => s.length <= MAX_ALLERGY_TERM_LENGTH, hold(`Use at most ${MAX_ALLERGY_TERM_LENGTH} characters`)),
    { error: "Enter the allergy terms" },
  )
  .max(MAX_ALLERGY_TERMS, `At most ${MAX_ALLERGY_TERMS} allergy terms`)
  .refine(noRepeats, hold("An allergy term is listed twice"));
const genericName = masterName(120, "Enter the generic name");
const itemCode = z
  .string({ error: "Enter the item code" })
  .overwrite((s) => s.trim().toUpperCase())
  .refine((s) => DRUG_ITEM_CODE_PATTERN.test(s), hold("An item code has 2 to 20 letters, digits or hyphens, and does not start with a hyphen"));
const brandName = optionalLabel(120);
const itemFields = {
  brandName,
  defaultRoute: z.enum(ROUTES, { error: "Choose the default route" }),
  schedule: z.enum(DRUG_SCHEDULES, { error: "Choose the schedule" }),
  inFormulary: bool("Say whether the item is in the formulary"),
};

const doseRuleKeyFields = { genericId: uuid("Not a valid generic id"), route: z.enum(ROUTES, { error: "Choose the route" }), doseUnit: z.enum(DOSE_UNITS, { error: "Choose the dose unit" }) };
/** One change inside DOSE_RULES: SET adds or replaces the rule of that generic, route and dose unit; REMOVE removes it. */
export const doseRuleChange = z.discriminatedUnion(
  "op",
  [
    z.object({ op: z.literal("SET"), ...doseRuleKeyFields, minSingle: decimalDose, maxSingle: decimalDose, maxDaily: decimalDose }).strict(),
    z.object({ op: z.literal("REMOVE"), ...doseRuleKeyFields }).strict(),
  ],
  { error: "Choose set or remove" },
);

export const formularyChange = z.discriminatedUnion(
  "op",
  [
    // Slice 29 (E2): essential = on the hospital's essential medicines list; absent on a create is false.
    z.object({ op: z.literal("GENERIC_CREATE"), name: genericName, allergyTerms, highAlert: bool("Say whether this is a high-alert medicine").default(false), essential: bool("Say whether this is an essential medicine").default(false) }).strict(),
    // highAlert and essential: null leaves the flag as it is (the value of a request made before slice 20 and 29, so a proposal already waiting still validates, describes and applies).
    z.object({ op: z.literal("GENERIC_UPDATE"), genericId: uuid("Not a valid generic id"), allergyTerms, active: bool("Say whether the generic is active"), highAlert: bool("Say whether this is a high-alert medicine").nullable().default(null), essential: bool("Say whether this is an essential medicine").nullable().default(null) }).strict(),
    z
      .object({
        op: z.literal("ITEM_CREATE"),
        code: itemCode,
        // Exactly one of genericId (an existing generic) and newGeneric (created with the item, in the same approval).
        genericId: uuid("Not a valid generic id").nullable().default(null),
        newGeneric: z.object({ name: genericName, allergyTerms, highAlert: bool("Say whether this is a high-alert medicine").default(false) }).strict().nullable().default(null),
        form: z.enum(DRUG_FORMS, { error: "Choose the form" }),
        strength: masterName(60, "Enter the strength"),
        doseUnit: z.enum(DOSE_UNITS, { error: "Choose the dose unit" }),
        ...itemFields,
      })
      .strict()
      .refine((c) => (c.genericId === null) !== (c.newGeneric === null), { error: "Choose an existing generic or give a new one, not both", path: ["genericId"] }),
    z.object({ op: z.literal("ITEM_UPDATE"), itemId: uuid("Not a valid item id"), active: bool("Say whether the item is active"), ...itemFields }).strict(),
    // Slice 22 (O2): a consumable or an implant of the stock item master (no generic, no dose fields): its name, kind and unit word; an implant is serial tracked.
    z
      .object({
        op: z.literal("STOCK_ITEM_CREATE"),
        code: itemCode,
        kind: z.enum(STOCK_ITEM_KINDS, { error: "Choose consumable or implant" }),
        name: masterName(120, "Enter the item name").refine((s) => s.length >= 3, hold("Use at least 3 characters")),
        unitWord: masterName(20, "Enter the unit word, for example piece or pack").refine((s) => STOCK_UNIT_WORD_PATTERN.test(s), hold("Use letters and spaces only, for example piece")),
      })
      .strict(),
    // The name and whether it is active are all that change; the kind, the unit word and the code never do.
    z.object({ op: z.literal("STOCK_ITEM_UPDATE"), itemId: uuid("Not a valid item id"), name: masterName(120, "Enter the item name").refine((s) => s.length >= 3, hold("Use at least 3 characters")), active: bool("Say whether the item is active") }).strict(),
    z
      .object({
        op: z.literal("DOSE_RULES"),
        baseVersion: z.int({ error: "Reload the dose rules: their version is missing" }).min(1, "Reload the dose rules").max(2_147_483_647, "Reload the dose rules"),
        // May be empty with a request note: approve the provisional values as they are (M4).
        changes: z.array(doseRuleChange, { error: "Add the changes" }).max(MAX_DOSE_CHANGES, `At most ${MAX_DOSE_CHANGES} changes in one request`),
      })
      .strict()
      .superRefine((c, ctx) => {
        const keys = c.changes.map(doseRuleKey);
        if (!noRepeats(keys)) ctx.addIssue({ code: "custom", message: ERROR_TEXT.duplicate_key, path: ["changes"] });
        // Shape of each SET rule only (above 0, min <= max <= daily); the server also merges against the base set.
        c.changes.forEach((x, i) => {
          if (x.op === "SET") addIssues(ctx, validateDoseRules([x]).map((e) => ({ ...e, path: e.path.replace(/^rules\[0\]/, `changes[${i}]`) })));
        });
      }),
    z.object({ op: z.literal("VENDOR_CREATE"), name: masterName(120, "Enter the vendor name"), gstin: orNull(z.string({ error: "Enter the GSTIN" }).overwrite((s) => s.trim().toUpperCase()).refine((s) => GSTIN_PATTERN.test(s), hold("A GSTIN has 15 characters, like 05ABCDE1234F1Z5"))).default(null) }).strict(),
    z.object({ op: z.literal("VENDOR_UPDATE"), vendorId: uuid("Not a valid vendor id"), active: bool("Say whether the vendor is active") }).strict(),
  ],
  { error: "Choose what this change does" },
);
/** POST /pharmacy/masters/changes and /changes/check: one change per request. */
export const formularyChangeRequest = z.object({ note, change: formularyChange }).strict();

// ---- Laboratory
const parameterCode = z
  .string({ error: "Enter the parameter code" })
  .overwrite((s) => s.trim().toUpperCase())
  .refine((s) => LAB_PARAMETER_CODE_PATTERN.test(s), hold("A parameter code has up to 30 letters, digits or _, and starts with a letter"));
const labParameter = z
  .object({
    code: parameterCode,
    name: masterName(80, "Enter the parameter name"),
    unit: optionalLabel(30, 1),
    kind: z.enum(PARAMETER_KINDS, { error: "Choose number or text" }),
    decimals: z.int({ error: "Enter the decimal places" }).min(0, "At least 0").max(4, "At most 4"),
  })
  .strict()
  .refine((p) => p.kind === "NUMERIC" || p.decimals === 0, { error: "A text parameter has no decimal places", path: ["decimals"] });

const ageMin = z.int({ error: "Enter the first age in days" }).min(0, "From 0 days").max(MAX_AGE_DAYS, "Too large");
const ageMax = z.int({ error: "Enter the last age in days" }).min(1, "At least 1 day").max(MAX_AGE_DAYS, "Too large").nullable().default(null);
const labRange = z
  .object({ parameterCode, sex: z.enum(RANGE_SEXES, { error: "Choose the sex" }), ageMinDays: ageMin, ageMaxDays: ageMax, low: nullableLimit, high: nullableLimit })
  .strict();
const labRule = z
  .object({
    parameterCode,
    criticalLow: nullableLimit,
    criticalHigh: nullableLimit,
    deltaKind: z.enum(DELTA_KINDS, { error: "Choose the delta kind" }).nullable().default(null),
    deltaThreshold: nullableLimit,
    deltaWindowDays: z.int({ error: "Enter the window in days" }).min(1, "At least 1 day").max(365, "At most 365 days").nullable().default(null),
  })
  .strict();
const rangeSetFields = {
  ranges: z.array(labRange, { error: "Add the ranges" }).max(MAX_LAB_RANGES, `At most ${MAX_LAB_RANGES} ranges`),
  rules: z.array(labRule, { error: "Add the limits" }).max(MAX_LAB_PARAMETERS, `At most ${MAX_LAB_PARAMETERS} sets of limits`),
};
/** The shape checks every side can make without the test's parameters (the server repeats them with the real ones). */
const checkSet = (c, ctx) => addIssues(ctx, validateRangeSet(null, { ranges: c.ranges, rules: c.rules }));
const baseVersion = z.int({ error: "Reload the test: its version is missing" }).min(1, "Reload the test").max(2_147_483_647, "Reload the test");

export const labSetupChange = z.discriminatedUnion(
  "op",
  [
    z
      .object({
        op: z.literal("DEFINITION_CREATE"),
        serviceId: uuid("Not a valid service id"),
        container: z.enum(SAMPLE_CONTAINERS, { error: "Choose the container" }),
        needsPathologist: bool("Say whether a pathologist must release the result"),
        parameters: z
          .array(labParameter, { error: "Add the parameters" })
          .min(1, "Add at least one parameter")
          .max(MAX_LAB_PARAMETERS, `At most ${MAX_LAB_PARAMETERS} parameters`),
        ...rangeSetFields,
      })
      .strict()
      .superRefine((c, ctx) => {
        const codes = c.parameters.map((p) => p.code);
        if (!noRepeats(codes)) ctx.addIssue({ code: "custom", message: ERROR_TEXT.duplicate_parameter, path: ["parameters"] });
        addIssues(ctx, validateRangeSet(c.parameters.map((p) => ({ code: p.code, kind: p.kind })), { ranges: c.ranges, rules: c.rules }));
      }),
    z.object({ op: z.literal("DEFINITION_UPDATE"), definitionId: uuid("Not a valid test id"), needsPathologist: bool("Say whether a pathologist must release the result") }).strict(),
    // A full new set for the existing parameters; may carry the current values unchanged ("Approve as they are").
    z.object({ op: z.literal("RANGE_SET"), definitionId: uuid("Not a valid test id"), baseVersion, ...rangeSetFields }).strict().superRefine(checkSet),
  ],
  { error: "Choose what this change does" },
);
/** POST /lab/masters/changes and /changes/check */
export const labSetupChangeRequest = z.object({ note, change: labSetupChange }).strict();

// ---- Radiology
const reportText = (max) =>
  z
    .string({ error: "Enter the text" })
    .overwrite((s) => s.replace(/\r\n?/g, "\n").replace(/\t/g, " ").trim())
    .refine((s) => !HIDDEN.test(s.replace(/\n/g, " ")), hold(HIDDEN_MESSAGE))
    .refine((s) => s.length <= max, hold(`Use at most ${max} characters`));
const studyVersionFields = {
  slotMinutes: z.int({ error: "Enter the slot length in minutes" }).min(MIN_SLOT_MINUTES, `At least ${MIN_SLOT_MINUTES} minutes`).max(MAX_SLOT_MINUTES, `At most ${MAX_SLOT_MINUTES} minutes`),
  usesContrast: bool("Say whether the study uses contrast"),
  preparation: textOrNull(500, 3).default(null),
  templateTechnique: reportText(MAX_REPORT_TECHNIQUE),
  templateFindings: reportText(MAX_REPORT_FINDINGS),
  templateImpression: reportText(MAX_REPORT_IMPRESSION),
};
export const radiologySetupChange = z.discriminatedUnion(
  "op",
  [
    z.object({ op: z.literal("DEFINITION_CREATE"), serviceId: uuid("Not a valid service id"), modality: z.enum(MODALITIES, { error: "Choose the modality" }), ...studyVersionFields }).strict(),
    // A full new version; may carry the current values unchanged ("Approve as they are"). The modality never changes.
    z.object({ op: z.literal("VERSION"), definitionId: uuid("Not a valid study id"), baseVersion, ...studyVersionFields }).strict(),
  ],
  { error: "Choose what this change does" },
);
/** POST /radiology/masters/changes and /changes/check */
export const radiologySetupChangeRequest = z.object({ note, change: radiologySetupChange }).strict();

/** The op list of each kind, for screens and tests. */
export const OPS_BY_KIND = Object.freeze({
  [PHARMACY_FORMULARY_CHANGE]: FORMULARY_OPS,
  [LAB_TEST_SETUP_CHANGE]: LAB_SETUP_OPS,
  [RADIOLOGY_STUDY_SETUP_CHANGE]: RADIOLOGY_SETUP_OPS,
});