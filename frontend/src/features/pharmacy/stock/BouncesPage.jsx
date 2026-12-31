// Bounces (/pharmacy/bounces): the prescription lines bounced on one day, with
// the reason and the prescriber (GET /pharmacy/bounces?date=). Today by default
// (the hospital's date); change the date to look at another day.
import { useState } from "react";
import { Alert, Button, Center, Group, Loader, Stack, Table, Text, TextInput } from "@mantine/core";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatTime } from "../../../shared/when.js";
import { drugTitle } from "../../opd/index.js";
import { useBounces } from "../pharmacy.queries.js";
import { bounceReasonWords } from "../words.js";

export function BouncesPage() {
  const [date, setDate] = useState(() => hospitalDate());
  const valid = isDateOnly(date);
  const q = useBounces(date, { enabled: valid });
  const rows = q.data?.bounces ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader title="Bounces">
        <Text size="sm" c="dimmed">
          Prescription lines the pharmacy could not dispense, with the reason and the prescriber.
        </Text>
      </PageHeader>
      <TextInput type="date" label="Date" name="date" w={200} value={date} error={valid ? null : "Choose a date"} onChange={(e) => setDate(e.currentTarget.value)} />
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
          No line was bounced on this day.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Bounces">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Time</Table.Th>
              <Table.Th>Drug</Table.Th>
              <Table.Th>Reason</Table.Th>
              <Table.Th>Prescriber</Table.Th>
              <Table.Th>Patient</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((b, i) => (
              <Table.Tr key={`${b.at}-${b.item.code}-${i}`}>
                <Table.Td>{formatTime(b.at)}</Table.Td>
                <Table.Td>{drugTitle(b.item)}</Table.Td>
                <Table.Td>
                  {bounceReasonWords(b.reason)}
                  {b.note && (
                    <Text size="xs" c="dimmed">
                      {b.note}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{b.prescriber?.fullName}</Table.Td>
                <Table.Td ff="monospace">{formatUhid(b.patient.uhid)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
