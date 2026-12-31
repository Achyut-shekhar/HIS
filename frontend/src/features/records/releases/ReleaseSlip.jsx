// The printed release slip (E9): a plain A4 page from the server's slip answer ({ release, printedAt, printedBy }); nothing is computed here.
// The copies themselves are printed from the read-only chart's own prints. A medico-legal stay shows the flag only. The ID shows its last 4 characters.
import { DOCUMENT_KIND_LABELS, LEGAL_BASIS_LABELS, RELEASE_MODE_LABELS, REQUESTER_KIND_LABELS } from "@his/shared/contracts/records";
import { ID_PROOF_TYPE_LABELS } from "@his/shared/stay-end-rules";
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { stayLabel } from "./bits.jsx";

const Line = ({ label }) => <p style={{ marginTop: "14mm", borderTop: "1px solid #000", width: "70mm" }}>{label}</p>;

export function ReleaseSlip({ print }) {
  const r = print.release;
  const got = r.released;
  return (
    <article className="his-slip" aria-label="Release slip print" style={{ maxWidth: "190mm", border: "none" }}>
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Release of medical record copies</h2>
      <p>Request number {r.number}</p>
      <p>
        {r.patient.fullName}, UHID {formatUhid(r.patient.uhid)}, {r.patient.ageText} {r.patient.sex}.
      </p>
      {r.items.map((s) => (
        <p key={s.admissionId}>
          {stayLabel(s)}: {s.medicoLegal ? "Medico-legal" : s.documents.map((d) => DOCUMENT_KIND_LABELS[d]).join(", ")}
        </p>
      ))}
      <p>
        Asked by {r.requesterName} ({REQUESTER_KIND_LABELS[r.requesterKind]}
        {r.relation ? `, ${r.relation}` : ""}). Purpose: {r.purpose}
      </p>
      <p>Basis: {LEGAL_BASIS_LABELS[r.legalBasis]}.</p>
      {r.decision && (
        <p>
          Approved by {r.decision.by.fullName} on {formatInstant(r.decision.at)}.
        </p>
      )}
      {got && (
        <>
          <p>
            Released by {got.by.fullName} on {formatInstant(got.at)}: {RELEASE_MODE_LABELS[got.mode]}, {got.copies} {got.copies === 1 ? "copy" : "copies"}.
          </p>
          <p>
            Received by {got.receivedBy}
            {got.receivedIdProof ? `, ${ID_PROOF_TYPE_LABELS[got.receivedIdProof.type]} ending ${got.receivedIdProof.last4}` : ""}.
          </p>
        </>
      )}
      <Line label="Signature of the person who received the copies" />
      <p style={{ fontSize: "9pt", marginTop: "8mm" }}>
        Printed {formatInstant(print.printedAt)} by {print.printedBy.fullName}
      </p>
    </article>
  );
}
