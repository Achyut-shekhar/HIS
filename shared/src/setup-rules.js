// Bed setup and room-class rules both sides need (Phase 2 slice 17, spec W12). Pure.
// Two approval kinds: inpatient.bed_setup (admission desk proposes, medical superintendent approves) and
// inpatient.money_setup (billing executive proposes, billing head approves).
import { MAX_CASH_PAISE } from "./billing-limits.js";
import { isPaise } from "./money.js";

// ---- Wards and beds (inpatient.bed_setup)
export const BED_SETUP_OPS = Object.freeze(["WARD_CREATE", "WARD_RENAME", "WARD_SET_ACTIVE", "BEDS_ADD", "BED_CLASS_CHANGE", "BED_SET_ACTIVE"]);
export const BED_SETUP_OP_LABELS = Object.freeze({
  WARD_CREATE: "Add a ward",
  WARD_RENAME: "Rename a ward",
  WARD_SET_ACTIVE: "Deactivate or reactivate a ward",
  BEDS_ADD: "Add beds",
  BED_CLASS_CHANGE: "Change a bed's class",
  BED_SET_ACTIVE: "Deactivate or reactivate a bed",
});
/**
 * Unit kinds a ward proposal may create. The spec says WARD, ICU or HDU, but the database's unit kind has no HDU
 * (PlatformUnitKind: WARD, ICU, ...): an HDU ward is a WARD with HDU-class beds. Add "HDU" here only with a migration.
 */
export const SETUP_UNIT_KINDS = Object.freeze(["WARD", "ICU"]);
export const SETUP_UNIT_KIND_LABELS = Object.freeze({ WARD: "Ward", ICU: "ICU" });
/** Beds in one proposal. */
export const MAX_BEDS_PER_PROPOSAL = 50;
/** Column widths: unit.code varchar(32), unit.name varchar(200), bed.code varchar(20), bed_class.name varchar(60). */
export const UNIT_CODE_MAX = 32;
export const UNIT_NAME_MAX = 200;
export const BED_CODE_MAX = 20;
export const BED_CLASS_NAME_MAX = 60;
/** Codes are upper-case letters, digits and hyphens, starting with a letter or digit (the API upper-cases what it is given). */
export const UNIT_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{1,31}$/;
export const BED_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,19}$/;
/** Bed states in which a class change, a deactivation or a reactivation is allowed (never occupied, reserved or in cleaning). */
export const BED_SETUP_STATES = Object.freeze(["VACANT_CLEAN", "BLOCKED"]);
export const canChangeBedClass = (state) => BED_SETUP_STATES.includes(state);
export const canDeactivateBed = (state) => BED_SETUP_STATES.includes(state);
/** Reactivating needs the bed to be inactive and in a setup state (an inactive bed is expected to be VACANT_CLEAN or BLOCKED). */
export const canReactivateBed = (bed) => bed.active === false && BED_SETUP_STATES.includes(bed.state);
/** A ward can be deactivated only when every bed in it is inactive (a ward with no beds may be deactivated). */
export const canDeactivateWard = (beds) => beds.every((b) => b.active === false);

/** Why a bed-setup operation is refused for a bed now, or null. bed = { state, active }; op is "BED_CLASS_CHANGE", "BED_DEACTIVATE" or "BED_REACTIVATE" (a BED_SET_ACTIVE change with active false/true). */
export function bedSetupRefusal(op, bed) {
  if (op === "BED_CLASS_CHANGE") return bed.active && canChangeBedClass(bed.state) ? null : "BED_NOT_VACANT_FOR_SETUP";
  if (op === "BED_DEACTIVATE") return bed.active && canDeactivateBed(bed.state) ? null : "BED_NOT_VACANT_FOR_SETUP";
  if (op === "BED_REACTIVATE") return canReactivateBed(bed) ? null : "BED_NOT_VACANT_FOR_SETUP";
  throw new TypeError("unknown bed setup operation");
}
/** The words for a refusal code of this file. */
export const SETUP_REFUSAL_TEXT = Object.freeze({
  BED_NOT_VACANT_FOR_SETUP: "Only a vacant or blocked bed can be changed. Wait until it is free.",
  WARD_HAS_ACTIVE_BEDS: "Deactivate every bed of the ward first",
  WARD_NOT_ACTIVE: "The ward is not active. Reactivate the ward first",
});

// ---- Room classes and deposit rules (inpatient.money_setup)
export const MONEY_SETUP_OPS = Object.freeze(["CLASS_UPDATE", "DEPOSIT_RULE"]);
export const MONEY_SETUP_OP_LABELS = Object.freeze({ CLASS_UPDATE: "Change a class's name and room service", DEPOSIT_RULE: "Change a class's deposit rule" });
/** A deposit rule is at most the largest cash amount a receipt may carry. */
export const DEPOSIT_RULE_MAX_PAISE = MAX_CASH_PAISE;
export const DEPOSIT_RULE_STATUSES = Object.freeze(["PROVISIONAL", "APPROVED"]);
/**
 * The deposit-rule bounds: both whole paise from 0, at most DEPOSIT_RULE_MAX_PAISE, and the low-balance line strictly below the
 * minimum (so a minimum of 0 cannot be set: there is nothing below it; a class that takes no deposit is a later decision).
 * Returns null when fine, else "NOT_PAISE" | "LOW_NOT_BELOW_MINIMUM".
 */
export function depositRuleProblem({ minimumPaise, lowBalancePaise }) {
  if (!isPaise(minimumPaise, DEPOSIT_RULE_MAX_PAISE) || !isPaise(lowBalancePaise, DEPOSIT_RULE_MAX_PAISE)) return "NOT_PAISE";
  return lowBalancePaise < minimumPaise ? null : "LOW_NOT_BELOW_MINIMUM";
}
export const DEPOSIT_RULE_PROBLEM_TEXT = Object.freeze({
  NOT_PAISE: "Enter whole paise from 0",
  LOW_NOT_BELOW_MINIMUM: "The low-balance line must be below the minimum deposit",
});
/** The note the Review screen shows (W12): live admissions follow the new rule from approval; earlier waivers are untouched. */
export const MONEY_SETUP_REVIEW_NOTE =
  "From approval, the deposit status of admissions still in hospital follows the new rule. Waivers already approved are not changed.";
