// What the approver reads before deciding a payer change (the detail of GET /approvals/:id for billing.payer_change): the patient and IP
// number, the payer now and the payer proposed, the reason, and what approving does (the admission's and its encounter's price list change;
// an insurance case opens or is cancelled). Prices already posted never change. Approving is refused when a charge was posted after the
// proposal: the review says so while it is waiting.
// Detail shape read (as the server sends it): { payerChange: { reason, admission: { ipNo, patient }, from: { name, payerType }, to: { name, payerType } }, stale: PAYER_CHANGE_REFUSALS code | null }.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { PAYER_CHANGE_REFUSAL_TEXT } from "@his/shared/package-rules";
import { formatUhid } from "@his/shared/uhid";
import { payerLabel } from "../words.js";
import { Fact } from "./Fact.jsx";

const payerText = (p) => (p ? (p.payerType === "CASH" ? "Cash" : `${p.name} (${payerLabel(p.payerType)})`) : "");

export function PayerChangeReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const p = answer?.payerChange ?? {};
  const change = { patient: p.admission?.patient, ipNo: p.admission?.ipNo, from: p.from, to: p.to, reason: p.reason };
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Patient">
            {change.patient?.fullName}
            {change.patient?.uhid ? ` (UHID ${formatUhid(change.patient.uhid)})` : ""}
          </Fact>
          {change.ipNo && <Fact label="IP number">{change.ipNo}</Fact>}
          <Fact label="Payer now">{payerText(change.from)}</Fact>
          <Fact label="Payer proposed">
            <Text span fw={700} inherit>
              {payerText(change.to)}
            </Text>
          </Fact>
          {change.reason && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Reason:
              </Text>{" "}
              {change.reason}
            </Text>
          )}
        </Stack>
      </Paper>
      {!decided && (
        <Alert color="gray" role="note">
          Approving changes the price list of this admission and its encounter. Charges already posted keep their prices. A panel that sends claims to an insurer or TPA opens an insurance case; changing back to cash before any step cancels it.
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          {PAYER_CHANGE_REFUSAL_TEXT[answer.stale] ?? PAYER_CHANGE_REFUSAL_TEXT.CHARGES_POSTED}. Reject this request.
        </Alert>
      )}
    </Stack>
  );
}
