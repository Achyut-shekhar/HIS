// One stock adjustment (/stores/adjustments/:id): who proposed and decided it, the value, and each batch line with its difference, reason and value.
// A negative difference takes units out of the store; a positive one puts counted units back on a batch the store already has. The decision itself is
// made in Approvals (kind "Stock adjustment").
import { Anchor, Badge, Paper, Stack, Table, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { ABOVE_YOUR_LIMIT_TEXT } from "@his/shared/billing-control-rules";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { adjustmentSourceWords, adjustmentStatusWords, countReasonWords } from "../words.js";
import { personName, QueryState } from "../stock/parts.jsx";
import { useAdjustment } from "../stock/stock.queries.js";

export function AdjustmentPage() {
  const { adjustmentId } = useParams();
  const q = useAdjustment(adjustmentId);
  const a = q.data?.adjustment;
  return (
    <Stack maw={1000}>
      <PageHeader title={a ? `Adjustment ${a.number}` : "Adjustment"} parents={[{ label: "Adjustments", to: "/stores/adjustments" }]} />
      <QueryState query={q} what="the adjustment" />
      {a && (
        <>
          <Paper withBorder p="sm">
            <Stack gap={4}>
              <Text size="sm">
                {adjustmentSourceWords(a.source)}, {a.store?.name}
              </Text>
              <Text size="sm">
                State: {adjustmentStatusWords(a.status)}
                {a.blockedBy === "above_your_limit" && (
                  <Badge ml={6} color="orange" variant="light" tt="none">
                    {ABOVE_YOUR_LIMIT_TEXT}
                  </Badge>
                )}
              </Text>
              <Text size="sm">
                Value: <Money paise={a.valuePaise} />
              </Text>
              <Text size="sm">
                Proposed {formatInstant(a.proposedAt)} by {personName(a.proposedBy)}
              </Text>
              {a.decidedBy && (
                <Text size="sm">
                  Decided {formatInstant(a.decidedAt)} by {personName(a.decidedBy)}
                </Text>
              )}
              {a.countId && (
                <Anchor component={Link} to={`/stores/counts/${a.countId}`} size="sm">
                  Open the count
                </Anchor>
              )}
              {a.approvalRequestId && a.status === "PENDING" && (
                <Anchor component={Link} to={`/approvals/${a.approvalRequestId}`} size="sm">
                  Open the request
                </Anchor>
              )}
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
              {a.lines.map((l) => (
                <Table.Tr key={l.id}>
                  <Table.Td>{l.item.name}</Table.Td>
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
        </>
      )}
    </Stack>
  );
}
