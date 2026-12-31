// The patients permissions the screens check (the server checks the same on
// every request), each as a hospital-wide grant.
export const PATIENT_PERMISSIONS = Object.freeze({
  read: "patients.patient.read",
  register: "patients.patient.register",
  update: "patients.patient.update",
  // A patient's allergies (doctors and OPD nurses): read on the banner and the
  // consultation, recorded on the consultation.
  allergyRead: "patients.allergy.read",
  allergyRecord: "patients.allergy.record",
  // Patient merge (slice 15): propose a merge or a reversal; read the merge history. Approving is the approvals inbox's.
  mergePropose: "patients.merge.propose",
  mergeApprove: "patients.merge.approve",
  mergeRead: "patients.merge.read",
});
