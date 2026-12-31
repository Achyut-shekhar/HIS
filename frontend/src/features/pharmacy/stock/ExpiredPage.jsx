// Expired (/pharmacy/expired): batches past their expiry date that still hold stock, in every store or the one chosen (GET /pharmacy/expired?storeCode=).
// "Write off expired" proposes ONE stock adjustment (reason Expired) for every expired batch with stock in the chosen store; a second person decides it
// in Approvals, within their limit, and only then does the stock leave. It is offered for one store at a time, to holders of the count grant of that
// store; the server answers 409 when nothing is expired or a write-off for the store already waits.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { writeOffExpiredRequest } from "@his/shared/contracts/stores";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { useAuth } from "../../platform/auth/index.js";
import { useExpired, useWriteOffExpired } from "../pharmacy.queries.js";
import { StockTabs, useStoreChoice } from "./StockTabs.jsx";

const WRITE_OFF_WORDS = Object.freeze({
  no_adjustment_needed: "There is no expired stock in this store to write off.",
  approval_pending_for_store: "An adjustment for this store already waits for approval.",
});

const COUNT_OPEN_WORDS = "A count of this store is in progress, so its stock is hidden until the count is submitted.";

export function ExpiredPage() {
  const { can } = useAuth();
  const [store, setStore] = useStoreChoice();
  // A counter without the stock grant sees one store at a time (their unit's); the server answers 403 without a store and 404 for another unit's.
  const counterOnly = !can("pharmacy.stock.read", { hospitalWide: true });
  const q = useExpired(store, { enabled: !counterOnly || store !== "" });
  const writeOff = useWriteOffExpired();
  const attempt = useAttemptKey();
  const [sent, setSent] = useState(null);
  const rows = q.data?.rows ?? [];
  const waiting = (q.data?.writeOffWaiting ?? []).find((w) => w.storeCode === store);
  const mayWriteOff = can("pharmacy.count.do") && store !== "" && rows.length > 0 && !waiting && !sent;
  const send = () => {
    const parsed = writeOffExpiredRequest.safeParse({ storeCode: store });
    if (parsed.success) writeOff.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: (answer) => { attempt.renew(); setSent(answer); } });
  };
  return (
    <Stack maw={1000}>
      <PageHeader title="Expired">
        <Text size="sm" c="dimmed">
          Batches past their expiry date that still hold stock. An expired batch is never dispensed or issued; write it off to take it out of the books.
        </Text>
      </PageHeader>
      <StockTabs current="Expired" store={store} onStore={setStore} withAll={!counterOnly} onlyExpired={counterOnly} />
      {counterOnly && store === "" && (
        <Alert color="gray" role="status">
          Choose your store to see its expired stock.
        </Alert>
      )}
      {q.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {q.isError && !q.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{q.error?.code === "count_open" ? COUNT_OPEN_WORDS : describeError(q.error).message}</Text>
            <Button size="xs" onClick={() => q.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {q.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No expired batch holds stock.
        </Alert>
      )}
      {waiting && (
        <Alert color="blue" role="status">
          A write-off for this store waits for approval.{" "}
          <Anchor component={Link} to={`/approvals/${waiting.approvalRequestId}`}>
            Open the request
          </Anchor>
        </Alert>
      )}
      {sent && (
        <Alert color="green" role="status" title="Sent for approval">
          Write-off {sent.adjustment.number} of <Money paise={sent.adjustment.valuePaise} /> was sent for approval.{" "}
          <Anchor component={Link} to={`/approvals/${sent.approvalRequest.id}`}>
            Open the request
          </Anchor>
        </Alert>
      )}
      {rows.length > 0 && (
        <>
          <Table withTableBorder aria-label="Expired stock">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Store</Table.Th>
                <Table.Th>Item</Table.Th>
                <Table.Th>Batch</Table.Th>
                <Table.Th>Expired on</Table.Th>
                <Table.Th ta="right">On hand</Table.Th>
                <Table.Th ta="right">Value</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={`${r.store.id}-${r.batchId}`}>
                  <Table.Td>{r.store.name}</Table.Td>
                  <Table.Td>
                    {r.item.name}
                    {r.item.essential && (
                      <Badge ml={6} variant="light" color="green" tt="none">
                        Essential
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td ff="monospace">{r.batchNo}</Table.Td>
                  <Table.Td>{formatDay(r.expiryDate)}</Table.Td>
                  <Table.Td ta="right">{r.onHand}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={r.valuePaise} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Text size="sm">
            Total value: <Money paise={q.data.totalValuePaise} fw={700} />
          </Text>
        </>
      )}
      {writeOff.isError && (
        <Alert color="red" role="alert">
          {WRITE_OFF_WORDS[writeOff.error?.code] ?? describeError(writeOff.error).message}
        </Alert>
      )}
      {can("pharmacy.count.do") && rows.length > 0 && store === "" && (
        <Text size="sm" c="dimmed">
          Choose one store to write off its expired stock.
        </Text>
      )}
      {mayWriteOff && (
        <Button w="fit-content" color="red" loading={writeOff.isPending} onClick={send}>
          Write off expired
        </Button>
      )}
    </Stack>
  );
}
