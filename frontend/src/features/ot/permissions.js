// The OT permissions the screens check (the server checks the same on every request and narrows what each user sees).
// - scheduleRead: the OT schedule and a booking's page (doctor: own department's bookings; head of department: own department;
//   anaesthetist, OT nurse, medical superintendent: hospital-wide or the unit's).
// - bookingWrite: Book OT, Reschedule, Cancel and Record consent (doctors, for the admission's department).
// - pacRecord: Pre-anaesthetic checks and the anaesthesia record (anaesthetists, hospital-wide).
// - caseRun: check in, times, checklist, items used, close (OT nurses, per OT unit).
// - operationNoteWrite: the operation note (doctors, for the admission's department).
export const OT_PERMISSIONS = Object.freeze({
  scheduleRead: "ot.schedule.read",
  bookingWrite: "ot.booking.write",
  pacRecord: "ot.pac.record",
  caseRun: "ot.case.run",
  operationNoteWrite: "ot.operation_note.write",
});
