// The goods receipts of an order, newest first: per batch what was ordered, received before, accepted now, damaged, excess, rejected (short-dated) and
// still due (GET /pharmacy/purchase-orders/:id/receipts). Read-only.
import { Alert, Card, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useOrderReceipts } from "./purchase-orders.queries.js";

export function ReceiptsList({ orderId, title = "Receipts of this order" }) {
  const query = useOrderReceipts(orderId);
  const receipts = query.data?.receipts ?? [];
  return (
    <Card withBorder aria-label="Receipts of the order">
      <Stack gap="sm">
        <Title order={3} size="h4">
          {title}
        </Title>
        {query.isLoading && <Loader size="sm" />}
        {query.isError && !query.data && (
          <Alert color="red" role="alert">
            {describeError(query.error).message}
          </Alert>
        )}
        {query.isSuccess && receipts.length === 0 && (
          <Text size="sm" c="dimmed" role="status">
            Nothing has been received against this order yet.
          </Text>
        )}
        {receipts.map((r) => (
          <Stack gap={4} key={r.id} data-receipt={r.id}>
            <Text size="sm" fw={600}>
              Invoice {r.invoiceNo} ({formatDay(r.invoiceDate)}), received {formatInstant(r.receivedAt)}
              {r.receivedBy ? ` by ${r.receivedBy.fullName}` : ""}
            </Text>
            <Table aria-label={`Receipt ${r.invoiceNo}`}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Item</Table.Th>
                  <Table.Th>Batch</Table.Th>
                  <Table.Th>Expiry</Table.Th>
                  <Table.Th ta="right">MRP a pack</Table.Th>
                  <Table.Th ta="right">Ordered</Table.Th>
                  <Table.Th ta="right">Before</Table.Th>
                  <Table.Th ta="right">Accepted</Table.Th>
                  <Table.Th ta="right">Damaged</Table.Th>
                  <Table.Th ta="right">Excess</Table.Th>
                  <Table.Th ta="right">Rejected</Table.Th>
                  <Table.Th ta="right">Still due</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {r.lines.map((l, i) => (
                  <Table.Tr key={`${l.lineId}:${l.batchNo}:${i}`}>
                    <Table.Td>{l.item.name}</Table.Td>
                    <Table.Td>{l.batchNo}</Table.Td>
                    <Table.Td>{formatDay(l.expiryDate)}</Table.Td>
                    <Table.Td ta="right">
                      <Money paise={l.mrpPackPaise} />
                    </Table.Td>
                    <Table.Td ta="right">{l.orderedPacks}</Table.Td>
                    <Table.Td ta="right">{l.receivedBeforePacks}</Table.Td>
                    <Table.Td ta="right">{l.acceptedPacks}</Table.Td>
                    <Table.Td ta="right">{l.damagedPacks}</Table.Td>
                    <Table.Td ta="right">{l.excessPacks}</Table.Td>
                    <Table.Td ta="right">{l.rejectedPacks}</Table.Td>
                    <Table.Td ta="right">{l.stillDuePacks}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Stack>
        ))}
      </Stack>
    </Card>
  );
}
