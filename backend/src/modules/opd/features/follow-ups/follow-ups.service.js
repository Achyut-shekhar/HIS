// Follow-ups (spec slice 7): who is expected back on a date, from the outcomes
// of finished visits. Front office reads it: the date, the department and the
// doctor, never the note. No access row: it is a work list, as the queues are.
import { liveAppointmentsFor } from "../appointments/appointments.service.js";
import { listFollowUps } from "./follow-ups.repo.js";

/** The most follow-ups one date lists. */
export const MAX_FOLLOW_UPS = 500;

/** GET /opd/follow-ups?date=: { date, followUps }. */
export async function followUps(prisma, date) {
  const rows = await listFollowUps(prisma, date, MAX_FOLLOW_UPS);
  // Slice 18: a live appointment with the same doctor on or after the follow-up date (the patient's family), so the front office sees who is booked.
  const appointments = await liveAppointmentsFor(prisma, { wanted: rows.map((r) => ({ patientId: r.patientId, doctorStaffId: r.doctorStaffId })), from: date });
  return {
    date,
    followUps: rows.map((r, i) => ({
      visitId: r.visitId,
      patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
      department: { id: r.departmentId, name: r.departmentName },
      doctor: { staffId: r.doctorStaffId, fullName: r.doctorName },
      hasVisitOnDate: r.hasVisitOnDate === true,
      appointment: appointments[i],
    })),
  };
}

