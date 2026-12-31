// The OT schedule (Inpatient care 8; GET /ot/schedule?date=): a day, one table per theatre, each booking with its patient,
// procedure, surgeon, anaesthetist, status and the two ticks (pre-anaesthetic check, consent). Doctors see their department's
// bookings, the others the hospital's or their unit's. No price is shown.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { Link } from "react-router";
import { formatDay, formatTime } from "../../shared/when.js";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { StatusBadge } from "./BookingDetails.jsx";
import { hospitalToday } from "./ot-forms.js";
import { useOtSchedule } from "./ot.queries.js";
import { anaesthesiaWords, otRefusalText, sideWords } from "./words.js";

const shift = (date, days) => {
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
};
const Tick = ({ on, label }) => (
  <Badge color={on ? "green" : "gray"} variant="light" tt="none" aria-label={`${label}: ${on ? "done" : "waiting"}`}>
    {on ? "Yes" : "No"}
  </Badge>
);

function TheatreTable({ theatre }) {
  return (
    <Card withBorder aria-label={`Theatre ${theatre.name}`}>
      <Stack gap="xs">
        <Title order={3} size="h4">
          {theatre.name} ({theatre.code})
        </Title>
        {theatre.bookings.length === 0 ? (
          <Text size="sm" c="dimmed">
            Nothing is booked in this theatre on this day.
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={900}>
            <Table aria-label={`Bookings in ${theatre.name}`}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Time</Table.Th>
                  <Table.Th>Patient</Table.Th>
                  <Table.Th>Procedure</Table.Th>
                  <Table.Th>Surgeon</Table.Th>
                  <Table.Th>Anaesthetist</Table.Th>
                  <Table.Th>Status</Table.Th>
                  <Table.Th>Check</Table.Th>
                  <Table.Th>Consent</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {theatre.bookings.map((b) => (
                  <Table.Tr key={b.id}>
                    <Table.Td>
                      {formatTime(b.startAt)} to {formatTime(b.endAt)}
                      <Text size="xs" c="dimmed">
                        {b.durationMin} minutes
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {b.patient.fullName}
                      <Text size="xs" c="dimmed">
                        {b.patient.ageText}, {b.ipNo}, {b.wardName ?? "no bed"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Button component={Link} to={`/ot/bookings/${encodeURIComponent(b.id)}`} variant="subtle" size="compact-sm" aria-label={`Open the booking of ${b.patient.fullName}`}>
                        {b.procedureName}
                      </Button>
                      <Text size="xs" c="dimmed">
                        {b.procedureText}, {sideWords(b.side)}
                      </Text>
                    </Table.Td>
                    <Table.Td>{b.surgeon.fullName}</Table.Td>
                    <Table.Td>
                      {b.anaesthetist ? b.anaesthetist.fullName : "Not chosen"}
                      {b.plannedAnaesthesia && (
                        <Text size="xs" c="dimmed">
                          {anaesthesiaWords(b.plannedAnaesthesia)}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <StatusBadge status={b.status} />
                    </Table.Td>
                    <Table.Td>
                      <Tick on={b.pacTick} label="Pre-anaesthetic check" />
                    </Table.Td>
                    <Table.Td>
                      <Tick on={b.consentTick} label="Procedure consent" />
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>
    </Card>
  );
}

export function OtSchedulePage() {
  const [date, setDate] = useState(() => hospitalToday());
  const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(new Date(`${date}T00:00:00Z`).getTime());
  const query = useOtSchedule(real ? date : "");
  return (
    <Stack maw={1200}>
      <PageHeader title="OT schedule" />
      <Group align="flex-end">
        <Button variant="default" disabled={!real} onClick={() => setDate(shift(date, -1))}>
          Previous day
        </Button>
        <TextInput label="Date" type="date" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
        <Button variant="default" disabled={!real} onClick={() => setDate(shift(date, 1))}>
          Next day
        </Button>
        <Button variant="subtle" onClick={() => setDate(hospitalToday())}>
          Today
        </Button>
      </Group>
      {!real ? (
        <Alert color="gray" role="status">
          Choose a date.
        </Alert>
      ) : query.error ? (
        <Alert color="red" role="alert">
          <Stack gap="xs">
            <Text size="sm">{otRefusalText(query.error)}</Text>
            <Group>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Stack>
        </Alert>
      ) : !query.data ? (
        <Text size="sm">Loading...</Text>
      ) : (
        <Stack aria-label={`Operations on ${formatDay(query.data.date)}`}>
          <Text size="sm" c="dimmed">
            {formatDay(query.data.date)}. Cancelled bookings are not listed.
          </Text>
          {query.data.theatres.length === 0 ? (
            <Alert color="gray" role="status">
              No theatre is set up for you to see.
            </Alert>
          ) : (
            query.data.theatres.map((t) => <TheatreTable key={t.id} theatre={t} />)
          )}
        </Stack>
      )}
    </Stack>
  );
}
