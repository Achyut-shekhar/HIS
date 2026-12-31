// The OPD permissions the screens check (the server checks the same on every
// request). Each is checked as a hospital-wide grant (no OPD units exist yet),
// except opd.consult.queue: a doctor's grant for a unit is enough, as the
// server lists only the doctor's own patients and lets only them be called in
// or finished.
//
// Slice 4 (vitals and the consultation), all hospital-wide:
// - vitalsRecord: the Vitals worklist and Record vitals (OPD nurses, doctors).
// - vitalsRead: a visit's vitals (OPD nurses, doctors).
// - noteRead: a visit's signed consultation note (doctors, OPD nurses).
// - consultNote: write the consultation (the visit's own doctor only: the
//   server answers "not found" to anyone else).
//
// Slice 5 (orders): orderPlace (the visit's own doctor, during the
// consultation) and orderRead (doctors, OPD nurses: items without prices).
//
// Slice 6 (e-prescription): prescriptionWrite (the visit's own doctor),
// prescriptionRead (doctors, OPD nurses, pharmacists) and formularyRead
// (doctors, pharmacists: the drug search, a pharmacy permission).
//
// Slice 7 (visit outcome): outcomeWrite (the visit's own doctor), outcomeRead
// (doctors, OPD nurses, front office: front office sees less), followUpRead
// and referralRead (front office).
export const OPD_PERMISSIONS = Object.freeze({
  visitRead: "opd.visit.read",
  visitCreate: "opd.visit.create",
  visitCancel: "opd.visit.cancel",
  // Slice 9: Close as not seen (front office), on an earlier day's unseen visit.
  visitClose: "opd.visit.close",
  queueRead: "opd.queue.read",
  consultQueue: "opd.consult.queue",
  vitalsRecord: "opd.vitals.record",
  vitalsRead: "opd.vitals.read",
  noteRead: "opd.note.read",
  consultNote: "opd.consult.note",
  orderPlace: "opd.order.place",
  orderRead: "opd.order.read",
  prescriptionWrite: "opd.prescription.write",
  prescriptionRead: "opd.prescription.read",
  formularyRead: "pharmacy.formulary.read",
  // Slice 8: the Dispense button on a prescription (the pharmacy feature owns the form).
  dispense: "pharmacy.dispense",
  outcomeWrite: "opd.outcome.write",
  outcomeRead: "opd.outcome.read",
  followUpRead: "opd.followup.read",
  referralRead: "opd.referral.read",
  // Slice 18 (appointments): schedules and appointments.
  scheduleRead: "opd.schedule.read",
  scheduleManage: "opd.schedule.manage",
  appointmentRead: "opd.appointment.read",
  appointmentBook: "opd.appointment.book",
  appointmentCancel: "opd.appointment.cancel",
  appointmentCheckin: "opd.appointment.checkin",
  appointmentMine: "opd.appointment.mine",
});
