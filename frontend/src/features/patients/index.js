// The patients feature: find, register, open and correct patients. Other
// features reach it only through this file.
export { PatientBanner } from "./banner/PatientBanner.jsx";
export { PatientQuickSearch } from "./search/PatientQuickSearch.jsx";
// A search box that only chooses a patient, for other modules' screens (the emergency arrival and identify).
export { PatientPicker } from "./search/PatientPicker.jsx";
export { PATIENT_PERMISSIONS, patientRoutes } from "./routes.jsx";
export { formatAge, formatAgeSex, maskMobile, relationLabel, relationLine } from "./format.js";
// For screens about one patient in other modules (OPD's new visit): the record, and its loading and not-found states.
export { useLookupPatients, usePatient } from "./patients.queries.js";
export { PatientLoadState } from "./patient/PatientLoadState.jsx";
export { FIND_A_PATIENT } from "./crumbs.js";
// A patient's allergies, for the consultation (OPD): the panel, and the read
// it shares with the banner (its listDigest and the visit's review are what
// OPD's Mark reviewed sends and shows).
export { AllergiesPanel } from "./allergies/AllergiesPanel.jsx";
export { usePatientAllergies, useReadAllergiesAgain } from "./allergies/allergies.queries.js";
// The patient form, for screens that fill in a patient's details elsewhere (the emergency desk identifies an unknown patient).
export { PatientForm } from "./registration/PatientForm.jsx";
export { AgeOrDobInput } from "./registration/AgeOrDobInput.jsx";
export { parseAgeOrDob } from "./registration/age-or-dob.js";
export { EMPTY_FORM as EMPTY_PATIENT_FORM, mapErrors as mapPatientFormErrors, readPatientForm } from "./patient-form.js";
export { patientKeys } from "./patients.keys.js";
// Patient merge (slice 15): the steps of proposing a merge (the emergency case page opens them prefilled), the words for
// a refused decision, and the small tag "from UHID X" that history rows from a merged record carry.
export { ProposeMergeFlow, WAITING_NOTICE } from "./merge/ProposeMergeFlow.jsx";
export { MERGE_OUTCOME_WORDS } from "./merge/merge-words.js";
export { fromUhidText } from "./merge/from-uhid.js";
