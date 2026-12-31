// Stock (/pharmacy/stock): what is on hand by drug and batch (GET /pharmacy/stock?q=&storeCode=). The store picker chooses the store (the OPD pharmacy when
// none is chosen); Stock, Near expiry and Expired are tabs of the same family.
// The search runs on Search (a drug name or code), not on every key.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, Stack, Table, Text, TextInput } from "@mantine/core";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { drugTitle } from "../../opd/index.js";
import { useStock } from "../pharmacy.queries.js";
import { scheduleWords } from "../words.js";
import { StockTabs, useStoreChoice } from "./StockTabs.jsx";

export function StockPage() {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [store, setStore] = useStoreChoice();
  const stock = useStock(q, { storeCode: store });
  const items = stock.data?.items ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader title="Stock">
        <Text size="sm" c="dimmed">
          What is on hand in the chosen store (the OPD pharmacy to begin with), by drug and batch.
        </Text>
      </PageHeader>
      <StockTabs current="Stock" store={store} onStore={setStore} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setQ(typed.trim());
        }}
      >
        <Group align="flex-end">
          <TextInput label="Search by drug name or code" name="stock-search" autoComplete="off" spellCheck={false} w={320} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} />
          <Button type="submit" variant="default">
            Search
          </Button>
        </Group>
      </form>
      {stock.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {stock.isError && !stock.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{stock.error?.code === "count_open" ? "A count of this store is in progress, so its stock is hidden until the count is submitted." : describeError(stock.error).message}</Text>
            <Button size="xs" onClick={() => stock.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {stock.isSuccess && items.length === 0 && (
        <Alert color="gray" role="status">
          No drug matches.
        </Alert>
      )}
      {items.length > 0 && (
        <Table withTableBorder aria-label="Stock">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Drug</Table.Th>
              <Table.Th ta="right">On hand</Table.Th>
              <Table.Th>Batches (expiry, on hand, MRP per pack of pack size)</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((i) => (
              <Table.Tr key={i.item.id}>
                <Table.Td>
                  <Text fw={600} size="sm">
                    {drugTitle(i.item)}{" "}
                    {scheduleWords(i.item.schedule) && (
                      <Badge variant="light" color="red" size="sm" tt="none">
                        {scheduleWords(i.item.schedule)}
                      </Badge>
                    )}
                  </Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {i.item.code}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">{i.onHand}</Table.Td>
                <Table.Td>
                  {i.batches.length === 0 && (
                    <Text size="sm" c="dimmed">
                      No stock
                    </Text>
                  )}
                  {i.batches.map((b) => (
                    <Text key={b.batchNo} size="sm">
                      {b.batchNo}: expires {formatDay(b.expiryDate)}, {b.onHand} on hand, <Money paise={b.mrpPackPaise} /> per pack of {b.packSize}
                    </Text>
                  ))}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
