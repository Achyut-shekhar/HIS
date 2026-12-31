// The Schedule H1 register and the narcotic register (/pharmacy/registers/h1
// and /pharmacy/registers/narcotic): one row per dispensed line, written when
// the dispense is handed over (GET /pharmacy/registers/h1|narcotic?from=&to=).
// Insert-only: nothing here edits a row. Today by default; choose a range.
import { useState } from "react";
import { Alert, Button, Center, Group, Loader, Stack, Table, Text, TextInput } from "@mantine/core";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { drugTitle } from "../../opd/index.js";
import { useRegister } from "../pharmacy.queries.js";

/** kind: "h1" or "narcotic"; title: the register's name. */
function Register({ kind, title, intro }) {
  const [from, setFrom] = useState(() => hospitalDate());
  const [to, setTo] = useState(() => hospitalDate());
  const valid = isDateOnly(from) && isDateOnly(to) && from <= to;
  const q = useRegister(kind, from, to, { enabled: valid });
  const rows = q.data?.rows ?? [];
  return (
    <Stack maw={1100}>
      <PageHeader title={title}>
        <Text size="sm" c="dimmed">
          {intro}
        </Text>
      </PageHeader>
      <Group align="flex-start">
        <TextInput type="date" label="From" name="from" w={200} value={from} error={isDateOnly(from) ? null : "Choose a date"} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput
          type="date"
          label="To"
          name="to"
          w={200}
          value={to}
          error={isDateOnly(to) ? (from > to ? "Not before the From date" : null) : "Choose a date"}
          onChange={(e) => setTo(e.currentTarget.value)}
        />
      </Group>
      {valid && q.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {q.isError && !q.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(q.error).message}</Text>
            <Button size="xs" onClick={() => q.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {valid && q.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No entry in these dates.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label={title}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Date</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Prescriber</Table.Th>
              <Table.Th>Drug</Table.Th>
              <Table.Th>Batch</Table.Th>
              <Table.Th ta="right">Quantity</Table.Th>
              <Table.Th>Dispensed by</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r, i) => (
              <Table.Tr key={`${r.at}-${r.batchNo}-${i}`} td={r.cancelled ? "line-through" : undefined}>
                <Table.Td>
                  {formatInstant(r.at)}
                  {r.cancelled && (
                    <Text size="xs" c="red" td="none">
                      Cancelled{r.cancelledAt ? ` ${formatInstant(r.cancelledAt)}` : ""}
                      {r.cancelReason ? `: ${r.cancelReason}` : ""}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{r.patient.fullName}</Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(r.patient.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{r.prescriber.fullName}</Text>
                  <Text size="xs" c="dimmed">
                    Reg. {r.prescriber.registrationNo}
                  </Text>
                </Table.Td>
                <Table.Td>{drugTitle(r.item)}</Table.Td>
                <Table.Td ff="monospace">{r.batchNo}</Table.Td>
                <Table.Td ta="right">{r.quantity}</Table.Td>
                <Table.Td>{r.dispensedBy}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}

export const H1RegisterPage = () => <Register kind="h1" title="H1 register" intro="Every Schedule H1 medicine handed over, with the patient, the prescriber and the batch." />;
export const NarcoticRegisterPage = () => (
  <Register kind="narcotic" title="Narcotic register" intro="Every NDPS and Schedule X medicine handed over, with the patient, the prescriber and the batch." />
);
