// The printed forms (slice 25): LAMA form, referral letter and the death certificate, each a plain A4 page from the server's print answer
// ({ endRecord, ..., printedAt, printedBy, layout }); nothing is computed here. The death summary uses the discharge summary's slip with its own title.
import { CAUSE_LINES, LAMA_REASON_LABELS, REFERRAL_CONDITION_LABELS, REFERRAL_ESCORT_LABELS, REFERRAL_REASON_LABELS, REFERRAL_TRANSPORT_LABELS, MANNER_OF_DEATH_LABELS } from "@his/shared/contracts/stay-ends";
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { SummaryView } from "../discharge/SummaryView.jsx";

const page = { maxWidth: "190mm", border: "none" };
function Header({ title, record }) {
  const p = record.patient;
  return (
    <>
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">{title}</h2>
      <p>
        {p.fullName}, UHID {formatUhid(p.uhid)}, {p.ageText} {p.sex}. IP number {record.ipNo}. {record.department.name}
        {record.ward ? `, ${record.ward.name}` : ""}.
      </p>
    </>
  );
}
const Footer = ({ print }) => (
  <p style={{ fontSize: "9pt", marginTop: "8mm" }}>
    Printed {formatInstant(print.printedAt)} by {print.printedBy.fullName}
  </p>
);
const Line = ({ label }) => (
  <p style={{ marginTop: "14mm", borderTop: "1px solid #000", width: "70mm" }}>{label}</p>
);

export function LamaFormSlip({ print }) {
  const r = print.endRecord;
  const l = r.lama;
  return (
    <article className="his-slip" aria-label="LAMA form print" style={page}>
      <Header title="Left against medical advice (LAMA) form" record={r} />
      <p>Reason: {LAMA_REASON_LABELS[l.reasonCategory]}. {l.reasonText}</p>
      <p>Risks explained by {l.counselledBy.fullName}: {l.risksExplained}</p>
      <p>
        Signed by {l.formSignedBy === "RELATIVE" ? `${l.signerName} (${l.signerRelation})` : "the patient"} on {formatInstant(l.formSignedAt)}
        {l.paperFormNo ? `. Paper form number ${l.paperFormNo}` : ""}.
      </p>
      <p>I understand the risks and take the patient away against the advice of the treating doctor.</p>
      <Line label="Signature of the patient or relative" />
      <Line label={`Witness: ${l.witness.fullName}`} />
      <Footer print={print} />
    </article>
  );
}

export function ReferralLetterSlip({ print }) {
  const r = print.endRecord;
  const f = r.referral;
  return (
    <article className="his-slip" aria-label="Referral letter print" style={page}>
      <Header title="Referral letter" record={r} />
      <p>To: {f.receivingHospital}. Accepted by {f.acceptedBy.name}, {f.acceptedBy.department}.</p>
      <p>Reason: {REFERRAL_REASON_LABELS[f.reasonCategory]}. {f.reasonText}</p>
      <p>
        Condition at referral: {REFERRAL_CONDITION_LABELS[f.condition]}. Transport: {REFERRAL_TRANSPORT_LABELS[f.transport]}. Escort: {REFERRAL_ESCORT_LABELS[f.escort]}.
      </p>
      {print.summary ? <SummaryView sections={print.summary.sections} label="Referral summary" /> : <p>The referral summary is not signed.</p>}
      <Footer print={print} />
    </article>
  );
}

export function CertificateSlip({ print }) {
  const r = print.endRecord;
  const c = print.certificate;
  return (
    <article className="his-slip" aria-label="Certificate print" style={page}>
      <Header title="Medical certificate of cause of death" record={r} />
      <p>Time of death: {formatInstant(r.death.timeOfDeath)}.</p>
      {CAUSE_LINES.map((l) => {
        const line = c.cause[l.key];
        return line ? (
          <p key={l.key}>
            ({l.line}) {l.label}: {line.text}
            {line.interval ? `, interval ${line.interval}` : ""}
          </p>
        ) : null;
      })}
      <p>Underlying cause: {c.cause.underlying.text}.</p>
      {c.cause.otherConditions && <p>Other significant conditions: {c.cause.otherConditions}</p>}
      <p>Manner of death: {MANNER_OF_DEATH_LABELS[c.cause.mannerOfDeath]}.</p>
      <p>
        Version {c.versionNo}
        {c.amendmentReason ? ` (amended: ${c.amendmentReason})` : ""}. Signed by {c.signedBy.fullName} on {formatInstant(c.signedAt)}.
      </p>
      <Footer print={print} />
    </article>
  );
}
