// My appointments (doctor, GET /opd/appointments/mine): the signed-in doctor's
// own booked appointments, the next 7 days by default (from today), by date
// and time. The server returns only this doctor's; no phone number is shown.
// Any grant of opd.appointment.mine opens it.
import { useState } from "react";
import { Alert, Button, Center, Group, Loader, Stack, Table, Text, TextInput } from "@mantine/core";
import { mineQuery } from "@his/shared/contracts/appointments";
import { addDays, hospitalDate, isDateOnly } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useMyAppointments } from "./appointments.queries.js";
import { AppointmentBadges, WhoName } from "./parts.jsx";
import { listRefusalText, sourceWords } from "./words.js";

export function MyAppointmentsPage() {
  const [from, setFrom] = useState(() => hospitalDate());
  const [to, setTo] = useState(() => addDays(hospitalDate(), 6));
  const checked = isDateOnly(from) && isDateOnly(to) ? mineQuery.safeParse({ from, to }) : null;
  const rangeError = !isDateOnly(from) || !isDateOnly(to) ? "Choose both dates" : checked && !checked.success ? checked.error.issues[0].message : null;
  const query = useMyAppointments(rangeError ? { from: null, to: null } : { from, to });
  const rows = query.data?.appointments ?? [];
  return (
    <Stack maw={1100}>
      <PageHeader title="My appointments">
        <Text size="sm" c="dimmed">
          Patients booked with you. The next 7 days are shown; change the dates to look further (at most 31 days).
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput type="date" label="From" name="from" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput type="date" label="To" name="to" value={to} error={rangeError} onChange={(e) => setTo(e.currentTarget.value)} />
        <Button
          variant="default"
          onClick={() => {
            setFrom(hospitalDate());
            setTo(addDays(hospitalDate(), 6));
          }}
        >
          Next 7 days
        </Button>
      </Group>
      {query.error && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{listRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {!rangeError && query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No appointment booked with you from {formatDay(query.data.from ?? from)} to {formatDay(query.data.to ?? to)}.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="My appointments">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Date</Table.Th>
              <Table.Th>Time</Table.Th>
              <Table.Th>Patient or caller</Table.Th>
              <Table.Th>UHID</Table.Th>
              <Table.Th>Appointment</Table.Th>
              <Table.Th>Booked as</Table.Th>
              <Table.Th>Status</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>{formatDay(r.date)}</Table.Td>
                <Table.Td ff="monospace">{r.slotStart}</Table.Td>
                <Table.Td fw={600}>
                  <WhoName patient={r.patient} caller={r.caller} />
                </Table.Td>
                <Table.Td ff="monospace">{r.patient ? formatUhid(r.patient.uhid) : ""}</Table.Td>
                <Table.Td ff="monospace">{r.appointmentNo}</Table.Td>
                <Table.Td>{sourceWords(r.source)}</Table.Td>
                <Table.Td>
                  <AppointmentBadges status={r.status} dayState={r.dayState} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
