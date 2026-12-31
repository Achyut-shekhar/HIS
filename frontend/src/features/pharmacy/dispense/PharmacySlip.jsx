// The pharmacy slip, as printed and as previewed on screen: the patient, each
// medicine with its batch, expiry, quantity and amount, the total, and who
// prepared it, with the doctor's instructions and each batch's MRP. Plain HTML
// and CSS (shared/slip.css), from the dispense the screen already read.
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatRupees } from "../../../shared/rupees.js";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { drugTitle, lineSentence } from "../../opd/index.js";
import { sumPaise } from "./dispense-money.js";

export function PharmacySlip({ dispense }) {
  const lines = dispense.lines ?? [];
  return (
    <article className="his-slip" aria-label="Pharmacy slip">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Pharmacy slip</h2>
      <dl className="his-slip-rows">
        <dt>Date</dt>
        <dd>{formatInstant(dispense.handedOverAt ?? dispense.preparedAt)}</dd>
        <dt>Patient</dt>
        <dd>{dispense.patient?.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(dispense.patient?.uhid)}</dd>
        <dt>Doctor</dt>
        <dd>{dispense.doctor?.fullName}</dd>
        {lines.map((l, i) => (
          <Medicine key={`${l.item?.code}-${i}`} line={l} />
        ))}
      </dl>
      <p className="his-slip-amount">{formatRupees(sumPaise(lines.map((l) => l.amountPaise)))}</p>
      <dl className="his-slip-rows">
        <dt>Prepared by</dt>
        <dd>{dispense.preparedBy?.fullName}</dd>
      </dl>
      <p className="his-slip-foot">Computer-generated slip.</p>
    </article>
  );
}

function Medicine({ line }) {
  return (
    <>
      <dt>Medicine</dt>
      <dd>
        {drugTitle(line.item)}, quantity {line.quantity} ({formatRupees(line.amountPaise)})
        {line.frequency && <span style={{ display: "block" }}>{lineSentence(line)}</span>}
        {line.instructions && <span style={{ display: "block" }}>{line.instructions}</span>}
        {(line.batches ?? []).map((b) => (
          <span key={b.batchNo} style={{ display: "block" }}>
            Batch {b.batchNo}, expires {formatDay(b.expiryDate)}, {b.quantity} units
            {b.mrpPackPaise !== undefined && b.mrpPackPaise !== null && b.packSize ? `, MRP ${formatRupees(b.mrpPackPaise)} per pack of ${b.packSize}` : ""}
          </span>
        ))}
      </dd>
    </>
  );
}
