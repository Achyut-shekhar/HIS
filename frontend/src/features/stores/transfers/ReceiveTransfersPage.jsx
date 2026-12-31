// Receive transfers (/stores/transfers): the issues to stores (a transfer IS an issue to a store), those still in transit first. The store keeper of
// the receiving store opens one and receives it per batch. Filter by state and by store.
import { useState } from "react";
import { Alert, Anchor, Badge, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { issueStatusWords } from "../words.js";
import { QueryState, StoreSelect } from "../stock/parts.jsx";
import { useStoreDirectory, useTransfers } from "../stock/stock.queries.js";

const STATE_OPTIONS = [
  { value: "", label: "Every state" },
  { value: "IN_TRANSIT", label: "In transit" },
  { value: "RECEIVED", label: "Received" },
];

export function ReceiveTransfersPage() {
  const [status, setStatus] = useState("");
  const [storeCode, setStoreCode] = useState("");
  const stores = useStoreDirectory();
  const q = useTransfers({ status, storeCode });
  const rows = q.data?.transfers ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader title="Receive transfers">
        <Text size="sm" c="dimmed">
          Stock the main store sent to a store. It is in transit until the store receives it: count what arrived, batch by batch.
        </Text>
      </PageHeader>
      <Stack gap="xs" maw={320}>
        <NativeSelect label="State" data={STATE_OPTIONS} value={status} onChange={(e) => setStatus(e.currentTarget.value)} />
        <StoreSelect label="Store" withAll stores={stores.data?.stores} kinds={["PHARMACY", "OT"]} value={storeCode} onChange={setStoreCode} />
      </Stack>
      <QueryState query={q} what="the transfers" />
      {q.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No transfer to show.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Transfers">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Transfer</Table.Th>
              <Table.Th>To</Table.Th>
              <Table.Th>Issued</Table.Th>
              <Table.Th ta="right">Units</Table.Th>
              <Table.Th>State</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((t) => (
              <Table.Tr key={t.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/stores/transfers/${t.id}`}>
                    {t.number}
                  </Anchor>
                </Table.Td>
                <Table.Td>{t.toUnit?.name}</Table.Td>
                <Table.Td>{formatInstant(t.issuedAt)}</Table.Td>
                <Table.Td ta="right">{t.totalUnits}</Table.Td>
                <Table.Td>
                  {issueStatusWords(t.status)}
                  {t.short && (
                    <Badge ml={6} color="red" variant="light" tt="none">
                      Short by {t.shortUnits}
                    </Badge>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
