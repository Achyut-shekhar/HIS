// What the approver reads before deciding a stock adjustment (the detail of GET /approvals/:id for pharmacy.stock_adjustment, from a count, an expired
// write-off or a transit loss): the store, the kind, the value (the sum of |units| x cost per unit) against the decider's limit, and each batch with its
// difference and reason. Approving writes the movements into the store; it is refused when a batch no longer holds the units to take out.
// Detail shape read (as the server sends it): { adjustment: Adjustment (shared/src/contracts/stores.js, with lines), stale?: boolean }; the summary's own
// blockedBy "above_your_limit" is shown by the approvals screens' badge.
import { Alert, Paper, Stack, Table, Text } from "@mantine/core";
import { Money } from "../../../shared/Money.jsx";
import { formatDay } from "../../../shared/when.js";
import { Fact } from "../../billing/approvals/Fact.jsx";
import { adjustmentSourceWords, countReasonWords } from "../words.js";

export function StockAdjustmentReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const a = answer?.adjustment;
  if (!a) {
    return (
      <Text size="sm" c="dimmed" role="status">
        The adjustment is not available.
      </Text>
    );
  }
  const lines = a.lines ?? [];
  const takesOut = lines.filter((l) => l.differenceUnits < 0).reduce((n, l) => n + -l.differenceUnits, 0);
  const putsBack = lines.filter((l) => l.differenceUnits > 0).reduce((n, l) => n + l.differenceUnits, 0);
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Adjustment">{a.number}</Fact>
          <Fact label="Kind">{adjustmentSourceWords(a.source)}</Fact>
          <Fact label="Store">{a.store?.name}</Fact>
          <Fact label="Proposed by">{a.proposedBy?.fullName}</Fact>
          <Fact label="Value">
            <Text span fw={700} inherit>
              <Money paise={a.valuePaise} />
            </Text>
          </Fact>
          <Fact label="Units">
            {takesOut} out of stock{putsBack > 0 ? `, ${putsBack} back into stock` : ""}
          </Fact>
        </Stack>
      </Paper>
      <Table withTableBorder aria-label="Adjustment lines">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th>Batch</Table.Th>
            <Table.Th>Expiry</Table.Th>
            <Table.Th ta="right">Difference</Table.Th>
            <Table.Th>Reason</Table.Th>
            <Table.Th ta="right">Value</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {lines.map((l) => (
            <Table.Tr key={l.id}>
              <Table.Td>{l.item?.name}</Table.Td>
              <Table.Td ff="monospace">{l.batchNo}</Table.Td>
              <Table.Td>{formatDay(l.expiryDate)}</Table.Td>
              <Table.Td ta="right">{l.differenceUnits}</Table.Td>
              <Table.Td>
                {countReasonWords(l.reason)}
                {l.note ? `: ${l.note}` : ""}
              </Table.Td>
              <Table.Td ta="right">
                <Money paise={l.valuePaise} />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {!decided && (
        <Alert color="gray" role="note">
          Approving changes the stock of the store batch by batch. It is refused if a batch no longer holds the units to take out.
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          Stock moved since this was proposed. Reject it, and count the batch again if it is still needed.
        </Alert>
      )}
    </Stack>
  );
}
