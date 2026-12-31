// What the billing head reads before deciding a refund (the detail of GET
// /approvals/:id for billing.refund): the patient, the visit, the paid line,
// the receipt it was paid on, the amount (what was paid), the reason and the
// note. Approving cancels the line and reverses its charge; the cashier then
// pays the money out. The server re-checks that the line is still paid.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { Money } from "../../../shared/Money.jsx";
import { formatDay } from "../../../shared/when.js";
import { refundReasonWords } from "../words.js";
import { isDepositRefund, refundForWords } from "../refund-subject.js";
import { Fact } from "./Fact.jsx";

export function RefundReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const detail = answer?.refund ?? {};
  const deposit = isDepositRefund(detail);
  // The deposit left over after a final bill (discharge), as opposed to the whole deposit of a cancelled admission.
  const afterFinalBill = deposit && Boolean(detail.finalBill || detail.finalBillId);
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Patient">
            {detail.patient?.fullName}
            {detail.patient?.uhid ? ` (UHID ${formatUhid(detail.patient.uhid)})` : ""}
          </Fact>
          {deposit ? (
            <Fact label="Admission">{detail.depositReceipt?.admissionNo}</Fact>
          ) : (
            <Fact label="Visit">
              {detail.visit?.visitNo ? `${detail.visit.visitNo}, ` : ""}
              {formatDay(detail.visit?.serviceDate)}
            </Fact>
          )}
          <Fact label={deposit ? "Refund of" : "Line"}>{refundForWords(detail)}</Fact>
          {afterFinalBill && detail.finalBill?.number && <Fact label="Final bill">{detail.finalBill.number}</Fact>}
          {!deposit && detail.receipt?.receiptNo && <Fact label="Paid on receipt">{detail.receipt.receiptNo}</Fact>}
          <Fact label="Amount to refund">
            <Money paise={detail.amountPaise} fw={700} />
          </Fact>
          <Fact label="Reason">{refundReasonWords(detail.reason?.code)}</Fact>
          {detail.note && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Note:
              </Text>{" "}
              {detail.note}
            </Text>
          )}
        </Stack>
      </Paper>
      {!decided && deposit && !afterFinalBill && (
        <Alert color="gray" role="note">
          This is the whole deposit of an admission that was cancelled. Approving does not cancel or reverse any charge. The cashier then pays the amount from
          Refunds to pay.
        </Alert>
      )}
      {!decided && afterFinalBill && (
        <Alert color="gray" role="note">
          This is the deposit left over after the final bill. The amount was worked out by the system and may be one part of a split across several deposit receipts:
          each part is approved on its own. Approving does not cancel or reverse any charge. The cashier then pays the amount from Refunds to pay.
        </Alert>
      )}
      {!decided && !deposit && (
        <Alert color="gray" role="note">
          Approving cancels this line and reverses its charge. The cashier then pays the amount from Refunds to pay. Whether the test has already been done is
          checked outside the portal.
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          {answer.stale === "reversed" ? "The line's charge has been reversed since this was proposed. Reject it." : "The line has changed since this was proposed (it may already be refunded)."}
        </Alert>
      )}
    </Stack>
  );
}
