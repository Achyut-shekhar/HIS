// Near expiry (/pharmacy/near-expiry): batches expiring within 180 days, and
// expired ones still on the shelf, soonest first (GET /pharmacy/near-expiry?storeCode=),
// for the chosen store (the OPD pharmacy to begin with). Expired batches are never
// dispensed: the Expired tab writes them off.
import { Alert, Badge, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { drugTitle } from "../../opd/index.js";
import { useNearExpiry } from "../pharmacy.queries.js";
import { StockTabs, useStoreChoice } from "./StockTabs.jsx";

export function NearExpiryPage() {
  const [store, setStore] = useStoreChoice();
  const q = useNearExpiry({ storeCode: store });
  const rows = q.data?.batches ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader title="Near expiry">
        <Text size="sm" c="dimmed">
          Batches expiring within {q.data?.days ?? 180} days, and expired batches still on the shelf, soonest first. An expired batch is never dispensed.
        </Text>
      </PageHeader>
      <StockTabs current="Near expiry" store={store} onStore={setStore} />
      {q.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {q.isError && !q.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{q.error?.code === "count_open" ? "A count of this store is in progress, so its stock is hidden until the count is submitted." : describeError(q.error).message}</Text>
            <Button size="xs" onClick={() => q.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {q.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No batch is near its expiry.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Near expiry">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Drug</Table.Th>
              <Table.Th>Batch</Table.Th>
              <Table.Th>Expiry</Table.Th>
              <Table.Th ta="right">On hand</Table.Th>
              <Table.Th>Status</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((b) => (
              <Table.Tr key={`${b.item.code}-${b.batchNo}`}>
                <Table.Td>{drugTitle(b.item)}</Table.Td>
                <Table.Td ff="monospace">{b.batchNo}</Table.Td>
                <Table.Td>{formatDay(b.expiryDate)}</Table.Td>
                <Table.Td ta="right">{b.onHand}</Table.Td>
                <Table.Td>
                  <Badge variant="light" color={b.expired ? "red" : "orange"}>
                    {b.expired ? "Expired" : "Expires soon"}
                  </Badge>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
