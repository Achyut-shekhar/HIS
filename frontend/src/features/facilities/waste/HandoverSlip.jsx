// The handover record as printed, on one page: the number, the date, the operator and authorisation number, the vehicle, the collector, the manifest, one line per
// category with the totals, the operator's weight and the difference when known, and boxes for the signatures. Printed from what the screen already read; the entry
// list stays on the screen (it can be long), only its count is printed. No patient data exists in this slice.
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { wasteCategoryWords } from "../words.js";
import { kg } from "./parts.jsx";
import "./waste.css";

export function HandoverSlip({ handover: h, printedAt }) {
  return (
    <article className="his-slip his-waste" aria-label="Handover printout">
      <h1>{SLIP_ORG} biomedical waste handover {h.number}</h1>
      <p className="his-waste-meta">
        Handed over {formatInstant(h.handedOverAt)} by {h.handedOverBy.fullName}. Printed {formatInstant(printedAt)}.
      </p>
      <table>
        <tbody>
          <tr>
            <th>Operator</th>
            <td>{h.operator.name}</td>
          </tr>
          <tr>
            <th>Authorisation number</th>
            <td>{h.operator.authorisationNo}</td>
          </tr>
          <tr>
            <th>Vehicle</th>
            <td>{h.vehicleNo}</td>
          </tr>
          <tr>
            <th>Collector</th>
            <td>{h.collectorName}</td>
          </tr>
          <tr>
            <th>Manifest or challan</th>
            <td>{h.manifestNo ?? ""}</td>
          </tr>
          <tr>
            <th>Date</th>
            <td>{formatDay(h.handoverDate)}</td>
          </tr>
        </tbody>
      </table>
      <table aria-label="Handover lines">
        <thead>
          <tr>
            <th>Category</th>
            <th>Bags</th>
            <th>Weight</th>
          </tr>
        </thead>
        <tbody>
          {h.lines.map((l) => (
            <tr key={l.category}>
              <td>{wasteCategoryWords(l.category)}</td>
              <td>{l.bags}</td>
              <td>{kg(l.grams)}</td>
            </tr>
          ))}
          <tr>
            <th>Total ({h.entryCount} {h.entryCount === 1 ? "entry" : "entries"})</th>
            <th>{h.totalBags}</th>
            <th>{kg(h.totalGrams)}</th>
          </tr>
        </tbody>
      </table>
      {h.operatorGrams !== null && (
        <p className="his-waste-meta">
          Operator's weight {kg(h.operatorGrams)}
          {h.difference ? `; difference ${kg(Math.abs(h.difference.differenceGrams))} (${h.difference.percent}%)${h.difference.flagged ? ", over 5%" : ""}` : ""}.
        </p>
      )}
      <div className="his-waste-sign">
        <div>Handed over by (signature)</div>
        <div>Received by the operator (signature)</div>
      </div>
    </article>
  );
}
