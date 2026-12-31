// Breadcrumbs the OPD screens share (PageHeader parents). Links carry only
// fixed path words and ids.
export const FIND_A_PATIENT = Object.freeze({ label: "Find a patient", to: "/patients" });
export const patientRecordCrumb = (patientId) => Object.freeze({ label: "Patient record", to: `/patients/${patientId}` });
