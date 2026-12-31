// The emergency permissions the screens check (the server checks the same on every request). They are checked as
// grants for any unit (the emergency department is one unit, ED) except where a screen says hospital-wide; the
// server scopes what each user sees (a head of department reads only their unit's medico-legal records).
//
// - caseRegister: New arrival (emergency desk).
// - caseRead: the Emergency board and a case (without its medico-legal details): desk, nurses, doctors, head of
//   department, quality team, medical superintendent.
// - patientIdentify: Identify patient, on an unknown patient's page or case (emergency desk, front office).
// - triageRecord: Triage and Re-triage, with vitals (emergency nurse).
// - treatmentTake: Take this case, Take over (emergency doctor).
// - medicationRecord: Given and Not given on the medicines chart (emergency nurse).
// - dispositionRecord: the disposition (emergency doctor).
// - handoverRecord: Hand-over (emergency nurse).
// - mlcWrite: Mark as MLC and Update MLC details, as the case's current doctor while the case is open.
// - mlcRead: the MLC register and a medico-legal record (every open is logged).
export const ED_PERMISSIONS = Object.freeze({
  caseRegister: "ed.case.register",
  caseRead: "ed.case.read",
  patientIdentify: "ed.patient.identify",
  triageRecord: "ed.triage.record",
  treatmentTake: "ed.treatment.take",
  medicationRecord: "ed.medication.record",
  dispositionRecord: "ed.disposition.record",
  handoverRecord: "ed.handover.record",
  mlcWrite: "ed.mlc.write",
  mlcRead: "ed.mlc.read",
});
