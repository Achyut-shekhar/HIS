// The Appointments card of a patient's page (added by the app: app/patient-sections.js):
// upcoming appointments and those of the last 90 days, newest first. Each opens
// the appointment. No phone number is shown.
import { Alert, Anchor, Button, Card, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { formatDay } from "../../../shared/when.js";
import { usePatientAppointments } from "./appointments.queries.js";
import { AppointmentBadges } from "./parts.jsx";
import { sourceWords } from "./words.js";

export function PatientAppointmentsCard({ patient }) {
  const query = usePatientAppointments(patient.id);
  const rows = query.data?.appointments ?? [];
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Title order={3} size="h4">
          Appointments
        </Title>
        {query.error && (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        )}
        {query.isPending && !query.error && <Loader size="sm" />}
        {query.isSuccess && rows.length === 0 && (
          <Text c="dimmed" size="sm">
            No appointment, upcoming or in the last 90 days.
          </Text>
        )}
        {rows.length > 0 && (
          <Table striped aria-label="Appointments">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Date</Table.Th>
                <Table.Th>Time</Table.Th>
                <Table.Th>Doctor</Table.Th>
                <Table.Th>Booked as</Table.Th>
                <Table.Th>Status</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>
                    <Anchor component={Link} to={`/opd/appointments/${r.id}`} aria-label={`Open appointment ${r.appointmentNo} of ${formatDay(r.date)}`}>
                      {formatDay(r.date)}
                    </Anchor>
                  </Table.Td>
                  <Table.Td ff="monospace">{r.slotStart}</Table.Td>
                  <Table.Td>
                    {r.doctor?.fullName}
                    <Text size="xs" c="dimmed">
                      {r.department?.name}
                    </Text>
                  </Table.Td>
                  <Table.Td>{sourceWords(r.source)}</Table.Td>
                  <Table.Td>
                    <AppointmentBadges status={r.status} dayState={r.dayState} toRebook={r.toRebook} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}
