// The gate pass as printed (a half page, A4_HALF): patient, UHID, IP number, ward and bed, the final bill number, "Cleared to leave" and
// the time. From the server's print answer; nothing is computed here.
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";

export function GatePassSlip({ print }) {
  const pass = print.gatePass;
  return (
    <article className="his-slip" aria-label="Gate pass print" style={{ maxWidth: "190mm", border: "none" }}>
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Gate pass</h2>
      <p style={{ textAlign: "center", fontFamily: "monospace", fontSize: "16pt" }}>{pass.number}</p>
      <p>
        {pass.patient.fullName}, UHID {formatUhid(pass.patient.uhid)}, IP number {pass.ipNo}
      </p>
      <p>
        {pass.ward?.name ?? ""}
        {pass.bed ? `, bed ${pass.bed.code}` : ""}
      </p>
      <p>Final bill {pass.finalBill.number}</p>
      <p>
        <strong>Cleared to leave</strong> ({formatInstant(pass.issuedAt)}, issued by {pass.issuedBy.fullName})
      </p>
      <p style={{ fontSize: "9pt" }}>
        Printed {formatInstant(print.printedAt)} by {print.printedBy.fullName}
      </p>
    </article>
  );
}
