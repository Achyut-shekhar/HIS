// Follow-ups (front office, GET /opd/follow-ups?date=): who is expected back on
// a date (today by default), for which department and doctor, and whether they
// already have a visit that day. Front office sees no clinical detail here.
// Appointments (slice 18): a row shows the live appointment the patient already
// has with that doctor ("Booked 10:30 on 21 Dec 2026", opens it), or Book,
// which opens Appointments with the booking started (router state: ids and a
// date only; source Follow-up, the visit that asked for it).
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { useFollowUps } from "./outcome.queries.js";
import { listRefusalText } from "./outcome-words.js";

export function FollowUpsPage() {
  const { can } = useAuth();
  const [date, setDate] = useState(() => hospitalDate());
  const valid = isDateOnly(date);
  const query = useFollowUps(valid ? date : null);
  const rows = query.data?.followUps ?? [];
  const mayOpenPatient = can("patients.patient.read", { hospitalWide: true });
  const mayBook = can(OPD_PERMISSIONS.appointmentBook, { hospitalWide: true }) && can(OPD_PERMISSIONS.appointmentRead, { hospitalWide: true });
  return (
    <Stack maw={1100}>
      <PageHeader title="Follow-ups">
        <Text size="sm" c="dimmed">
          Patients a doctor asked to come back on the date you choose.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput type="date" label="Date" name="date" value={date} error={valid ? null : "Choose a date"} onChange={(e) => setDate(e.currentTarget.value)} />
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
          No follow-up is due on {formatDay(query.data.date ?? date)}.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Follow-ups">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Patient</Table.Th>
              <Table.Th>UHID</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>Visit on this date</Table.Th>
              <Table.Th>Appointment</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.visitId}>
                <Table.Td fw={600}>
                  {mayOpenPatient ? (
                    <Anchor component={Link} to={`/patients/${r.patient.id}`}>
                      {r.patient.fullName}
                    </Anchor>
                  ) : (
                    r.patient.fullName
                  )}
                </Table.Td>
                <Table.Td ff="monospace">{formatUhid(r.patient.uhid)}</Table.Td>
                <Table.Td>{r.department?.name}</Table.Td>
                <Table.Td>{r.doctor?.fullName}</Table.Td>
                <Table.Td>
                  {r.hasVisitOnDate ? (
                    <Badge color="green" variant="light">
                      Has a visit
                    </Badge>
                  ) : (
                    <Text size="sm">No visit yet</Text>
                  )}
                </Table.Td>
                <Table.Td>
                  {r.appointment ? (
                    <Anchor component={Link} to={`/opd/appointments/${r.appointment.id}`} size="sm">
                      Booked {r.appointment.slotStart} on {formatDay(r.appointment.date)}
                    </Anchor>
                  ) : (
                    mayBook &&
                    !r.hasVisitOnDate && (
                      <Button
                        size="compact-sm"
                        variant="light"
                        component={Link}
                        to="/opd/appointments"
                        state={{
                          booking: {
                            patient: { id: r.patient.id, uhid: r.patient.uhid, fullName: r.patient.fullName },
                            source: "FOLLOW_UP",
                            sourceEncounterId: r.visitId,
                            departmentId: r.department?.id ?? null,
                            doctorStaffId: r.doctor?.staffId ?? null,
                            date: query.data?.date ?? date,
                          },
                        }}
                        aria-label={`Book an appointment for ${r.patient.fullName}`}
                      >
                        Book
                      </Button>
                    )
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
