// A waste report as printed (daily weights, monthly totals or the handover log): a title, the range or year, then the screen's own table rows. Printed from what
// the screen already read.
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import "./waste.css";

/** head: [text]; rows: [[text]]; foot: [[text]] (totals). */
export function ReportSlip({ title, subtitle, head, rows, foot = [], printedAt }) {
  return (
    <article className="his-slip his-waste" aria-label="Report printout">
      <h1>
        {SLIP_ORG} {title}
      </h1>
      <p className="his-waste-meta">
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
          {foot.map((r, i) => (
            <tr key={`f${i}`}>
              {r.map((c, j) => (
                <th key={j}>{c}</th>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}
