// Referrals (front office, GET /opd/referrals?status=OPEN): patients a doctor
// referred to another department who have no visit there yet. Start visit
// opens New OPD visit with the department (and doctor) filled in; the visit
// made there is linked to the referral, which then drops off this list.
// No reason is shown: front office does not see clinical detail.
// Appointments (slice 18): Book opens Appointments with the booking started
// (router state: ids only; source Referral); a referral that already has a live
// appointment shows it ("Booked 10:30 on 21 Dec 2026", opens it) instead.
import { Alert, Anchor, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { useReferrals } from "./outcome.queries.js";
import { listRefusalText } from "./outcome-words.js";

export function ReferralsPage() {
  const { can } = useAuth();
  const query = useReferrals();
  const rows = query.data?.referrals ?? [];
  const mayBook = can(OPD_PERMISSIONS.appointmentBook, { hospitalWide: true }) && can(OPD_PERMISSIONS.appointmentRead, { hospitalWide: true });
  const mayStart = can(OPD_PERMISSIONS.visitCreate, { hospitalWide: true }) && can("patients.patient.read", { hospitalWide: true });
  return (
    <Stack maw={1100}>
      <PageHeader title="Referrals">
        <Text size="sm" c="dimmed">
          Patients referred to another department who have not had a visit there yet.
        </Text>
      </PageHeader>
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
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No open referral.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Open referrals">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Patient</Table.Th>
              <Table.Th>UHID</Table.Th>
              <Table.Th>Referred to</Table.Th>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>Referred by</Table.Th>
              <Table.Th>Referred on</Table.Th>
              <Table.Th>Appointment</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td fw={600}>
                  {mayStart ? (
                    <Anchor component={Link} to={`/patients/${r.patient.id}`}>
                      {r.patient.fullName}
                    </Anchor>
                  ) : (
                    r.patient.fullName
                  )}
                </Table.Td>
                <Table.Td ff="monospace">{formatUhid(r.patient.uhid)}</Table.Td>
                <Table.Td>{r.toDepartment?.name}</Table.Td>
                <Table.Td>{r.toDoctor?.fullName ?? "Any doctor"}</Table.Td>
                <Table.Td>{r.fromDoctor?.fullName}</Table.Td>
                <Table.Td>{formatDay(r.referredOn)}</Table.Td>
                <Table.Td>
                  {r.appointment ? (
                    <Anchor component={Link} to={`/opd/appointments/${r.appointment.id}`} size="sm">
                      Booked {r.appointment.slotStart} on {formatDay(r.appointment.date)}
                    </Anchor>
                  ) : (
                    mayBook && (
                      <Button
                        size="compact-sm"
                        variant="light"
                        component={Link}
                        to="/opd/appointments"
                        state={{
                          booking: {
                            patient: { id: r.patient.id, uhid: r.patient.uhid, fullName: r.patient.fullName },
                            source: "REFERRAL",
                            referralId: r.id,
                            departmentId: r.toDepartment?.id ?? null,
                            doctorStaffId: r.toDoctor?.staffId ?? null,
                            date: null,
                          },
                        }}
                        aria-label={`Book an appointment for ${r.patient.fullName}`}
                      >
                        Book
                      </Button>
                    )
                  )}
                </Table.Td>
                <Table.Td ta="right">
                  {mayStart && (
                    <Button
                      size="xs"
                      component={Link}
                      to={`/patients/${r.patient.id}/visits/new`}
                      state={{ referral: { id: r.id, departmentId: r.toDepartment?.id, doctorStaffId: r.toDoctor?.staffId ?? null } }}
                      aria-label={`Start visit for ${r.patient.fullName}`}
                    >
                      Start visit
                    </Button>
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
