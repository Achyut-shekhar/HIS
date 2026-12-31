// The fee receipt, as printed and as previewed on screen: the receipt
// number and date, the patient, what was paid for, the amount in figures and
// in words, how it was paid (and its reference), and the cashier. Plain HTML
// and CSS (shared/slip.css), from a receipt the screen already read.
import { formatUhid } from "@his/shared/uhid";
import { amountInWords } from "../../../shared/amount-words.js";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatRupees } from "../../../shared/rupees.js";
import { formatInstant } from "../../../shared/when.js";
import { paymentModeWords } from "../words.js";

/**
 * A deposit receipt arrives as the take-deposit answer (number, receivedAt, receivedBy) or as the receipt read (receiptNo,
 * createdAt, cashier); the slip reads both.
 */
export function isDepositReceipt(receipt) {
  return receipt?.kind === "DEPOSIT";
}

export function ReceiptSlip({ receipt }) {
  if (isDepositReceipt(receipt)) return <DepositSlip receipt={receipt} />;
  const lines = receipt.lines ?? [];
  return (
    <article className="his-slip" aria-label="Receipt slip">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Receipt</h2>
      <dl className="his-slip-rows">
        <dt>Receipt no.</dt>
        <dd className="his-mono">{receipt.receiptNo}</dd>
        <dt>Date</dt>
        <dd>{formatInstant(receipt.createdAt)}</dd>
        <dt>Patient</dt>
        <dd>{receipt.patient?.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(receipt.patient?.uhid)}</dd>
        {receipt.visit?.visitNo && (
          <>
            <dt>Visit no.</dt>
            <dd className="his-mono">{receipt.visit.visitNo}</dd>
          </>
        )}
        {lines.map((l, index) => (
          <Line key={l.chargeId ?? `${l.name ?? l.serviceName}-${index}`} line={l} />
        ))}
      </dl>
      <p className="his-slip-amount">{formatRupees(receipt.amountPaise)}</p>
      <p className="his-slip-words">{amountInWords(receipt.amountPaise)}</p>
      <dl className="his-slip-rows">
        <dt>Paid by</dt>
        <dd>
          {paymentModeWords(receipt.mode)}
          {receipt.reference ? `, reference ${receipt.reference}` : ""}
        </dd>
        <dt>Cashier</dt>
        <dd>
          {receipt.cashier?.displayName}
          {receipt.counterName ? ` (${receipt.counterName})` : ""}
        </dd>
      </dl>
      <p className="his-slip-foot">Computer-generated receipt.</p>
    </article>
  );
}

/** One thing paid for: the service and its amount. */
function Line({ line }) {
  return (
    <>
      <dt>For</dt>
      <dd>
        {line.name ?? line.serviceName} ({formatRupees(line.amountPaise)})
      </dd>
    </>
  );
}

/** The deposit receipt: the receipt number, the IP number, the patient, the amount, the mode and the cashier. */
function DepositSlip({ receipt }) {
  const no = receipt.receiptNo ?? receipt.number;
  const admissionNo = receipt.admissionNo ?? receipt.admission?.admissionNo;
  const cashier = receipt.cashier?.displayName ?? receipt.receivedBy?.fullName;
  return (
    <article className="his-slip" aria-label="Receipt slip">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Deposit receipt</h2>
      <dl className="his-slip-rows">
        <dt>Receipt no.</dt>
        <dd className="his-mono">{no}</dd>
        <dt>Date</dt>
        <dd>{formatInstant(receipt.createdAt ?? receipt.receivedAt)}</dd>
        <dt>Patient</dt>
        <dd>{receipt.patient?.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(receipt.patient?.uhid)}</dd>
        {admissionNo && (
          <>
            <dt>IP no.</dt>
            <dd className="his-mono">{admissionNo}</dd>
          </>
        )}
        <dt>For</dt>
        <dd>Advance deposit against inpatient admission</dd>
      </dl>
      <p className="his-slip-amount">{formatRupees(receipt.amountPaise)}</p>
      <p className="his-slip-words">{amountInWords(receipt.amountPaise)}</p>
      <dl className="his-slip-rows">
        <dt>Paid by</dt>
        <dd>
          {paymentModeWords(receipt.mode)}
          {receipt.reference ? `, reference ${receipt.reference}` : ""}
        </dd>
        <dt>Cashier</dt>
        <dd>
          {cashier}
          {receipt.counterName ? ` (${receipt.counterName})` : ""}
        </dd>
      </dl>
      <p className="his-slip-foot">Computer-generated receipt. A deposit is not a payment for services: it is adjusted against the final bill.</p>
    </article>
  );
}
