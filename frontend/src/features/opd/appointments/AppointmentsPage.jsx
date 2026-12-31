// Appointments (front office, GET /opd/appointments/day): choose a date, a
// department and a doctor to see the slot grid: each slot with its places,
// the taken ones (who, status, source, reminder) and Book on a free place. The
// search box finds appointments by appointment number, UHID or phone (one POST;
// nothing typed goes in the address).
//
// - Book opens the booking dialog (BookDialog). A booking started from
//   Follow-ups or Referrals arrives as router state { booking: { patient:
//   { id, uhid, fullName }, source, sourceEncounterId, referralId,
//   departmentId, doctorStaffId, date } } (ids and a date only): the pickers
//   are filled in and the dialog opens with the patient and source fixed.
// - A slot whose end has passed cannot be booked. Phone numbers are not on
//   this page except in search results.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, NativeSelect, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link, useLocation } from "react-router";
import { horizonEnd, withinHorizon } from "@his/shared/appointment-rules";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { isUuid } from "../../../shared/ids.js";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useDepartmentOptions, useOpdDepartments } from "../opd.queries.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { BookDialog } from "./BookDialog.jsx";
import { useAppointmentDay, useSearchAppointments } from "./appointments.queries.js";
import { AppointmentBadges, AppointmentRowsTable, timeRange, uhidText, WhoName } from "./parts.jsx";
import { listRefusalText, reminderOutcomeWords, searchRefusalText, sourceWords } from "./words.js";

const choose = (label) => [{ value: "", label }];

/** The booking Follow-ups or Referrals passed along (router state), checked, or null. */
export function bookingFrom(state) {
  const b = state?.booking;
  if (!b || !["FOLLOW_UP", "REFERRAL"].includes(b.source) || !isUuid(b.patient?.id)) return null;
  return {
    patient: { id: b.patient.id, uhid: String(b.patient.uhid ?? ""), fullName: String(b.patient.fullName ?? "") },
    source: b.source,
    sourceEncounterId: isUuid(b.sourceEncounterId) ? b.sourceEncounterId : null,
    referralId: isUuid(b.referralId) ? b.referralId : null,
    departmentId: isUuid(b.departmentId) ? b.departmentId : "",
    doctorStaffId: isUuid(b.doctorStaffId) ? b.doctorStaffId : "",
    date: isDateOnly(b.date) ? b.date : null,
  };
}

function SearchBox() {
  const search = useSearchAppointments();
  const [text, setText] = useState("");
  const [found, setFound] = useState(null); // { q, rows, nextCursor }: the pages read so far
  function run() {
    const q = text.trim();
    if (!q || search.isPending) return;
    search.mutate({ q }, { onSuccess: (a) => setFound({ q, rows: a.appointments, nextCursor: a.nextCursor ?? null }) });
  }
  function showMore() {
    if (!found?.nextCursor || search.isPending) return;
    search.mutate(
      { q: found.q, cursor: found.nextCursor },
      { onSuccess: (a) => setFound((f) => ({ q: f.q, rows: [...f.rows, ...a.appointments], nextCursor: a.nextCursor ?? null })) },
    );
  }
  const rows = found?.rows ?? [];
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Group align="flex-end" wrap="nowrap">
          <TextInput
            label="Find an appointment"
            description="By appointment number, UHID or phone"
            style={{ flex: 1 }}
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                run();
              }
            }}
          />
          <Button variant="light" loading={search.isPending} onClick={run}>
            Search appointments
          </Button>
        </Group>
        {search.error && (
          <Alert color="red" role="alert">
            {searchRefusalText(search.error)}
          </Alert>
        )}
        {found && rows.length === 0 && (
          <Text c="dimmed" role="status">
            No appointment found from the last 30 days to the next 30.
          </Text>
        )}
        {rows.length > 0 && <AppointmentRowsTable rows={rows} label="Appointments found" showPhone />}
        {found?.nextCursor && (
          <Group>
            <Button variant="default" loading={search.isPending} onClick={showMore}>
              Show more
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}

function SeatLine({ seat }) {
  return (
    <Group gap={6} wrap="wrap">
      <Anchor component={Link} to={`/opd/appointments/${seat.appointmentId}`} ff="monospace" size="sm">
        {seat.appointmentNo}
      </Anchor>
      <Text size="sm">
        <WhoName patient={seat.patient} caller={seat.caller} />
        {seat.patient && <Text span ff="monospace"> {uhidText(seat.patient)}</Text>}
      </Text>
      <AppointmentBadges status={seat.status} dayState={seat.dayState} toRebook={seat.toRebook} />
      <Badge variant="outline" color="gray" size="sm">
        {sourceWords(seat.source)}
      </Badge>
      {seat.reminderOutcome && (
        <Badge variant="outline" color="gray" size="sm">
          Called: {reminderOutcomeWords(seat.reminderOutcome)}
        </Badge>
      )}
    </Group>
  );
}

export function AppointmentsPage() {
  const { can } = useAuth();
  const location = useLocation();
  const [booking] = useState(() => bookingFrom(location.state));
  const [date, setDate] = useState(() => booking?.date ?? hospitalDate());
  const [departmentId, setDepartmentId] = useState(() => booking?.departmentId ?? "");
  const [doctorStaffId, setDoctorStaffId] = useState(() => booking?.doctorStaffId ?? "");
  const [dialog, setDialog] = useState(null); // the slot being booked
  const departments = useOpdDepartments();
  const options = useDepartmentOptions(departmentId || null);
  const today = hospitalDate();
  const validDate = isDateOnly(date);
  const day = useAppointmentDay({ date: validDate ? date : null, departmentId, doctorStaffId });
  const mayBook = can(OPD_PERMISSIONS.appointmentBook, { hospitalWide: true });
  const mayFindPatient = can("patients.patient.read", { hospitalWide: true });
  const mayRemind = mayBook;
  // A doctor of several departments: only the chosen department's slots.
  const slots = (day.data?.slots ?? []).filter((s) => !departmentId || !s.department?.id || s.department.id === departmentId);
  const beyondHorizon = validDate && !withinHorizon(date, today);

  const departmentData = [...choose("Choose a department"), ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))];
  const doctorData = [...choose("All doctors of the department"), ...(options.data?.doctors ?? []).map((d) => ({ value: d.staffId, label: d.fullName }))];

  return (
    <Stack maw={1100}>
      <PageHeader title="Appointments">
        <Text size="sm" c="dimmed">
          Choose a date, a department and a doctor to see the day's slots, then Book on a free place.
        </Text>
      </PageHeader>
      <Group>
        {mayRemind && (
          <Button component={Link} to="/opd/appointments/reminders" variant="light">
            Reminder calls
          </Button>
        )}
        <Button component={Link} to="/opd/appointments/to-rebook" variant="light">
          To rebook
        </Button>
      </Group>
      <SearchBox />
      {booking && (
        <Alert color="blue" role="status">
          Booking for {booking.patient.fullName} as {sourceWords(booking.source)}: choose the date and slot below.
        </Alert>
      )}
      <Group align="flex-end">
        <TextInput type="date" label="Date" name="date" max={horizonEnd(today)} value={date} error={validDate ? null : "Choose a date"} onChange={(e) => setDate(e.currentTarget.value)} />
        <Button variant="default" onClick={() => setDate(hospitalDate())}>
          Today
        </Button>
        <NativeSelect
          label="Department"
          name="departmentId"
          data={departmentData}
          value={departmentId}
          onChange={(e) => {
            setDepartmentId(e.currentTarget.value);
            setDoctorStaffId("");
          }}
        />
        <NativeSelect
          label="Doctor"
          name="doctorStaffId"
          data={doctorData}
          value={doctorStaffId}
          disabled={!departmentId}
          onChange={(e) => setDoctorStaffId(e.currentTarget.value)}
        />
      </Group>
      {departments.error && (
        <Alert color="red" role="alert">
          {listRefusalText(departments.error)}
        </Alert>
      )}
      {!departmentId && !doctorStaffId && (
        <Text c="dimmed" role="status">
          Choose a department to see its slots.
        </Text>
      )}
      {day.error && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{listRefusalText(day.error)}</Text>
            <Button size="xs" onClick={() => day.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {validDate && (departmentId || doctorStaffId) && day.isPending && !day.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {day.data && slots.length === 0 && (
        <Text c="dimmed" role="status">
          No doctor offers slots on {formatDay(day.data.date ?? date)}: there is no session, or the doctor is unavailable.
        </Text>
      )}
      {slots.length > 0 && (
        <Table striped aria-label="Slots">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>Time</Table.Th>
              <Table.Th>Places</Table.Th>
              <Table.Th>Booked</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {slots.map((s) => {
              const free = Math.max(0, s.capacity - s.seats.length);
              return (
                <Table.Tr key={`${s.doctor.staffId}-${s.start}`}>
                  <Table.Td>
                    {s.doctor.fullName}
                    <Text size="xs" c="dimmed">
                      {s.department?.name}
                    </Text>
                  </Table.Td>
                  <Table.Td ff="monospace">{timeRange(s.start, s.end)}</Table.Td>
                  <Table.Td>
                    {beyondHorizon ? (
                      <Text size="sm" c="dimmed">
                        More than 30 days ahead
                      </Text>
                    ) : !s.bookable ? (
                      <Text size="sm" c="dimmed">
                        Slot has passed
                      </Text>
                    ) : free === 0 ? (
                      <Badge color="red" variant="light">
                        Full
                      </Badge>
                    ) : (
                      <Text size="sm">
                        {free} of {s.capacity} free
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Stack gap={4}>
                      {s.seats.map((seat) => (
                        <SeatLine key={seat.appointmentId} seat={seat} />
                      ))}
                    </Stack>
                  </Table.Td>
                  <Table.Td>
                    {mayBook && s.bookable && !beyondHorizon && free > 0 && (
                      <Button
                        size="compact-sm"
                        aria-label={`Book ${s.doctor.fullName} at ${s.start}`}
                        onClick={() => setDialog({ doctor: s.doctor, department: s.department, date: day.data.date ?? date, start: s.start })}
                      >
                        Book
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      )}
      {dialog && (
        <BookDialog
          key={`${dialog.doctor.staffId}-${dialog.date}-${dialog.start}`}
          slot={dialog}
          prefill={booking}
          mayFindPatient={mayFindPatient}
          onClose={() => setDialog(null)}
        />
      )}
    </Stack>
  );
}
