// Reminder calls (front office, GET /opd/appointments/reminders?date=): the
// booked appointments of a day (tomorrow by default) with the number to call
// and what happened on the last call. A call's outcome is one of four buttons:
// Reached, No answer, Wrong number, Will not come. A later call overwrites the
// earlier one. This is the only list that shows a phone number besides search.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { hospitalDate, addDays, isDateOnly } from "@his/shared/dates";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatTime } from "../../../shared/when.js";
import { formatUhid } from "@his/shared/uhid";
import { checkReminder } from "./appointment-form.js";
import { useRecordReminder, useReminders } from "./appointments.queries.js";
import { appointmentRefusalText, listRefusalText, REMINDER_BUTTON_WORDS, reminderOutcomeWords } from "./words.js";
import { REMINDER_OUTCOMES } from "@his/shared/contracts/appointments";

function ReminderRow({ row }) {
  const record = useRecordReminder(row.id);
  function call(outcome) {
    const { body } = checkReminder({ outcome, version: row.version });
    if (body) record.mutate(body);
  }
  return (
    <Table.Tr>
      <Table.Td ff="monospace">{row.slotStart}</Table.Td>
      <Table.Td fw={600}>
        <Anchor component={Link} to={`/opd/appointments/${row.id}`}>
          {row.patientName}
        </Anchor>
        <Text size="xs" c="dimmed" ff="monospace">
          {row.uhid ? formatUhid(row.uhid) : "Not registered"}
        </Text>
      </Table.Td>
      <Table.Td ff="monospace">{row.phone}</Table.Td>
      <Table.Td>
        {row.doctor?.fullName}
        <Text size="xs" c="dimmed">
          {row.department?.name}
        </Text>
      </Table.Td>
      <Table.Td>
        {row.reminder ? (
          <Badge variant="light" color={row.reminder.outcome === "REACHED" ? "green" : "orange"}>
            {reminderOutcomeWords(row.reminder.outcome)}
            {row.reminder.remindedAt ? `, ${formatTime(row.reminder.remindedAt)}` : ""}
          </Badge>
        ) : (
          <Text size="sm" c="dimmed">
            Not called
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <Stack gap={4}>
          <Group gap={6} wrap="wrap">
            {REMINDER_OUTCOMES.map((o) => (
              <Button
                key={o}
                size="compact-sm"
                variant="light"
                color={o === "REACHED" ? "green" : o === "WILL_NOT_COME" ? "red" : "gray"}
                disabled={record.isPending}
                aria-label={`${REMINDER_BUTTON_WORDS[o]} for ${row.patientName} at ${row.slotStart}`}
                onClick={() => call(o)}
              >
                {REMINDER_BUTTON_WORDS[o]}
              </Button>
            ))}
          </Group>
          {record.error && (
            <Text size="xs" c="red.8" role="alert">
              {appointmentRefusalText(record.error)}
            </Text>
          )}
        </Stack>
      </Table.Td>
    </Table.Tr>
  );
}

export function RemindersPage() {
  const [date, setDate] = useState(null); // null: the server's default, tomorrow
  const valid = date === null || isDateOnly(date);
  const query = useReminders(valid ? date : "");
  const shownDate = date ?? query.data?.date ?? addDays(hospitalDate(), 1);
  const rows = query.data?.appointments ?? [];
  return (
    <Stack maw={1100}>
      <PageHeader title="Reminder calls" parents={[{ label: "Appointments", to: "/opd/appointments" }]}>
        <Text size="sm" c="dimmed">
          Booked appointments of the day, with the number to call. Record what happened on each call.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput type="date" label="Date" name="date" min={hospitalDate()} max={addDays(hospitalDate(), 30)} value={shownDate} error={valid ? null : "Choose a date"} onChange={(e) => setDate(e.currentTarget.value)} />
        <Button variant="default" onClick={() => setDate(addDays(hospitalDate(), 1))}>
          Tomorrow
        </Button>
        <Button variant="default" onClick={() => setDate(hospitalDate())}>
          Today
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
      {valid && query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No booked appointment on {formatDay(query.data.date)}.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped aria-label="Reminder calls">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Time</Table.Th>
              <Table.Th>Patient or caller</Table.Th>
              <Table.Th>Phone</Table.Th>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>Last call</Table.Th>
              <Table.Th>Outcome of this call</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <ReminderRow key={r.id} row={r} />
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
