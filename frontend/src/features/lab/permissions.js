// The laboratory permissions the screens check (the server checks the same on
// every request), all as hospital-wide grants (one hospital laboratory).
//
// - sampleCollect: Sample collection, labels (phlebotomist, lab technician).
// - sampleReceive: Receive samples, Reject (lab technician).
// - worklistRead: the Lab worklist and a test's page.
// - resultEnter, resultVerify: enter and save values; Verify.
// - reportRelease, reportAmend: the pathologist's Release and Amend.
// - reportRead: released reports (doctor, lab roles, medical superintendent).
// - statusRead: the status words of a visit's lab tests, never a value (OPD nurse).
// - criticalRecord: record who was told a critical value.
// - criticalOversee: see every open and overdue critical value.
export const LAB_PERMISSIONS = Object.freeze({
  sampleCollect: "lab.sample.collect",
  sampleReceive: "lab.sample.receive",
  worklistRead: "lab.worklist.read",
  resultEnter: "lab.result.enter",
  resultVerify: "lab.result.verify",
  reportRelease: "lab.report.release",
  reportAmend: "lab.report.amend",
  reportRead: "lab.report.read",
  statusRead: "lab.status.read",
  criticalRecord: "lab.critical.record",
  criticalOversee: "lab.critical.oversee",
  masterRead: "lab.master.read",
  masterPropose: "lab.master.propose",
  masterApprove: "lab.master.approve",
});
