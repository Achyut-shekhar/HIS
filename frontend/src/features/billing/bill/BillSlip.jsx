// The OPD bill, as printed and as previewed: the visit and patient, every
// charge (consultation and tests or procedures) with its amount, cancelled
// ones shown as reversed, the receipts, and the totals with what is still
// due. A statement from what the screen already read: the numbered money
// documents are the receipts.
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatRupees } from "../../../shared/rupees.js";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { payerWords } from "../../opd/index.js";
import { billKindWords, entryTypeWords, paymentModeWords } from "../words.js";

export function BillSlip({ bill }) {
  const { visit, lines = [], receipts = [], totals } = bill;
  return (
    <article className="his-slip his-bill" aria-label="OPD bill">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">OPD bill</h2>
      <dl className="his-slip-rows">
        <dt>Patient</dt>
        <dd>{visit.patient?.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(visit.patient?.uhid)}</dd>
        <dt>Visit no.</dt>
        <dd className="his-mono">{visit.visitNo}</dd>
        <dt>Date</dt>
        <dd>{formatDay(visit.serviceDate)}</dd>
        <dt>Doctor</dt>
        <dd>
          {visit.doctor?.fullName}
          {visit.department?.name ? ` (${visit.department.name})` : ""}
        </dd>
        {visit.payer && (
          <>
            <dt>Payer</dt>
            <dd>{payerWords(visit.payer)}</dd>
          </>
        )}
        {lines.map((l) => (
          <Line key={`${l.chargeId}-${l.entryType}`} line={l} />
        ))}
      </dl>
      <dl className="his-slip-rows">
        <dt>Charged</dt>
        <dd>{formatRupees(totals.chargedPaise)}</dd>
        <dt>Cancelled</dt>
        <dd>{formatRupees(totals.reversedPaise)}</dd>
        {totals.panelPaise > 0 && (
          <>
            <dt>Billed to the panel</dt>
            <dd>{formatRupees(totals.panelPaise)}</dd>
          </>
        )}
        <dt>Paid</dt>
        <dd>{formatRupees(totals.paidPaise)}</dd>
        <dt>Still due</dt>
        <dd>
          <strong>{formatRupees(totals.duePaise)}</strong>
        </dd>
      </dl>
      {receipts.length > 0 && (
        <dl className="his-slip-rows">
          {receipts.map((r) => (
            <Receipt key={r.id} receipt={r} />
          ))}
        </dl>
      )}
      <p className="his-slip-foot">Statement of account. Receipts are the payment documents.</p>
    </article>
  );
}

function Line({ line }) {
  return (
    <>
      <dt>{billKindWords(line.kind)}</dt>
      <dd>
        {line.name}: {formatRupees(line.amountPaise)}
        {line.entryType === "REVERSAL" ? ` (${entryTypeWords("REVERSAL")})` : ""}
        {line.paid?.receiptNo ? `, paid on ${line.paid.receiptNo}` : ""}
      </dd>
    </>
  );
}

function Receipt({ receipt }) {
  return (
    <>
      <dt>Receipt</dt>
      <dd>
        <span className="his-mono">{receipt.receiptNo}</span>, {formatInstant(receipt.createdAt)}, {paymentModeWords(receipt.mode)}, {formatRupees(receipt.amountPaise)}
      </dd>
    </>
  );
}
