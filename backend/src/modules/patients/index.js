// The patients module: register, find, open and correct patients. Other code
// reaches it only through this file.
import { assertLookupLimits, LOOKUP_LIMITS } from "./patients.limits.js";
import { mergeKind, unmergeKind, useMergeHooks } from "./features/merge/merge.kinds.js";
import { patientsRouter } from "./patients.router.js";
import { registrationsMeasure } from "./features/registration/registration.measures.js";

/**
 * The module as createApp mounts it. `limits` replaces the lookup limits
 * (tests lower them); it is checked here, when the app is built.
 * `approvals` is the app's approvals engine: the module registers patients.merge and patients.unmerge on it (slice 15) and mounts the merge
 * routes; without it (a test of the other features) there is no merge.
 * `noteExistingRecord(tx, { patientId, uhid })` is the emergency module's hook for "has a record already" when an unknown patient is
 * identified (composed in modules/index.js, so this module never imports emergency); without it that path answers 409.
 */
export function createPatientsModule({ limits = LOOKUP_LIMITS, noteExistingRecord = null, approvals = null, opd = null } = {}) {
  if (opd) useMergeHooks({ cancelFutureAppointmentsOf: opd.cancelFutureAppointmentsOf });
  assertLookupLimits(limits);
  if (approvals) {
    approvals.registerKind(mergeKind);
    approvals.registerKind(unmergeKind);
  }
  return { path: "/patients", router: (deps) => patientsRouter({ ...deps, limits, noteExistingRecord, approvals }), measures: [registrationsMeasure()] }; // slice 36: a daily number
}

export { LOOKUP_LIMITS } from "./patients.limits.js";
// The per-user lookup limit, for another module's search that reveals patients (slice 18: the appointment search). The counters are
// the same ones (same names, same pool), so a lookup there and a patient search draw on one budget per user.
export { createLookupLimit as createPatientLookupLimit } from "./internal/lookup-limit.js";
export { createEmergencyPatient, toDraft as toPatientDraft } from "./features/registration/registration.service.js";
export { identifyPatient } from "./features/identify/identify.service.js";
export { PATIENT_MERGE_RULES } from "./merge-rules.js";
// The deceased mark (slice 25, E10): set and cleared inside the death's own transaction, and the refusal every creator of something new answers.
export { assertNotDeceased, clearPatientDeceased, deceasedMarkOf, deceasedOf, deceasedProblem, markPatientDeceased } from "./internal/deceased.js";
// The family of a record (slice 15): the survivor and every record merged into it, and the refusal for a MERGED record.
export { familyIds as patientFamilyIds, rootOf as patientRootOf } from "./internal/family.js";
export { mergedProblem as mergedPatientProblem } from "./internal/merged.js";
// The surviving record of a UHID typed where the answer must not say whether it exists (the incident form, slice 34): the id only, never a name.
export { patientIdByUhid } from "./internal/by-uhid.js";
export { patientActiveAllergies, patientAllergySnapshot, addAllergy, recordNoneKnown } from "./features/allergies/allergies.service.js";
// For scripts/seed-demo.js only (his_dev, behind assertDemoDatabase).
export { seedDemoPatients } from "./seed/demo-patients.js";
// For the demo seed only: the merge proposals and the two kinds, so a private approvals engine can decide them as a second person.
export { proposeMerge, proposeReversal, MERGE_SCOPE, UNMERGE_SCOPE } from "./features/merge/merge.service.js";
export { mergeKind, unmergeKind } from "./features/merge/merge.kinds.js";
export { seedDemoMerges } from "./seed/demo-merges.js";
