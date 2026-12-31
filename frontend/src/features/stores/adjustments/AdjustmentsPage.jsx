// Adjustments (/stores/adjustments): the stock adjustments of counts, expired write-offs and transit losses, newest first: who proposed, who decided, the
// value, and the state. A request above the viewer's own limit is marked "Above your limit" (the medical superintendent decides it).
import { useState } from "react";
import { Alert, Anchor, Badge, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { ABOVE_YOUR_LIMIT_TEXT } from "@his/shared/billing-control-rules";
import { ADJUSTMENT_SOURCES, ADJUSTMENT_STATUSES } from "@his/shared/stores-rules";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { adjustmentSourceWords, adjustmentStatusWords } from "../words.js";
import { LoadMore, personName, QueryState, StoreSelect } from "../stock/parts.jsx";
import { pagedRows, useAdjustments, useStoreDirectory } from "../stock/stock.queries.js";

const SOURCE_OPTIONS = [{ value: "", label: "Every kind" }, ...ADJUSTMENT_SOURCES.map((s) => ({ value: s, label: adjustmentSourceWords(s) }))];
const STATUS_OPTIONS = [{ value: "", label: "Every state" }, ...ADJUSTMENT_STATUSES.map((s) => ({ value: s, label: adjustmentStatusWords(s) }))];

export function AdjustmentsPage() {
  const stores = useStoreDirectory();
  const [source, setSource] = useState("");
  const [status, setStatus] = useState("");
  const [storeCode, setStoreCode] = useState("");
  const q = useAdjustments({ source, status, storeCode });
  const rows = pagedRows(q, "adjustments");
  return (
    <Stack maw={1100}>
      <PageHeader title="Adjustments">
        <Text size="sm" c="dimmed">
          Changes to stock found by a count, expired stock written off, and units lost in transit. Each is decided by a second person, within their limit.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect label="Kind" data={SOURCE_OPTIONS} value={source} onChange={(e) => setSource(e.currentTarget.value)} />
        <NativeSelect label="State" data={STATUS_OPTIONS} value={status} onChange={(e) => setStatus(e.currentTarget.value)} />
        <StoreSelect label="Store" withAll stores={stores.data?.stores} value={storeCode} onChange={setStoreCode} />
      </Group>
      <QueryState query={q} what="the adjustments" />
      {q.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No adjustment to show.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Adjustments">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Adjustment</Table.Th>
              <Table.Th>Kind</Table.Th>
              <Table.Th>Store</Table.Th>
              <Table.Th ta="right">Value</Table.Th>
              <Table.Th>Proposed by</Table.Th>
              <Table.Th>Decided by</Table.Th>
              <Table.Th>State</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/stores/adjustments/${a.id}`}>
                    {a.number}
                  </Anchor>
                </Table.Td>
                <Table.Td>{adjustmentSourceWords(a.source)}</Table.Td>
                <Table.Td>{a.store?.name}</Table.Td>
                <Table.Td ta="right">
                  <Money paise={a.valuePaise} />
                </Table.Td>
                <Table.Td>
                  {personName(a.proposedBy)}
                  <Text size="xs" c="dimmed">
                    {formatInstant(a.proposedAt)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {a.decidedBy ? personName(a.decidedBy) : ""}
                  {a.decidedAt && (
                    <Text size="xs" c="dimmed">
                      {formatInstant(a.decidedAt)}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  {adjustmentStatusWords(a.status)}
                  {a.blockedBy === "above_your_limit" && (
                    <Badge ml={6} color="orange" variant="light" tt="none">
                      {ABOVE_YOUR_LIMIT_TEXT}
                    </Badge>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <LoadMore query={q} />
    </Stack>
  );
}
