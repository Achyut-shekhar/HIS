// What the billing head (or the medical superintendent above the head's limit) reads before deciding to close a claim with a write-off or deductions (the detail of GET /approvals/:id for billing.claim_close): the patient and
// IP number, the payer, the credit (Payer will pay), what was received and deducted, the amount to write off and the reason the billing executive
// gave, and each deduction with its reason: { claimClose: { ..., deductions: [{ receivedOn (or, as the server sends today, recordedAt), reason: DEDUCTION_REASONS code, amountPaise }] } }. Approving closes the claim and writes the outstanding amount off; nothing is typed here. If payments arrived since the proposal,
// the amount no longer equals what is outstanding and approving is refused: reject it and propose again.
import { Alert, Paper, Stack, Table, Text } from "@mantine/core";
import { DEDUCTION_REASON_LABELS } from "@his/shared/insurance-rules";
import { formatUhid } from "@his/shared/uhid";
import { Money } from "../../../shared/Money.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { Fact } from "./Fact.jsx";

export function ClaimCloseReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const claim = answer?.claimClose ?? {};
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Patient">
            {claim.patient?.fullName}
            {claim.patient?.uhid ? ` (UHID ${formatUhid(claim.patient.uhid)})` : ""}
          </Fact>
          {claim.ipNo && <Fact label="IP number">{claim.ipNo}</Fact>}
          {claim.payer?.name && <Fact label="Payer">{claim.payer.name}</Fact>}
          {claim.creditPaise !== undefined && (
            <Fact label="Payer will pay credit">
              <Money paise={claim.creditPaise} />
            </Fact>
          )}
          {claim.paymentsPaise !== undefined && (
            <Fact label="Payments received">
              <Money paise={claim.paymentsPaise} />
            </Fact>
          )}
          {claim.deductionsPaise !== undefined && (
            <Fact label="Deductions recorded">
              <Money paise={claim.deductionsPaise} />
            </Fact>
          )}
          <Fact label="Amount to write off">
            <Money paise={claim.writeOffPaise} fw={700} />
          </Fact>
          {Number.isSafeInteger(claim.writeOffPaise) && Number.isSafeInteger(claim.deductionsPaise) && claim.deductionsPaise > 0 && (
            <Fact label="Counted against the approval limit (write-off and every deduction)">
              <Money paise={claim.writeOffPaise + claim.deductionsPaise} />
            </Fact>
          )}
          {claim.reason && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Reason:
              </Text>{" "}
              {claim.reason}
            </Text>
          )}
        </Stack>
      </Paper>
      {Array.isArray(claim.deductions) && claim.deductions.length > 0 && (
        <Paper withBorder p="sm">
          <Table aria-label="Deductions" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Date</Table.Th>
                <Table.Th>Reason</Table.Th>
                <Table.Th ta="right">Deducted</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {claim.deductions.map((d, i) => (
                <Table.Tr key={d.id ?? i}>
                  <Table.Td>{d.receivedOn ? formatDay(d.receivedOn) : d.recordedAt ? formatInstant(d.recordedAt) : "-"}</Table.Td>
                  <Table.Td>{DEDUCTION_REASON_LABELS[d.reason] ?? d.reasonName ?? d.reason ?? "-"}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={d.amountPaise} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Paper>
      )}
      {!decided && (
        <Alert color="gray" role="note">
          Approving closes the claim and writes this amount off (nothing, when the payer deducted what was left). The payer is not asked for it again. Above the billing head's limit only the medical superintendent can decide.
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          The amount outstanding has changed since this was proposed. Reject it, and propose again if the claim should still be closed.
        </Alert>
      )}
    </Stack>
  );
}
