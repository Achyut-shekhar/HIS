// Outstanding claims (/billing/insurance/outstanding; E5): the money payers still owe, by payer, in ageing buckets counted in days from the gate pass
// (0-30, 31-60, 61-90, 91-180, over 180), with totals, and the claims behind them, oldest first. Amounts are whole paise through the money helpers.
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useOutstanding } from "./insurance.queries.js";
import { insuranceWords } from "./words.js";

export function OutstandingPage() {
  const query = useOutstanding();
  const data = query.data;
  const buckets = data?.buckets ?? [];
  const claims = [...(data?.claims ?? [])].sort((a, b) => b.ageingDays - a.ageingDays);
  return (
    <Stack maw={1300}>
      <PageHeader title="Outstanding claims">
        <Text size="sm" c="dimmed">
          What the payers still owe, counted in days from the gate pass.{data ? ` As of ${formatDay(data.today)}.` : ""}
        </Text>
      </PageHeader>
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{insuranceWords(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {data && data.totals.count === 0 && (
        <Text c="dimmed" role="status">
          No claim has money outstanding.
        </Text>
      )}
      {data && data.totals.count > 0 && (
        <>
          <Table striped aria-label="Outstanding by payer">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Payer</Table.Th>
                {buckets.map((b) => (
                  <Table.Th key={b.code} ta="right">
                    {b.label}
                  </Table.Th>
                ))}
                <Table.Th ta="right">Total</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.payers.map((p) => (
                <Table.Tr key={p.priceListId}>
                  <Table.Td>{p.payerName}</Table.Td>
                  {buckets.map((b) => (
                    <Table.Td key={b.code} ta="right">
                      <Cell cell={p.byBucket[b.code]} />
                    </Table.Td>
                  ))}
                  <Table.Td ta="right">
                    <Cell cell={p} bold />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
            <Table.Tfoot>
              <Table.Tr>
                <Table.Th>Total</Table.Th>
                {buckets.map((b) => (
                  <Table.Th key={b.code} ta="right">
                    <Cell cell={data.totals.byBucket[b.code]} />
                  </Table.Th>
                ))}
                <Table.Th ta="right">
                  <Cell cell={data.totals} bold />
                </Table.Th>
              </Table.Tr>
            </Table.Tfoot>
          </Table>
          <Title order={3} size="h4">
            The claims
          </Title>
          <Table striped highlightOnHover aria-label="Outstanding claims">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>IP number</Table.Th>
                <Table.Th>Patient</Table.Th>
                <Table.Th>Payer</Table.Th>
                <Table.Th>Gate pass</Table.Th>
                <Table.Th>Age</Table.Th>
                <Table.Th ta="right">Credit</Table.Th>
                <Table.Th ta="right">Outstanding</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {claims.map((c) => (
                <Table.Tr key={c.caseId}>
                  <Table.Td ff="monospace">{c.ipNo}</Table.Td>
                  <Table.Td>
                    <Anchor component={Link} to={`/billing/insurance/${c.caseId}`} aria-label={`Open the claim of ${c.patientName}`}>
                      {c.patientName}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>{c.payerName}</Table.Td>
                  <Table.Td>{formatDay(c.gatePassDate)}</Table.Td>
                  <Table.Td>
                    {c.ageingDays} {c.ageingDays === 1 ? "day" : "days"}{" "}
                    <Badge size="xs" variant="light" color={c.ageingDays > 90 ? "red" : c.ageingDays > 30 ? "orange" : "gray"}>
                      {buckets.find((b) => b.code === c.bucket)?.label ?? c.bucket}
                    </Badge>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Money paise={c.creditPaise} />
                  </Table.Td>
                  <Table.Td ta="right">
                    <Money paise={c.outstandingPaise} fw={600} />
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

function Cell({ cell, bold = false }) {
  if (!cell || cell.count === 0) return <Text span c="dimmed">-</Text>;
  return (
    <>
      <Money paise={cell.amountPaise} fw={bold ? 700 : undefined} />
      <Text size="xs" c="dimmed">
        {cell.count} {cell.count === 1 ? "claim" : "claims"}
      </Text>
    </>
  );
}
