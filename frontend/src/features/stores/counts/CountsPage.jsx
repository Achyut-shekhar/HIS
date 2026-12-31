// Stock counts (/stores/counts): start a count of a store (the main store, a pharmacy or the OT store; all items or one kind), and the list of counts,
// newest first. One count per store is open at a time: a second start is refused and links to the one in progress.
import { useState } from "react";
import { Alert, Anchor, Button, Card, Group, NativeSelect, Stack, Table, Text, Title } from "@mantine/core";
import { Link, useNavigate } from "react-router";
import { COUNT_ITEM_KINDS, COUNT_STATUSES, COUNTABLE_STORE_KINDS, startCountRequest } from "@his/shared/contracts/stores";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { useAuth } from "../../platform/auth/index.js";
import { STORES_PERMISSIONS } from "../permissions.js";
import { countStatusWords, storesRefusalText } from "../words.js";
import { LoadMore, personName, QueryState, StoreSelect } from "../stock/parts.jsx";
import { pagedRows, useCounts, useStartCount, useStoreDirectory } from "../stock/stock.queries.js";

const KIND_WORDS = { DRUG: "Drugs", CONSUMABLE: "Consumables", IMPLANT: "Implants" };
const KIND_OPTIONS = [{ value: "", label: "All items" }, ...COUNT_ITEM_KINDS.map((k) => ({ value: k, label: KIND_WORDS[k] }))];
const STATUS_OPTIONS = [{ value: "", label: "Every state" }, ...COUNT_STATUSES.map((s) => ({ value: s, label: countStatusWords(s) }))];

function StartCount({ stores }) {
  const navigate = useNavigate();
  const start = useStartCount();
  const attempt = useAttemptKey();
  const [storeCode, setStoreCode] = useState("");
  const [itemKind, setItemKind] = useState("");
  const [error, setError] = useState(null);
  const send = () => {
    const parsed = startCountRequest.safeParse({ storeCode, itemKind: itemKind === "" ? null : itemKind });
    if (!parsed.success) return setError("Choose the store to count");
    setError(null);
    start.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          navigate(`/stores/counts/${answer.count.id}`);
        },
      },
    );
  };
  const openId = start.error?.code === "count_open" ? start.error.problem?.countId : null;
  return (
    <Card withBorder aria-label="Start a count">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Start a count
        </Title>
        <Group align="flex-end">
          <StoreSelect label="Store" stores={stores} kinds={COUNTABLE_STORE_KINDS} value={storeCode} disabled={start.isPending} onChange={setStoreCode} />
          <NativeSelect label="Count" data={KIND_OPTIONS} value={itemKind} disabled={start.isPending} onChange={(e) => setItemKind(e.currentTarget.value)} />
          <Button loading={start.isPending} onClick={send}>
            Start the count
          </Button>
        </Group>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        {start.isError && (
          <Alert color="red" role="alert">
            {storesRefusalText(start.error)}{" "}
            {typeof openId === "string" && (
              <Anchor component={Link} to={`/stores/counts/${openId}`}>
                Open the count in progress
              </Anchor>
            )}
          </Alert>
        )}
      </Stack>
    </Card>
  );
}

export function CountsPage() {
  const { can } = useAuth();
  const stores = useStoreDirectory();
  const [status, setStatus] = useState("");
  const [storeCode, setStoreCode] = useState("");
  const q = useCounts({ status, storeCode });
  const rows = pagedRows(q, "counts");
  return (
    <Stack maw={1000}>
      <PageHeader title="Stock counts">
        <Text size="sm" c="dimmed">
          Count a store batch by batch. You enter what is on the shelf; the system quantity stays hidden until you submit.
        </Text>
      </PageHeader>
      {can(STORES_PERMISSIONS.countDo) && <StartCount stores={stores.data?.stores} />}
      <Group align="flex-end">
        <NativeSelect label="State" data={STATUS_OPTIONS} value={status} onChange={(e) => setStatus(e.currentTarget.value)} />
        <StoreSelect label="Store filter" withAll stores={stores.data?.stores} kinds={COUNTABLE_STORE_KINDS} value={storeCode} onChange={setStoreCode} />
      </Group>
      <QueryState query={q} what="the counts" />
      {q.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No count to show.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Counts">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Count</Table.Th>
              <Table.Th>Store</Table.Th>
              <Table.Th>Started</Table.Th>
              <Table.Th>By</Table.Th>
              <Table.Th ta="right">Counted</Table.Th>
              <Table.Th>State</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((c) => (
              <Table.Tr key={c.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/stores/counts/${c.id}`}>
                    {c.number}
                  </Anchor>
                </Table.Td>
                <Table.Td>{c.store?.name}</Table.Td>
                <Table.Td>{formatInstant(c.startedAt)}</Table.Td>
                <Table.Td>{personName(c.startedBy)}</Table.Td>
                <Table.Td ta="right">
                  {c.countedCount} of {c.lineCount}
                </Table.Td>
                <Table.Td>{countStatusWords(c.status)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <LoadMore query={q} />
    </Stack>
  );
}
