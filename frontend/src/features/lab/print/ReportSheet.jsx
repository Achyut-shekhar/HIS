// The printed lab report (the patient's copy), as printed and as previewed:
// hospital name, patient, UHID, age and sex ("age estimated" when the birth
// date is), sample number and times, the values with unit, range and flag
// (Delta with the previous value), the technician's and pathologist's names,
// the version and any amendment reason, and the provisional-ranges line.
// Plain HTML and CSS (./lab.css), from the report the screen already read.
import { PROVISIONAL_RANGES_LINE } from "@his/shared/lab-rules";
import { formatUhid } from "@his/shared/uhid";
import { fromUhidText } from "../../patients/index.js";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { flagWords, rangeWords } from "../words.js";
import "./lab.css";

export function ReportSheet({ report }) {
  const p = report.patient ?? {};
  return (
    <article className="his-report" aria-label="Lab report">
      <p className="his-report-org">{report.hospitalName || SLIP_ORG}</p>
      <h2 className="his-report-title">
        Laboratory report: {report.testName}, version {report.versionNo}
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
        <dt>Sample</dt>
        <dd className="his-mono">{report.sampleNo}</dd>
        <dt>Collected</dt>
        <dd>{formatInstant(report.collectedAt)}</dd>
        <dt>Received</dt>
        <dd>{formatInstant(report.receivedAt)}</dd>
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
      <table className="his-report-table">
        <thead>
          <tr>
            <th>Test</th>
            <th>Result</th>
            <th>Unit</th>
            <th>Reference range</th>
            <th>Flag</th>
          </tr>
        </thead>
        <tbody>
          {(report.parameters ?? []).map((row) => (
            <tr key={row.name}>
              <td>{row.name}</td>
              <td>{row.value}</td>
              <td>{row.unit}</td>
              <td>{rangeWords(row.range)}</td>
              <td className="his-report-flag">
                {flagWords(row.flag)}
                {row.delta ? ` Delta${row.previousValue ? ` (previous ${row.previousValue}${row.previousAt ? ` on ${formatDay(row.previousAt)}` : ""}${row.previousFromUhid ? `, ${fromUhidText(row.previousFromUhid)}` : ""})` : ""}` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="his-report-rows">
        <dt>Entered by</dt>
        <dd>{report.enteredBy?.fullName}</dd>
        <dt>Verified by</dt>
        <dd>{report.verifiedBy?.fullName}</dd>
        <dt>Released by</dt>
        <dd>{report.releasedBy?.fullName}</dd>
      </dl>
      {report.provisional && <p className="his-report-foot">{report.provisionalLine || PROVISIONAL_RANGES_LINE}</p>}
      <p className="his-report-foot">Computer-generated report.</p>
    </article>
  );
}
