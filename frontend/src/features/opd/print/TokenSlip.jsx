// The OPD token slip, as printed and as previewed on screen: the token
// number large, the doctor and department, the patient's name and UHID, and
// when the token was issued (hospital time). Plain HTML and CSS
// (shared/slip.css), from a visit the screen already read; null for a visit
// without a token.
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";

export function TokenSlip({ visit }) {
  if (!visit?.token) return null;
  return (
    <article className="his-slip" aria-label="Token slip">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">OPD token</h2>
      <p className="his-slip-token" aria-label="Token number">
        {visit.token.no}
      </p>
      <dl className="his-slip-rows">
        <dt>Doctor</dt>
        <dd>{visit.doctor?.fullName}</dd>
        <dt>Department</dt>
        <dd>{visit.department?.name}</dd>
        <dt>Patient</dt>
        <dd>{visit.patient?.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(visit.patient?.uhid)}</dd>
        <dt>Date and time</dt>
        <dd>{formatInstant(visit.token.issuedAt)}</dd>
        <dt>Visit no.</dt>
        <dd className="his-mono">{visit.visitNo}</dd>
      </dl>
      <p className="his-slip-foot">Please wait to be called. Keep this slip.</p>
    </article>
  );
}
