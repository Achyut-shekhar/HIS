// What the approver reads before deciding a discharge credit (the detail of GET /approvals/:id for billing.discharge_credit): the patient and
// IP number, the final bill it is bound to, the amount due it covers, the payer, the reason (Payer will pay, with the payer's approval
// reference; or Dues accepted, with the note). Approving settles the dues of that final bill on paper only: no money is taken. If the final
// bill is made again, the approved credit stops counting. The amount is the server's: nothing here is typed.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { DISCHARGE_CREDIT_REASON_LABELS } from "@his/shared/contracts/discharge";
import { formatUhid } from "@his/shared/uhid";
import { Money } from "../../../shared/Money.jsx";
import { Fact } from "./Fact.jsx";

export function DischargeCreditReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const credit = answer?.credit ?? {};
  const payer = credit.payer?.kind === "PANEL" ? `Panel${credit.payer.priceList?.name ? ` (${credit.payer.priceList.name})` : ""}` : credit.payer?.kind === "CASH" ? "Cash" : null;
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Patient">
            {credit.patient?.fullName}
            {credit.patient?.uhid ? ` (UHID ${formatUhid(credit.patient.uhid)})` : ""}
          </Fact>
          {credit.ipNo && <Fact label="IP number">{credit.ipNo}</Fact>}
          <Fact label="Final bill">{credit.finalBill?.number}</Fact>
          <Fact label="Amount due covered by the credit">
            <Money paise={credit.amountPaise} fw={700} />
          </Fact>
          {payer && <Fact label="Payer">{payer}</Fact>}
          <Fact label="Reason">{DISCHARGE_CREDIT_REASON_LABELS[credit.reason] ?? ""}</Fact>
          {credit.payerReference && <Fact label="Payer's approval reference">{credit.payerReference}</Fact>}
          {credit.insuranceCase && (
            <Paper withBorder p="xs" aria-label="Insurance claim">
              <Stack gap={4}>
                <Text size="sm" fw={600}>
                  From the insurance claim
                </Text>
                {credit.insuranceCase.payerName && <Fact label="Payer">{credit.insuranceCase.payerName}</Fact>}
                {credit.insuranceCase.finalApprovalReference && <Fact label="Final approval reference">{credit.insuranceCase.finalApprovalReference}</Fact>}
                {credit.insuranceCase.finalApprovedPaise !== undefined && (
                  <Fact label="Final approved by the payer">
                    <Money paise={credit.insuranceCase.finalApprovedPaise} />
                  </Fact>
                )}
                {credit.insuranceCase.payerPartPaise !== undefined && (
                  <Fact label="Payer pays">
                    <Money paise={credit.insuranceCase.payerPartPaise} />
                  </Fact>
                )}
                {credit.insuranceCase.patientPartPaise !== undefined && (
                  <Fact label="Patient paid">
                    <Money paise={credit.insuranceCase.patientPartPaise} />
                  </Fact>
                )}
              </Stack>
            </Paper>
          )}
          {credit.note && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Note:
              </Text>{" "}
              {credit.note}
            </Text>
          )}
        </Stack>
      </Paper>
      {!decided && (
        <Alert color="gray" role="note">
          Approving lets the patient leave with this amount unpaid at the desk. No money is taken. If the final bill is made again, the approval stops counting and a new one is needed.
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          The final bill has been made again or charges were posted since this was proposed. Reject it.
        </Alert>
      )}
    </Stack>
  );
}
