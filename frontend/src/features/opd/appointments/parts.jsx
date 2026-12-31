// Small pieces the appointment screens share: the status and day badges, the
// patient or caller of a row, a time range, and the table of appointment rows
// (search results, To rebook). Phones show only where the page says so.
import { Anchor, Badge, Group, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { formatUhid } from "@his/shared/uhid";
import { formatDay } from "../../../shared/when.js";
import { appointmentStatusWords, dayStateWords, sourceWords, TO_REBOOK_WORDS } from "./words.js";

const STATUS_COLOR = Object.freeze({ BOOKED: "blue", CHECKED_IN: "green", CANCELLED: "red" });

/** Status, "Did not come" (a booked appointment of an earlier day) and "To rebook" beside each other. */
export function AppointmentBadges({ status, dayState, toRebook, size = "sm" }) {
  const didNotCome = status === "BOOKED" && dayState === "DID_NOT_COME";
  return (
    <Group gap={6} wrap="wrap">
      <Badge color={STATUS_COLOR[status] ?? "gray"} variant="light" size={size}>
        {appointmentStatusWords(status)}
      </Badge>
      {didNotCome && (
        <Badge color="orange" variant="light" size={size}>
          {dayStateWords("DID_NOT_COME")}
        </Badge>
      )}
      {toRebook && (
        <Badge color="grape" variant="light" size={size}>
          {TO_REBOOK_WORDS}
        </Badge>
      )}
    </Group>
  );
}

/** The registered patient's name (a link to the record when `linkPatient`), or the caller's name with "not registered". */
export function WhoName({ patient, caller, linkPatient = false }) {
  if (patient) {
    return linkPatient ? (
      <Anchor component={Link} to={`/patients/${patient.id}`}>
        {patient.fullName}
      </Anchor>
    ) : (
      <Text span>{patient.fullName}</Text>
    );
  }
  return (
    <Text span>
      {caller?.name ?? ""}{" "}
      <Text span size="xs" c="dimmed">
        (not registered)
      </Text>
    </Text>
  );
}

export const uhidText = (patient) => (patient ? formatUhid(patient.uhid) : "");

/** "10:30" or "10:30 to 10:45". */
export const timeRange = (start, end) => (end ? `${start} to ${end}` : start);

/** A table of AppointmentRow ({ id, appointmentNo, status, date, slotStart, doctor, department, patient, caller, patientPhone, source, dayState, toRebook }). */
export function AppointmentRowsTable({ rows, label, showPhone = false }) {
  return (
    <Table striped highlightOnHover aria-label={label}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Appointment</Table.Th>
          <Table.Th>Date</Table.Th>
          <Table.Th>Time</Table.Th>
          <Table.Th>Patient or caller</Table.Th>
          <Table.Th>UHID</Table.Th>
          {showPhone && <Table.Th>Phone</Table.Th>}
          <Table.Th>Doctor</Table.Th>
          <Table.Th>Booked by</Table.Th>
          <Table.Th>Status</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.id}>
            <Table.Td>
              <Anchor component={Link} to={`/opd/appointments/${r.id}`} ff="monospace">
                {r.appointmentNo}
              </Anchor>
            </Table.Td>
            <Table.Td>{formatDay(r.date)}</Table.Td>
            <Table.Td>{r.slotStart}</Table.Td>
            <Table.Td fw={600}>
              <WhoName patient={r.patient} caller={r.caller} />
            </Table.Td>
            <Table.Td ff="monospace">{uhidText(r.patient)}</Table.Td>
            {showPhone && <Table.Td ff="monospace">{r.patientPhone ?? r.caller?.phone ?? ""}</Table.Td>}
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
  );
}
