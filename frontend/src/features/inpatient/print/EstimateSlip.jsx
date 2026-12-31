// The admission estimate as printed for the patient or a relative (Admission 2): "This is an estimate, not a bill",
// the room and extra services with quantities and prices ("Price not set" where the price list has none), the total
// of the priced lines and a signature line. From the estimate the server answered; nothing is priced here.
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatRupees } from "../../../shared/rupees.js";
import { formatInstant } from "../../../shared/when.js";
import { wardTypeWords } from "../words.js";

export function EstimateSlip({ admission, estimate }) {
  return (
    <article className="his-slip" aria-label="Estimate" style={{ maxWidth: "150mm" }}>
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Estimate of charges</h2>
      <p style={{ textAlign: "center", fontWeight: 700 }}>This is an estimate, not a bill.</p>
      <dl className="his-slip-rows">
        <dt>Patient</dt>
        <dd>{admission.patient.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(admission.patient.uhid)}</dd>
        <dt>IP number</dt>
        <dd className="his-mono">{admission.admissionNo}</dd>
        <dt>Bed class</dt>
        <dd>{wardTypeWords(estimate.bedClass)}</dd>
        <dt>Expected stay</dt>
        <dd>{estimate.expectedDays} days</dd>
        <dt>Price list</dt>
        <dd>{estimate.priceListName}</dd>
        <dt>Made</dt>
        <dd>{formatInstant(estimate.createdAt)}</dd>
      </dl>
      <table style={{ width: "100%", borderCollapse: "collapse", marginTop: "3mm", fontSize: "10pt" }}>
        <thead>
          <tr>
            <th style={{ textAlign: "left" }}>Service</th>
            <th style={{ textAlign: "right" }}>Qty</th>
            <th style={{ textAlign: "right" }}>Price</th>
            <th style={{ textAlign: "right" }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {estimate.lines.map((l) => (
            <tr key={l.serviceId}>
              <td>{l.serviceName}</td>
              <td style={{ textAlign: "right" }}>{l.quantity}</td>
              <td style={{ textAlign: "right" }}>{l.priced ? formatRupees(l.unitPricePaise) : "Price not set"}</td>
              <td style={{ textAlign: "right" }}>{l.priced ? formatRupees(l.lineTotalPaise) : "-"}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th colSpan={3} style={{ textAlign: "right" }}>
              Total (priced lines)
            </th>
            <th style={{ textAlign: "right" }}>{formatRupees(estimate.totalPaise)}</th>
          </tr>
        </tfoot>
      </table>
      <p style={{ marginTop: "10mm" }}>Signature of the patient or relative: ______________________________</p>
    </article>
  );
}
