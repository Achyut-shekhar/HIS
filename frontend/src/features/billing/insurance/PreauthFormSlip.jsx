// The pre-authorisation form as printed (A4), for the treating doctor to sign on paper: the patient, the admission, the payer and policy, what was
// requested, the diagnosis, the planned treatment, the expected days and the estimate. It prints the data the server sends; nothing is computed here.
import { formatUhid } from "@his/shared/uhid";
import { formatRupees } from "../../../shared/Money.jsx";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";

export function PreauthFormSlip({ form }) {
  return (
    <article className="his-slip" aria-label="Pre-authorisation form print" style={{ maxWidth: "190mm", border: "none" }}>
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Pre-authorisation request</h2>
      <p style={{ textAlign: "center" }}>{form.case.ipNo}</p>
      <p>
        <strong>Patient:</strong> {form.patient.fullName}, UHID {formatUhid(form.patient.uhid)}, {form.patient.ageText}, {form.patient.sex}
      </p>
      <p>
        <strong>Admitted:</strong> {formatInstant(form.admission.admittedAt)}. {form.admission.department?.name}. Consultant: {form.admission.consultant?.fullName}.{" "}
        {form.admission.ward?.name ? `${form.admission.ward.name}${form.admission.bed ? `, bed ${form.admission.bed.code}` : ""}. ` : ""}
        {form.admission.bedClass ? `Bed class: ${form.admission.bedClass}.` : ""}
      </p>
      <p>
        <strong>Payer:</strong> {form.payer.name}. Policy or card number: {form.policyNumber}. Member: {form.memberName} ({form.relationship}). Valid until {formatDay(form.policyValidUntil)}.
      </p>
      <p>
        <strong>Requested amount:</strong> {formatRupees(form.requestedPaise)}
      </p>
      <p>
        <strong>Provisional diagnosis:</strong> {form.provisionalDiagnosis}
        {form.diagnosisCode ? ` (${form.diagnosisCode})` : ""}
      </p>
      <p>
        <strong>Planned treatment:</strong> {form.plannedTreatment}
      </p>
      <p>
        <strong>Expected days:</strong> {form.expectedDays}
        {form.estimate ? `. Estimate: ${formatRupees(form.estimate.totalPaise)}` : ""}
      </p>
      <p style={{ marginTop: "18mm" }}>Treating doctor's signature: ______________________________</p>
      <p style={{ fontSize: "9pt" }}>
        Printed {formatInstant(form.printedAt)} by {form.printedBy.fullName}.
      </p>
    </article>
  );
}
