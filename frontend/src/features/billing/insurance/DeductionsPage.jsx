// Deductions by reason (/billing/insurance/deductions; E5): for a month (YYYY-MM), what payers deducted, grouped by reason and by payer, with counts and
// amounts, so a recurring reason can be fixed at the source. The month is the one typed amount-free input; it is the only thing in the request.
import { useState } from "react";
import { Alert, Button, Center, Group, Loader, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { monthText } from "@his/shared/contracts/insurance";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { hospitalDateText } from "./times.js";
import { useDeductions } from "./insurance.queries.js";
import { insuranceWords } from "./words.js";

export function DeductionsPage() {
  const [typed, setTyped] = useState(() => hospitalDateText().slice(0, 7));
  const [month, setMonth] = useState(typed);
  const [problem, setProblem] = useState(null);
  const query = useDeductions(month);
  const data = query.data;
  function show(e) {
    e.preventDefault();
    const parsed = monthText.safeParse(typed.trim());
    if (!parsed.success) return setProblem(parsed.error.issues[0].message);
    setProblem(null);
    setMonth(parsed.data);
  }
  return (
    <Stack maw={1100}>
      <PageHeader title="Deductions by reason">
        <Text size="sm" c="dimmed">
          What the payers deducted in a month, by reason and by payer.
        </Text>
      </PageHeader>
      <form noValidate onSubmit={show}>
        <Group align="flex-end" gap="xs">
          <TextInput type="month" label="Month" name="month" value={typed} onChange={(e) => setTyped(e.currentTarget.value)} error={problem} w={200} />
          <Button type="submit" variant="default">
            Show
          </Button>
        </Group>
      </form>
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
      {data && data.rows.length === 0 && (
        <Text c="dimmed" role="status">
          No deduction was recorded in {data.month}.
        </Text>
      )}
      {data && data.rows.length > 0 && (
        <>
          <Title order={3} size="h4">
            By reason
          </Title>
          <Table striped aria-label="Deductions by reason">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Reason</Table.Th>
                <Table.Th ta="right">Deductions</Table.Th>
                <Table.Th ta="right">Amount</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.byReason.map((r) => (
                <Table.Tr key={r.reason}>
                  <Table.Td>{r.label}</Table.Td>
                  <Table.Td ta="right">{r.count}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={r.amountPaise} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
            <Table.Tfoot>
              <Table.Tr>
                <Table.Th>Total</Table.Th>
                <Table.Th ta="right">{data.totals.count}</Table.Th>
                <Table.Th ta="right">
                  <Money paise={data.totals.amountPaise} />
                </Table.Th>
              </Table.Tr>
            </Table.Tfoot>
          </Table>
          <Title order={3} size="h4">
            By reason and payer
          </Title>
          <Table striped aria-label="Deductions by reason and payer">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Reason</Table.Th>
                <Table.Th>Payer</Table.Th>
                <Table.Th ta="right">Deductions</Table.Th>
                <Table.Th ta="right">Amount</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.rows.map((r) => (
                <Table.Tr key={`${r.reason}:${r.priceListId}`}>
                  <Table.Td>{r.label}</Table.Td>
                  <Table.Td>{r.payerName}</Table.Td>
                  <Table.Td ta="right">{r.count}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={r.amountPaise} />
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
