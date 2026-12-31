// The OPD feature: new visits, a visit's page (token, fee, cancel), the
// doctor's queue and every doctor's queue. Other features and the app reach
// it only through this file. It imports patients (the banner) and never
// billing: billing's cashier screens use it (the token slip, the visit's keys).
export { OPD_PERMISSIONS, opdRoutes } from "./routes.jsx";
export { opdKeys } from "./opd.keys.js";
export { useVisit } from "./opd.queries.js";
export { TokenSlip } from "./print/TokenSlip.jsx";
export { VisitPatientLine } from "./visits/parts.jsx";
export { payerWords, visitTypeWords } from "./words.js";
export { drugTitle, lineSentence } from "./prescriptions/prescription-form.js";
// The patient page's OPD section (app/patient-sections.js loads it lazily):
// ./visits/PatientVisitsCard.jsx (NewVisitAction, PatientVisitsCard).
// The emergency case page (slice 14) builds on the consultation (note, allergies, orders, prescription, lab and
// imaging cards) and the vitals form, handing them the case as a visit-shaped object.
export { ConsultationScreen } from "./consultation/ConsultationPage.jsx";
export { VitalsFields } from "./vitals/VitalsFields.jsx";
export { ProvisionalBadge, VitalsSetView } from "./vitals/parts.jsx";
export { checkVitals, EMPTY_VITALS } from "./vitals/vitals-form.js";
export { useVisitVitals } from "./vitals/vitals.queries.js";
// What the emergency disposition shares with the OPD outcome: the departments, the doctors of a department, the
// provisional-diagnosis picker and the ward and urgency words.
export { useDepartmentOptions, useOpdDepartments } from "./opd.queries.js";
export { DiagnosisField } from "./outcome/OutcomePanel.jsx";
export { DIAGNOSIS_TEXT_MAX, URGENCY_WORDS, WARD_TYPE_WORDS } from "./outcome/outcome-words.js";
// Ordering and the allergy review on another encounter (the inpatient chart, slice 19): the order picker with its
// selection and Place orders, the allergy "Mark reviewed" row and its words, and the hooks the chart needs.
export { OrderComposer } from "./orders/OrderComposer.jsx";
export { AllergyReviewRow, allergyReviewState } from "./consultation/AllergyReviewRow.jsx";
export { useAllergyReview } from "./consultation/consultation.queries.js";
export { ALLERGY_FIRST_WORDS, clinicalRefusalText, orderPriorityWords, orderRefusalText } from "./words.js";
