// Doctor schedules (OPD, GET /opd/schedules): each doctor's weekly sessions
// (weekday, times, slot length, patients per slot, the days it applies) and
// the days or hours a doctor is not available.
//
// - Anyone holding opd.schedule.read sees the lists (front office and the
//   medical superintendent read only).
// - The OPD coordinator (opd.schedule.manage) can add a session, end a session
//   from a date, add unavailability and withdraw it. Ending a session and
//   adding unavailability first show how many booked appointments will need
//   rebooking (they are not cancelled: the front office finds them under To
//   rebook).
// - The department and doctor pickers narrow the lists on screen; they are
//   made from the sessions and unavailability read, so a reader needs no
//   other permission.
import { useState } from "react";
import { Alert, Button, Card, Center, Group, Loader, Modal, NativeSelect, Stack, Table, Text, Title } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { AddSessionDialog, AddUnavailableDialog, EndSessionDialog } from "./SessionDialogs.jsx";
import { useSchedules, useWithdrawUnavailable } from "./schedules.queries.js";
import { placesWords, scheduleRefusalText, weekdayWords } from "./words.js";

const choose = (label) => [{ value: "", label }];
const unique = (rows) => [...new Map(rows.map((r) => [r.value, r])).values()].sort((a, b) => a.label.localeCompare(b.label));

function WithdrawDialog({ row, onClose }) {
  const withdraw = useWithdrawUnavailable(row.id);
  return (
    <Modal opened onClose={onClose} title="Withdraw unavailability" closeOnClickOutside={false}>
      <Stack>
        <Text size="sm">
          {row.doctor.fullName}, {formatDay(row.date)}: {row.from ? `${row.from} to ${row.to}` : "the whole day"}. The doctor offers these slots again.
        </Text>
        {withdraw.error && (
          <Alert color="red" role="alert">
            {scheduleRefusalText(withdraw.error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="subtle" color="gray" disabled={withdraw.isPending} onClick={onClose}>
            Keep it
          </Button>
          <Button loading={withdraw.isPending} onClick={() => withdraw.mutate({ version: row.version }, { onSuccess: onClose })}>
            Withdraw
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export function SchedulesPage() {
  const { can } = useAuth();
  const mayManage = can(OPD_PERMISSIONS.scheduleManage, { hospitalWide: true });
  const query = useSchedules();
  const [departmentId, setDepartmentId] = useState("");
  const [doctorStaffId, setDoctorStaffId] = useState("");
  const [dialog, setDialog] = useState(null); // { kind: "add-session" | "add-unavailable" | "end" | "withdraw", row? }

  const allSessions = query.data?.sessions ?? [];
  const allUnavailable = query.data?.unavailable ?? [];
  const departments = unique(allSessions.map((s) => ({ value: s.department.id, label: s.department.name })));
  // An unavailability row names no department, so a department choice lists only the doctors of its sessions.
  const doctorRows = departmentId ? allSessions.filter((s) => s.department.id === departmentId) : [...allSessions, ...allUnavailable];
  const doctors = unique(doctorRows.map((r) => ({ value: r.doctor.staffId, label: r.doctor.fullName })));
  const sessions = allSessions.filter((s) => (!departmentId || s.department.id === departmentId) && (!doctorStaffId || s.doctor.staffId === doctorStaffId));
  const inDepartment = new Set(doctors.map((d) => d.value));
  const unavailable = allUnavailable.filter((u) => (!departmentId || inDepartment.has(u.doctor.staffId)) && (!doctorStaffId || u.doctor.staffId === doctorStaffId));
  const close = () => setDialog(null);

  return (
    <Stack maw={1100}>
      <PageHeader title="Doctor schedules">
        <Text size="sm" c="dimmed">
          Each doctor's weekly sessions and the days a doctor is not available. Appointments are booked in the slots these give.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect
          label="Department"
          name="departmentId"
          data={[...choose("All departments"), ...departments]}
          value={departmentId}
          onChange={(e) => {
            setDepartmentId(e.currentTarget.value);
            setDoctorStaffId("");
          }}
        />
        <NativeSelect label="Doctor" name="doctorStaffId" data={[...choose("All doctors"), ...doctors]} value={doctorStaffId} onChange={(e) => setDoctorStaffId(e.currentTarget.value)} />
        {mayManage && (
          <>
            <Button onClick={() => setDialog({ kind: "add-session" })}>Add a session</Button>
            <Button variant="light" onClick={() => setDialog({ kind: "add-unavailable" })}>
              Add unavailability
            </Button>
          </>
        )}
      </Group>
      {query.error && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{scheduleRefusalText(query.error)}</Text>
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
      {query.data && (
        <>
          <Card withBorder>
            <Stack gap="xs">
              <Title order={3} size="h4">
                Sessions
              </Title>
              {sessions.length === 0 ? (
                <Text c="dimmed" size="sm" role="status">
                  No session in force or planned.
                </Text>
              ) : (
                <Table striped aria-label="Sessions">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Doctor</Table.Th>
                      <Table.Th>Day</Table.Th>
                      <Table.Th>Time</Table.Th>
                      <Table.Th>Slots</Table.Th>
                      <Table.Th>From</Table.Th>
                      <Table.Th>Until</Table.Th>
                      {mayManage && <Table.Th aria-label="Actions" />}
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {sessions.map((s) => (
                      <Table.Tr key={s.id}>
                        <Table.Td>
                          {s.doctor.fullName}
                          <Text size="xs" c="dimmed">
                            {s.department.name}
                          </Text>
                        </Table.Td>
                        <Table.Td>{weekdayWords(s.weekday)}</Table.Td>
                        <Table.Td ff="monospace">
                          {s.start} to {s.end}
                        </Table.Td>
                        <Table.Td>
                          {s.slotCount} of {s.slotMinutes} minutes
                          <Text size="xs" c="dimmed">
                            {placesWords(s.perSlot)}
                          </Text>
                        </Table.Td>
                        <Table.Td>{formatDay(s.validFrom)}</Table.Td>
                        <Table.Td>{s.validTo ? formatDay(s.validTo) : "No end date"}</Table.Td>
                        {mayManage && (
                          <Table.Td>
                            {s.validTo === null && (
                            <Button size="compact-sm" variant="light" color="red" aria-label={`End session of ${s.doctor.fullName} on ${weekdayWords(s.weekday)} at ${s.start}`} onClick={() => setDialog({ kind: "end", row: s })}>
                              End session
                            </Button>
                            )}
                          </Table.Td>
                        )}
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Stack>
          </Card>
          <Card withBorder>
            <Stack gap="xs">
              <Title order={3} size="h4">
                Not available
              </Title>
              {unavailable.length === 0 ? (
                <Text c="dimmed" size="sm" role="status">
                  No doctor is marked unavailable.
                </Text>
              ) : (
                <Table striped aria-label="Not available">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Doctor</Table.Th>
                      <Table.Th>Date</Table.Th>
                      <Table.Th>Time</Table.Th>
                      <Table.Th>Reason</Table.Th>
                      {mayManage && <Table.Th aria-label="Actions" />}
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {unavailable.map((u) => (
                      <Table.Tr key={u.id}>
                        <Table.Td>{u.doctor.fullName}</Table.Td>
                        <Table.Td>{formatDay(u.date)}</Table.Td>
                        <Table.Td ff="monospace">{u.from ? `${u.from} to ${u.to}` : "Whole day"}</Table.Td>
                        <Table.Td>{u.reason}</Table.Td>
                        {mayManage && (
                          <Table.Td>
                            <Button size="compact-sm" variant="light" aria-label={`Withdraw unavailability of ${u.doctor.fullName} on ${formatDay(u.date)}`} onClick={() => setDialog({ kind: "withdraw", row: u })}>
                              Withdraw
                            </Button>
                          </Table.Td>
                        )}
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Stack>
          </Card>
        </>
      )}
      {dialog?.kind === "add-session" && <AddSessionDialog onClose={close} />}
      {dialog?.kind === "add-unavailable" && <AddUnavailableDialog onClose={close} />}
      {dialog?.kind === "end" && <EndSessionDialog key={dialog.row.id} session={dialog.row} onClose={close} />}
      {dialog?.kind === "withdraw" && <WithdrawDialog key={dialog.row.id} row={dialog.row} onClose={close} />}
    </Stack>
  );
}
