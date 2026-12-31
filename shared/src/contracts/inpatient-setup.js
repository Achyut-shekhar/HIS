// Request schemas and answer shapes for bed setup and room classes and deposits (Phase 2 slice 17, spec W12, W14), shared by the
// API and the web app. Every object is strict: an unknown key (a bed state, a price, a status, an approver, ...) is a 422.
// Two approval kinds go through the one approvals engine, as the masters kinds do (decision 0017):
//   inpatient.bed_setup    maker inpatient.bed_setup.propose (admission desk),   checker inpatient.bed_setup.approve (medical superintendent)
//   inpatient.money_setup  maker inpatient.money_setup.propose (billing executive), checker inpatient.money_setup.approve (billing head)
// Both need recent authentication on approve. A second proposal for the same object while one waits is 409 setup_proposal_pending.
// Creating POSTs (marked IK) take an Idempotency-Key. Paths are under /api/v1/inpatient/setup.
//
// Each change names the object and the `baseVersion` it was written against (its row version: unit, bed, bed class or deposit rule).
// Approval is refused as outdated ("Another change was approved after this was written") when the object's version has moved.
//
// GET /wards (inpatient.bed_setup.propose or inpatient.bed_setup.approve or inpatient.bed.read) -> { departments: [{ id, name }], classes: [ClassRef], wards: [WardSetup], pending: [Pending] }
//   ClassRef: { id, code: BED_CLASSES, name }
//   WardSetup: { id, code, name, kind: SETUP_UNIT_KINDS, department: { id, name } | null, active, version, canDeactivate: boolean (every bed inactive),
//     beds: [BedSetup], pendingCount }
//   BedSetup: { id, code, bedClass: BED_CLASSES, className, state: BED_STATES, active, version, canChangeClass: boolean, canDeactivate: boolean, canReactivate: boolean }
//   (inactive beds are listed here, and only here; the board, the counts and allotment leave them out.)
//   Pending: { approvalId, op: <kind's op>, subject: { label, code | null }, objectId: uuid | null (the unit, bed or bed class: a money proposal names the class for both ops; null for a create),
//     requestedAt, requestedBy: Person, note: string | null }   (shown "waiting for approval" beside the current values)
// POST /bed-proposals (IK, inpatient.bed_setup.propose) body bedSetupRequest -> 201 { approvalId, pending: Pending }
//   409 setup_proposal_pending, 409 bed_not_vacant_for_setup (checked at proposal time too), 409 bed_code_taken (a code already used hospital-wide),
//   409 conflict (stale baseVersion), 404 for an unknown object. At apply time the same state checks run again: an approval of a class change or
//   deactivation for a bed that is now OCCUPIED, RESERVED or in cleaning is refused with bed_not_vacant_for_setup and the proposal stays pending.
//
// GET /money (inpatient.money_setup.propose or inpatient.money_setup.approve) -> { classes: [MoneyClass], services: [{ id, code, name }] (active ACCOMMODATION services), pending: [Pending], reviewNote: MONEY_SETUP_REVIEW_NOTE }
//   MoneyClass: { id, code: BED_CLASSES, name, version, service: { id, code, name }, rule: { id, minimumPaise, lowBalancePaise, status: DEPOSIT_RULE_STATUSES, version } | null }
// POST /money-proposals (IK, inpatient.money_setup.propose) body moneySetupRequest -> 201 { approvalId, pending: Pending }
//   409 setup_proposal_pending, 409 conflict (stale), 422 low_balance_not_below_minimum, 422 service_not_accommodation.
//
// ---- Approval payloads. The stored payload of a request is exactly the request body ({ note, change }) as validated here
// (strings trimmed and collapsed, codes upper-cased). GET /approvals/:id also carries the kind's annotation, so a Review screen shows old
// against new without another call:
//   BedSetupAnnotation: { subject: { label, code | null }, stale: boolean (the object's version moved), existsNow: boolean (a create whose ward or bed code has since been taken),
//     blocked: SETUP_REFUSAL code | "BED_NOT_VACANT_FOR_SETUP" | null (the bed is not in a state that allows the change now), before: Before | null }
//     Before, by op: WARD_RENAME { name } | WARD_SET_ACTIVE { active, activeBeds } | BED_CLASS_CHANGE { bedClass, className, state } | BED_SET_ACTIVE { active, state } | null for creates.
//     WARD_CREATE shows code, name, kind and department name (departmentName); BEDS_ADD shows the ward (unitName, unitCode) and codes.
//   MoneySetupAnnotation: { subject: { label, code }, stale: boolean, before: { name, service: { id, code, name } } | { minimumPaise, lowBalancePaise, status } | null,
//     reviewNote: MONEY_SETUP_REVIEW_NOTE (always shown on the Review screen) }
// Approving values equal to the current ones is allowed ("Approve as they are"); for a deposit rule it turns PROVISIONAL into APPROVED.
import { z } from "zod";
import {
  BED_CLASS_NAME_MAX,
  BED_CODE_MAX,
  BED_CODE_PATTERN,
  DEPOSIT_RULE_PROBLEM_TEXT,
  MAX_BEDS_PER_PROPOSAL,
  SETUP_UNIT_KINDS,
  UNIT_CODE_MAX,
  UNIT_CODE_PATTERN,
  UNIT_NAME_MAX,
  depositRuleProblem,
} from "../setup-rules.js";
import { BED_CLASSES } from "../inpatient-rules.js";
import { MAX_CASH_PAISE } from "../billing-limits.js";
import { HIDDEN, HIDDEN_MESSAGE, collapse, hold, noteText, uuid } from "./common.js";

export * from "../setup-rules.js";

const NOTE_MAX = 300;
const note = noteText(NOTE_MAX).default(null);
const bedClass = z.enum(BED_CLASSES, { error: "Choose the bed class" });
const baseVersion = z.int({ error: "Reload: the version is missing" }).min(0, "Reload the page").max(2_147_483_647, "Reload the page");
const bool = (error) => z.boolean({ error });
const upperCode = (max, pattern, missing, shape) =>
  z
    .string({ error: missing })
    .overwrite((s) => s.trim().toUpperCase())
    .refine((s) => s.length <= max, hold(`Use at most ${max} characters`))
    .refine((s) => pattern.test(s), hold(shape));
const unitCode = upperCode(UNIT_CODE_MAX, UNIT_CODE_PATTERN, "Enter the ward code", "A ward code has 2 to 32 letters, digits or hyphens");
const bedCode = upperCode(BED_CODE_MAX, BED_CODE_PATTERN, "Enter the bed code", "A bed code has up to 20 letters, digits or hyphens");
const setupName = (max, missing) =>
  z
    .string({ error: missing })
    .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
    .overwrite(collapse)
    .min(2, hold("Use at least 2 characters"))
    .max(max, hold(`Use at most ${max} characters`))
    .refine((s) => /^[\p{L}\p{N}]/u.test(s), hold("Start with a letter or a digit"));

// ---- inpatient.bed_setup
const bedCodes = z
  .array(bedCode, { error: "Enter the bed codes" })
  .min(1, "Add at least one bed")
  .max(MAX_BEDS_PER_PROPOSAL, `Add at most ${MAX_BEDS_PER_PROPOSAL} beds in one proposal`)
  .refine((list) => new Set(list).size === list.length, "A bed code is repeated");

export const bedSetupChange = z.discriminatedUnion(
  "op",
  [
    z.object({ op: z.literal("WARD_CREATE"), code: unitCode, name: setupName(UNIT_NAME_MAX, "Enter the ward name"), kind: z.enum(SETUP_UNIT_KINDS, { error: "Choose Ward or ICU" }), departmentId: uuid("Choose the department") }).strict(),
    z.object({ op: z.literal("WARD_RENAME"), unitId: uuid("Choose the ward"), name: setupName(UNIT_NAME_MAX, "Enter the ward name"), baseVersion }).strict(),
    z.object({ op: z.literal("WARD_SET_ACTIVE"), unitId: uuid("Choose the ward"), active: bool("Say whether the ward is active"), baseVersion }).strict(),
    z.object({ op: z.literal("BEDS_ADD"), unitId: uuid("Choose the ward"), bedClass, codes: bedCodes }).strict(),
    z.object({ op: z.literal("BED_CLASS_CHANGE"), bedId: uuid("Choose the bed"), bedClass, baseVersion }).strict(),
    z.object({ op: z.literal("BED_SET_ACTIVE"), bedId: uuid("Choose the bed"), active: bool("Say whether the bed is active"), baseVersion }).strict(),
  ],
  { error: "Choose what this change does" },
);
/** POST /inpatient/setup/bed-proposals. One change per request. */
export const bedSetupRequest = z.object({ note, change: bedSetupChange }).strict();

// ---- inpatient.money_setup
const paise = (message) => z.int({ error: message }).min(0, message).max(MAX_CASH_PAISE, "Enter a smaller amount");
export const moneySetupChange = z.discriminatedUnion(
  "op",
  [
    z.object({ op: z.literal("CLASS_UPDATE"), bedClass, name: setupName(BED_CLASS_NAME_MAX, "Enter the class name"), serviceId: uuid("Choose the room service"), baseVersion }).strict(),
    z
      .object({ op: z.literal("DEPOSIT_RULE"), bedClass, minimumPaise: paise("Enter the minimum deposit in paise"), lowBalancePaise: paise("Enter the low-balance line in paise"), baseVersion })
      .strict()
      .refine((c) => depositRuleProblem(c) !== "LOW_NOT_BELOW_MINIMUM", { error: DEPOSIT_RULE_PROBLEM_TEXT.LOW_NOT_BELOW_MINIMUM, path: ["lowBalancePaise"] }),
  ],
  { error: "Choose what this change does" },
);
/** POST /inpatient/setup/money-proposals. One change per request. */
export const moneySetupRequest = z.object({ note, change: moneySetupChange }).strict();

// ---- Query and params (no body fields; the lists are filtered by the caller's permissions on the server)
export const setupWardsQuery = z.object({}).strict();
export const setupMoneyQuery = z.object({}).strict();

// ---- The approval payloads as the Review screens read them (the stored payload of a request, and what the approver signs the hash of)
export const bedSetupPayload = bedSetupRequest;
export const moneySetupPayload = moneySetupRequest;
