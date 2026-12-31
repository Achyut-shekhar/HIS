// The appointment slip (the patient's copy), as printed and as previewed: the
// patient, UHID, study, machine, date and time, the accession number and the
// preparation instructions. Plain HTML and CSS (shared/slip.css), from the slip
// the server answered (POST /radiology/bookings, GET /radiology/bookings/:id/slip).
import { hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatDay, formatTime } from "../../../shared/when.js";
import { modalityWords } from "../words.js";

const dayOf = (instant) => {
  const t = new Date(instant);
  return Number.isNaN(t.getTime()) ? "" : formatDay(hospitalDate(t));
};

export function AppointmentSlip({ slip }) {
  const p = slip.patient ?? {};
  return (
    <article className="his-slip" aria-label="Appointment slip">
      <p className="his-slip-org">{slip.hospitalName || SLIP_ORG}</p>
      <h2 className="his-slip-title">Imaging appointment</h2>
      <p className="his-slip-token his-mono" style={{ fontSize: "13pt" }}>
        {slip.accession}
      </p>
      <dl className="his-slip-rows">
        <dt>Patient</dt>
        <dd>{p.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(p.uhid)}</dd>
        <dt>Age, sex</dt>
        <dd>
          {p.ageText}, {p.sex}
        </dd>
        <dt>Study</dt>
        <dd>
          {slip.studyName} ({modalityWords(slip.modality)})
        </dd>
        <dt>Machine</dt>
        <dd>{slip.machineName}</dd>
        <dt>Date</dt>
        <dd>{dayOf(slip.startsAt)}</dd>
        <dt>Time</dt>
        <dd>
          {formatTime(slip.startsAt)} to {formatTime(slip.endsAt)}
        </dd>
      </dl>
      {slip.preparation && (
        <p className="his-slip-foot">
          <strong>Preparation:</strong> {slip.preparation}
        </p>
      )}
      {slip.usesContrast && <p className="his-slip-foot">This study uses contrast: you will be asked for written consent, and a recent kidney function report is needed.</p>}
      <p className="his-slip-foot">Show this slip at the radiology desk and bring your UHID.</p>
    </article>
  );
}
