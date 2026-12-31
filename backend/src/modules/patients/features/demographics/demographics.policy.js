// What a demographic edit may change and what it did change (§5.4). Pure:
// "today" is passed in as the hospital date.
//
// A patient for editing is a flat object of the editable columns, as stored:
//   { fullName, sex, birthDate (YYYY-MM-DD), birthDateEstimated, mobile,
//     relativeRelation, relativeName, relativePhone, email, addressLine,
//     cityOrVillage, pinCode }
// The revision row names changes by column (snake_case), and keeps the old
// values of the changed columns only.
import { resolveBirth } from "@his/shared/patient-rules";

/**
 * The columns an edit can change, in order: { key (as in code), column (as in
 * the database) }. The same list as his_app's column-level UPDATE grant on
 * patient, less `version`: uhid, status, merged_into_id and name_key are not
 * editable, and the database refuses them too.
 */
export const EDITABLE_COLUMNS = Object.freeze(
  [
    ["fullName", "full_name"],
    ["sex", "sex"],
    ["birthDate", "birth_date"],
    ["birthDateEstimated", "birth_date_estimated"],
    ["mobile", "mobile"],
    ["relativeRelation", "relative_relation"],
    ["relativeName", "relative_name"],
    ["relativePhone", "relative_phone"],
    ["email", "email"],
    ["addressLine", "address_line"],
    ["cityOrVillage", "city_or_village"],
    ["pinCode", "pin_code"],
  ].map(([key, column]) => Object.freeze({ key, column })),
);

/** Whether a stored patient can be edited: only ACTIVE ones (a MERGED record is frozen; edit the survivor). */
export function editable(patient) {
  return patient?.status === "ACTIVE";
}

/**
 * The patient with `changes` (a parsed updatePatientRequest.changes) applied.
 * An absent key leaves the column as it is; null clears it. A birth given as
 * an age becomes an estimated date counted back from `today`.
 */
export function applyChanges(current, changes, today) {
  const next = {};
  for (const { key } of EDITABLE_COLUMNS) next[key] = current[key];
  for (const key of ["fullName", "sex", "mobile", "relativePhone", "email", "addressLine", "cityOrVillage", "pinCode"]) {
    if (changes[key] !== undefined) next[key] = changes[key];
  }
  if (changes.birth !== undefined) {
    const { birthDate, estimated } = resolveBirth(changes.birth, today);
    next.birthDate = birthDate;
    next.birthDateEstimated = estimated;
  }
  if (changes.relative !== undefined) {
    next.relativeRelation = changes.relative?.relation ?? null;
    next.relativeName = changes.relative?.name ?? null;
  }
  return Object.freeze(next);
}

/**
 * The patient as registrationRuleErrors reads it: the birth as it was sent
 * (so a rule error names the field the user typed in), or the stored date
 * when it was not changed; the relative as it will be.
 */
export function ruleSubject(next, changes) {
  return {
    birth: changes.birth ?? { kind: "DATE", date: next.birthDate },
    relative: next.relativeRelation ? { relation: next.relativeRelation, name: next.relativeName } : null,
  };
}

/**
 * The columns whose value actually changes: { changedFields: [column, ...],
 * previous: { column: old value }, data: { key: new value } }. Empty lists
 * when nothing changes (an edit that only repeats what is stored).
 */
export function changedFields(current, next) {
  const changed = EDITABLE_COLUMNS.filter(({ key }) => current[key] !== next[key]);
  return {
    changedFields: changed.map((c) => c.column),
    previous: Object.fromEntries(changed.map((c) => [c.column, current[c.key]])),
    data: Object.fromEntries(changed.map((c) => [c.key, next[c.key]])),
  };
}
