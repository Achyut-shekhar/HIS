// The appointment slip, as printed and as previewed on screen: hospital name,
// the appointment number, the patient's (or caller's) name, UHID when there is
// one, doctor, department, date and time, and what to bring. No price and no
// phone. Plain HTML and CSS (shared/slip.css), from an appointment the screen
// already read; null for none.
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatDay } from "../../../shared/when.js";

export function AppointmentSlip({ appointment }) {
  if (!appointment) return null;
  const { patient, caller } = appointment;
  return (
    <article className="his-slip" aria-label="Appointment slip">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">OPD appointment</h2>
      <p className="his-slip-token" aria-label="Appointment number">
        {appointment.appointmentNo}
      </p>
      <dl className="his-slip-rows">
        <dt>Name</dt>
        <dd>{patient?.fullName ?? caller?.name}</dd>
        {patient && (
          <>
            <dt>UHID</dt>
            <dd className="his-mono">{formatUhid(patient.uhid)}</dd>
          </>
        )}
        <dt>Doctor</dt>
        <dd>{appointment.doctor?.fullName}</dd>
        <dt>Department</dt>
        <dd>{appointment.department?.name}</dd>
        <dt>Date and time</dt>
        <dd>
          {formatDay(appointment.date)}, {appointment.slotStart}
        </dd>
      </dl>
      <p className="his-slip-foot">Please come 15 minutes early with this slip and any old reports.</p>
    </article>
  );
}
