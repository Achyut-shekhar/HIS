// Patient merge rules both sides need (Phase 2 slice 15, spec PM3, PM4, PM8). Pure: no clock, no database.
// A merge moves the MERGED record's editable rows into the SURVIVOR and keeps the old record as MERGED.
import { addYears, isDateOnly } from "./dates.js";

export const MERGE_STATUSES = Object.freeze(["MERGED", "REVERSED"]);
/** The status a patient row shows (patient.status): ACTIVE until it is merged into another record. */
export const PATIENT_RECORD_STATUSES = Object.freeze(["ACTIVE", "MERGED"]);
export const MERGE_STATUS_LABELS = Object.freeze({ MERGED: "Merged", REVERSED: "Reversed" });

/**
 * One code per clash of spec PM4, in its order. Blocking ones refuse the proposal and the approval; warnings need
 * the proposer to tick that they were checked (the ticked codes go in `acknowledgedWarnings`).
 */
export const CLASH_CODES = Object.freeze({
  // Blocking (PM4 items 1 to 5; item 1 is four codes)
  EITHER_MERGED: "EITHER_MERGED", // either record is already MERGED
  SAME_RECORD: "SAME_RECORD", // the two ids are the same record
  SURVIVOR_UNKNOWN: "SURVIVOR_UNKNOWN", // the survivor is an unknown emergency record (is_unknown)
  MERGE_PENDING: "MERGE_PENDING", // a merge or reversal involving either record already waits for approval
  BOTH_OPEN_ED_CASE: "BOTH_OPEN_ED_CASE", // both have an emergency case not yet handed over
  SAME_DOCTOR_SAME_DAY_VISIT: "SAME_DOCTOR_SAME_DAY_VISIT", // both have an uncancelled OPD visit, same doctor, same service date
  SAME_DOCTOR_SAME_DAY_APPOINTMENT: "SAME_DOCTOR_SAME_DAY_APPOINTMENT", // both have a live appointment, same doctor, same date (slice 18)
  BOTH_ADMISSION_REQUESTED: "BOTH_ADMISSION_REQUESTED", // both have an admission request still REQUESTED
  BOTH_LIVE_ADMISSION: "BOTH_LIVE_ADMISSION", // both have a live portal admission (slice 16: STARTED, ALLOTTED or IN_WARD)
  IDENTIFIER_CONFLICT: "IDENTIFIER_CONFLICT", // an active identifier of the same kind with different values
  ALLERGIES_CHANGED_SINCE_MERGE: "ALLERGIES_CHANGED_SINCE_MERGE", // reversal only: the survivor's allergies or allergy state changed after the merge
  // Warnings (PM4 items 6 to 9)
  SEX_DIFFERS: "SEX_DIFFERS", // recorded sex differs (UNKNOWN does not count)
  BIRTH_DATES_FAR_APART: "BIRTH_DATES_FAR_APART", // more than MERGE_BIRTH_GAP_YEARS apart
  NOT_SAME_PERSON_DECIDED: "NOT_SAME_PERSON_DECIDED", // a front-office "not the same person" decision exists
  RECENT_VISIT_ON_KNOWN_RECORD: "RECENT_VISIT_ON_KNOWN_RECORD", // the merged record is not unknown and had a visit in the last 24 hours
});
export const CLASH_CODE_LIST = Object.freeze(Object.values(CLASH_CODES));
export const BLOCKING_CLASH_CODES = Object.freeze([
  "EITHER_MERGED",
  "SAME_RECORD",
  "SURVIVOR_UNKNOWN",
  "MERGE_PENDING",
  "BOTH_OPEN_ED_CASE",
  "SAME_DOCTOR_SAME_DAY_VISIT",
  "SAME_DOCTOR_SAME_DAY_APPOINTMENT",
  "BOTH_ADMISSION_REQUESTED",
  "BOTH_LIVE_ADMISSION",
  "IDENTIFIER_CONFLICT",
  "ALLERGIES_CHANGED_SINCE_MERGE",
]);
export const WARNING_CLASH_CODES = Object.freeze(["SEX_DIFFERS", "BIRTH_DATES_FAR_APART", "NOT_SAME_PERSON_DECIDED", "RECENT_VISIT_ON_KNOWN_RECORD"]);

/** True for a code whose clash refuses the merge (never a warning). */
export const isBlockingClash = (code) => BLOCKING_CLASH_CODES.includes(code);

/** Plain words for each clash: what it means and what to do. The detail carries ids and counts only. */
export const CLASH_TEXT = Object.freeze({
  EITHER_MERGED: "One of these records was already merged into another. Open the record it was merged into instead.",
  SAME_RECORD: "These are the same record. Choose a different record to merge.",
  SURVIVOR_UNKNOWN: "The record that stays cannot be an unknown patient. Choose the known record to stay.",
  MERGE_PENDING: "A merge or reversal involving one of these records is already waiting for approval. Wait for it to be decided.",
  BOTH_OPEN_ED_CASE: "Both records have an emergency case that is not yet handed over. Finish one of them first.",
  SAME_DOCTOR_SAME_DAY_VISIT: "Both records have a visit with the same doctor on the same day. Cancel one of the visits first.",
  SAME_DOCTOR_SAME_DAY_APPOINTMENT: "Both records have an appointment with the same doctor on the same day. Cancel one of the appointments first.",
  BOTH_ADMISSION_REQUESTED: "Both records have an admission request still waiting. Cancel or complete one of them first.",
  BOTH_LIVE_ADMISSION: "Both records have an admission in progress. Cancel or complete one of them first.",
  IDENTIFIER_CONFLICT: "Both records have an identifier of the same kind with different numbers. Correct the wrong one first.",
  ALLERGIES_CHANGED_SINCE_MERGE: "Allergies were added, or the allergy status was changed, on the surviving record after the merge. Review them (mark any wrongly entered one as entered in error) and ask again.",
  SEX_DIFFERS: "The two records show a different sex.",
  BIRTH_DATES_FAR_APART: "The birth dates are more than 5 years apart.",
  NOT_SAME_PERSON_DECIDED: "The front office decided earlier that these two are not the same person.",
  RECENT_VISIT_ON_KNOWN_RECORD: "The record to be merged is a known patient and had a visit in the last 24 hours. Be sure these are the same person.",
});

/** Birth dates further apart than this many whole years raise BIRTH_DATES_FAR_APART (exactly this many does not). */
export const MERGE_BIRTH_GAP_YEARS = 5;
/** A visit within this many hours counts as recent for RECENT_VISIT_ON_KNOWN_RECORD. */
export const MERGE_RECENT_VISIT_HOURS = 24;
export const MERGE_REASON_MAX = 500;

/**
 * The default record to keep: a known record beats an unknown one; if both are alike, the older registration wins
 * (UHIDs are random, so age is the registration instant, `registeredAt`: an ISO instant or Date); a last tie goes to
 * the smaller id so the answer never depends on the order the two are given. Each argument is
 * { id, isUnknown, registeredAt }. Returns "A" or "B" (the argument to keep). The proposer may still choose the other.
 */
export function defaultSurvivor(a, b) {
  if (a.isUnknown !== b.isUnknown) return a.isUnknown ? "B" : "A";
  const ta = new Date(a.registeredAt).getTime();
  const tb = new Date(b.registeredAt).getTime();
  if (ta !== tb) return ta < tb ? "A" : "B";
  return a.id <= b.id ? "A" : "B";
}

/** True when both sexes are real (not UNKNOWN) and differ. */
export function sexDiffers(sexA, sexB) {
  return sexA !== "UNKNOWN" && sexB !== "UNKNOWN" && sexA !== sexB;
}

/** True when two YYYY-MM-DD birth dates are more than MERGE_BIRTH_GAP_YEARS whole years apart (estimated dates included). A missing date never warns. */
export function birthDatesFarApart(birthA, birthB) {
  if (!isDateOnly(birthA) || !isDateOnly(birthB)) return false;
  const [early, late] = birthA <= birthB ? [birthA, birthB] : [birthB, birthA];
  return addYears(early, MERGE_BIRTH_GAP_YEARS) < late;
}

/**
 * The survivor's allergy state after a merge (spec PM3). `activeAllergyCount` is the survivor's ACTIVE allergies
 * after the merged record's allergies moved. HAS_ALLERGIES when any exists; otherwise the survivor's own state
 * (UNKNOWN stays UNKNOWN). The merged record's state never counts: a temporary record's "No known allergies" was
 * said for an unconscious stranger, so an UNKNOWN state never becomes NONE_KNOWN through a merge.
 * `mergedState` is accepted to make that explicit and is deliberately never read.
 */
export function mergedAllergyState({ survivorState, mergedState: _mergedState, activeAllergyCount }) {
  return activeAllergyCount > 0 ? "HAS_ALLERGIES" : survivorState;
}

/** The warning codes in `acknowledged` that are not among `shown`, and the shown warnings not acknowledged. */
export function unacknowledgedWarnings(shownCodes, acknowledged) {
  const ack = new Set(acknowledged);
  return shownCodes.filter((c) => WARNING_CLASH_CODES.includes(c) && !ack.has(c));
}
