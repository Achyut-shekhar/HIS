// The printed radiology report (the patient's copy), as printed and as previewed:
// hospital name, patient, UHID, age and sex, accession number, study and date, the
// clinical question, the impression first, then findings and technique, who
// released it, the version and any amendment reason, and a critical-finding mark.
// Plain HTML and CSS (../../lab/print/lab.css), from the report the screen already read.
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { modalityWords } from "../words.js";
import "../../lab/print/lab.css";

const Section = ({ title, text }) => (
  <section style={{ marginBottom: "3mm" }}>
    <h3 style={{ margin: 0, fontSize: "10pt", textTransform: "uppercase" }}>{title}</h3>
    <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{text}</p>
  </section>
);

export function RadiologyReportSheet({ report }) {
  const p = report.patient ?? {};
  return (
    <article className="his-report" aria-label="Radiology report">
      <p className="his-report-org">{report.hospitalName || SLIP_ORG}</p>
      <h2 className="his-report-title">
        Radiology report: {report.studyName}, version {report.versionNo}
      </h2>
      <dl className="his-report-rows">
        <dt>Patient</dt>
        <dd>{p.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(p.uhid)}</dd>
        <dt>Age, sex</dt>
        <dd>
          {p.ageText}
          {p.ageEstimated ? " (age estimated)" : ""}, {p.sex}
        </dd>
        <dt>Accession</dt>
        <dd className="his-mono">{report.accession}</dd>
        <dt>Study</dt>
        <dd>
          {report.studyName} ({modalityWords(report.modality)})
        </dd>
        <dt>Performed</dt>
        <dd>{formatInstant(report.performedAt)}</dd>
        <dt>Requested by</dt>
        <dd>{report.doctor?.fullName}</dd>
        <dt>Released</dt>
        <dd>{formatInstant(report.releasedAt)}</dd>
      </dl>
      {report.amended && (
        <p className="his-report-note">
          {report.versionNo < report.latestVersionNo
            ? `Replaced by version ${report.latestVersionNo} (this is version ${report.versionNo}).`
            : `Amended report (version ${report.versionNo} of ${report.latestVersionNo}).${report.amendReason ? ` Reason: ${report.amendReason}` : ""}`}
        </p>
      )}
      {report.critical && <p className="his-report-note">Critical finding: reported to the ordering doctor.</p>}
      {report.clinicalQuestion && <Section title="Clinical question" text={report.clinicalQuestion} />}
      <Section title="Impression" text={report.impression} />
      <Section title="Findings" text={report.findings} />
      <Section title="Technique" text={report.technique} />
      <dl className="his-report-rows">
        <dt>Released by</dt>
        <dd>{report.releasedBy?.fullName}</dd>
      </dl>
      <p className="his-report-foot">Computer-generated report.</p>
    </article>
  );
}
