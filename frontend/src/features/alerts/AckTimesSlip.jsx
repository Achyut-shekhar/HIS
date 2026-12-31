// The acknowledgement-times report as printed: a title, the range, then the screen's own table rows. Printed from what the screen already read.
import { SLIP_ORG } from "../../shared/print.jsx";
import { formatInstant } from "../../shared/when.js";
import "./alerts.css";

/** head: [text]; rows: [[text]]. */
export function AckTimesSlip({ subtitle, head, rows, printedAt }) {
  return (
    <article className="his-slip his-alerts" aria-label="Report printout">
      <h1>{SLIP_ORG} acknowledgement times</h1>
      <p className="his-alerts-meta">
        {subtitle} Printed {formatInstant(printedAt)}.
      </p>
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}
