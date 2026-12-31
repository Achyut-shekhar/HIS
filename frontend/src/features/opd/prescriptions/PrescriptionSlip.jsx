// The patient's copy of a prescription, as printed and as previewed: patient,
// date, doctor and each line in plain words ("Paracetamol 500 mg tablet: 1
// tablet by mouth three times a day for 3 days"). Never a price. Plain HTML and
// CSS (shared/slip.css), from what the screen already read; a cancelled
// prescription is never printed.
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { savedLineSentence } from "./PrescriptionsList.jsx";

export function PrescriptionSlip({ visit, prescription }) {
  return (
    <article className="his-slip" aria-label="Prescription slip">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Prescription</h2>
      <dl className="his-slip-rows">
        <dt>Patient</dt>
        <dd>{visit.patient?.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(visit.patient?.uhid)}</dd>
        <dt>Visit no.</dt>
        <dd className="his-mono">{visit.visitNo}</dd>
        <dt>Date</dt>
        <dd>{formatInstant(prescription.signedAt)}</dd>
        <dt>Doctor</dt>
        <dd>{prescription.doctor?.fullName ?? visit.doctor?.fullName}</dd>
        {(prescription.lines ?? []).map((l, i) => (
          <Row key={i} n={i + 1} line={l} />
        ))}
      </dl>
      <p className="his-slip-foot">Take the medicines as written. Ask the pharmacist if you are not sure.</p>
    </article>
  );
}

function Row({ n, line }) {
  return (
    <>
      <dt>{n}</dt>
      <dd>
        {savedLineSentence(line)}
        {line.instructions ? `. ${line.instructions}` : ""}
      </dd>
    </>
  );
}
