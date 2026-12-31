// The kitchen list as printed: the meal, the day and when it was printed at the top, then each ward's rows (bed, initials,
// diet, allergies, fluid limit, instructions) and its totals. Initials only: it never carries a name or UHID.
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatDay, formatInstant, formatTime } from "../../../shared/when.js";
import { rowNote } from "./kitchen-words.js";
import "./kitchen.css";

export function KitchenListSlip({ data, printedAt }) {
  return (
    <article className="his-slip his-kitchen" aria-label="Kitchen list printout">
      <h1>
        {SLIP_ORG} kitchen list: {data.meal.label}, {formatDay(data.meal.date)} at {formatTime(data.meal.at)}
      </h1>
      <p className="his-kitchen-meta">Printed {formatInstant(printedAt)}. Changes after {formatTime(data.meal.cutoffAt)} are marked LATE CHANGE.</p>
      {data.units.map((u) => (
        <section key={u.unitId}>
          <h2>{u.unitName}</h2>
          <table>
            <thead>
              <tr>
                <th>Bed</th>
                <th>Patient</th>
                <th>Diet</th>
                <th>Food allergies</th>
                <th>Fluid limit</th>
                <th>Instructions</th>
              </tr>
            </thead>
            <tbody>
              {u.rows.map((r) => (
                <tr key={r.admissionId}>
                  <td>{r.bed?.code ?? ""}</td>
                  <td>{r.initials}</td>
                  <td>
                    {rowNote(r) ?? r.words}
                    {r.lateChange && <span className="his-kitchen-mark"> LATE CHANGE</span>}
                    {r.isNew && <span className="his-kitchen-mark"> NEW</span>}
                  </td>
                  <td>{r.foodAllergies ?? ""}</td>
                  <td>{r.fluidLimitMl ? `${r.fluidLimitMl} mL a day` : ""}</td>
                  <td>{r.instructions ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="his-kitchen-meta">
            Totals: {(data.totals.find((t) => t.unitId === u.unitId)?.counts ?? []).map((c) => `${c.words} ${c.count}`).join(", ") || "none"}
          </p>
        </section>
      ))}
    </article>
  );
}
