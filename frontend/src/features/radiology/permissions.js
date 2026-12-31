// The radiology permissions the screens check (the server checks the same on
// every request), all as hospital-wide grants (one hospital radiology department).
//
// - bookingManage: To book, book, reschedule, cancel, Did not come, Print slip (radiology desk).
// - calendarRead: the machine calendar (desk, radiographer, radiologist).
// - machineManage: Machines and their downtime (desk).
// - studyPerform: Today's studies: check in, consent, start, finish (radiographer).
// - reportWrite: Reporting, the report editor, Verify and release, Amend (radiologist).
// - reportRead: released reports (doctor, radiology roles, medical superintendent).
// - statusRead: the status words of a visit's imaging orders, never a report (OPD nurse).
// - criticalRecord: record who was told of a critical finding (radiologist).
// The medical superintendent oversees radiology critical findings with the lab's
// lab.critical.oversee: one Critical values page lists both.
export const RADIOLOGY_PERMISSIONS = Object.freeze({
  bookingManage: "radiology.booking.manage",
  calendarRead: "radiology.calendar.read",
  machineManage: "radiology.machine.manage",
  studyPerform: "radiology.study.perform",
  reportWrite: "radiology.report.write",
  reportRead: "radiology.report.read",
  statusRead: "radiology.status.read",
  criticalRecord: "radiology.critical.record",
  masterRead: "radiology.master.read",
  masterPropose: "radiology.master.propose",
  masterApprove: "radiology.master.approve",
});
