// The refund voucher, as printed and as previewed on screen: the voucher
// number and date, the patient, what is refunded and the receipt it came
// from, the amount in figures and in words, how it was paid, and the cashier.
// Plain HTML and CSS (shared/slip.css), from a refund the screen already read.
import { formatUhid } from "@his/shared/uhid";
import { amountInWords } from "../../../shared/amount-words.js";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatRupees } from "../../../shared/rupees.js";
import { formatInstant } from "../../../shared/when.js";
import { paymentModeWords, refundReasonWords } from "../words.js";
import { isDepositRefund, refundForWords } from "../refund-subject.js";

export function RefundVoucherSlip({ refund }) {
  return (
    <article className="his-slip" aria-label="Refund voucher">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Refund voucher</h2>
      <dl className="his-slip-rows">
        <dt>Voucher no.</dt>
        <dd className="his-mono">{refund.refundNo}</dd>
        <dt>Date</dt>
        <dd>{formatInstant(refund.paidAt)}</dd>
        <dt>Patient</dt>
        <dd>{refund.patient?.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(refund.patient?.uhid)}</dd>
        {isDepositRefund(refund) && refund.depositReceipt?.admissionNo && (
          <>
            <dt>IP no.</dt>
            <dd className="his-mono">{refund.depositReceipt.admissionNo}</dd>
          </>
        )}
        {refund.visit?.visitNo && (
          <>
            <dt>Visit no.</dt>
            <dd className="his-mono">{refund.visit.visitNo}</dd>
          </>
        )}
        <dt>Refund for</dt>
        <dd>{refundForWords(refund)}</dd>
        <dt>Reason</dt>
        <dd>{refundReasonWords(refund.reason?.code)}</dd>
        {refund.receipt?.receiptNo && (
          <>
            <dt>Against receipt</dt>
            <dd className="his-mono">{refund.receipt?.receiptNo}</dd>
          </>
        )}
      </dl>
      <p className="his-slip-amount">{formatRupees(refund.amountPaise)}</p>
      <p className="his-slip-words">{amountInWords(refund.amountPaise)}</p>
      <dl className="his-slip-rows">
        <dt>Paid back by</dt>
        <dd>
          {paymentModeWords(refund.mode)}
          {refund.reference ? `, reference ${refund.reference}` : ""}
        </dd>
        <dt>Cashier</dt>
        <dd>
          {refund.paidBy?.displayName}
          {refund.counterName ? ` (${refund.counterName})` : ""}
        </dd>
      </dl>
      <p className="his-slip-foot">Computer-generated voucher.</p>
    </article>
  );
}
