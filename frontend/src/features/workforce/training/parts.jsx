// Small pieces the training screens share (slice 31, training builder): the due-status badge, the session-status badge, the person finder (a POST search),
// the due and certificate tables used by the staff page's Training card and My training, and the datetime helpers. Plain text only: nothing typed goes in
// an address.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Group, Stack, Table, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { Link } from "react-router";
import { daysLeftLabel } from "@his/shared/training-rules";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { sessionStatusWords, trainingStatusWords, attendanceStateWords, trainingResultWords, workforceRefusalText } from "../words.js";
import { QueryState, personText } from "../leave/parts.jsx";
import { usePeopleSearch } from "./training.queries.js";

export { QueryState, personText };

const DUE_COLOR = { CURRENT: "green", EXPIRING: "yellow", EXPIRED: "red", DUE: "orange" };
const SESSION_COLOR = { SCHEDULED: "blue", HELD: "green", CANCELLED: "gray" };

export function DueBadge({ status }) {
  return (
    <Badge color={DUE_COLOR[status] ?? "gray"} variant="light">
      {trainingStatusWords(status)}
    </Badge>
  );
}

export function SessionBadge({ status }) {
  return (
    <Badge color={SESSION_COLOR[status] ?? "gray"} variant="light">
      {sessionStatusWords(status)}
    </Badge>
  );
}

/** A person's name and employee number, linking to their training page (by id only; the screen is for everyone with hr.training.read). */
export function PersonLink({ staff }) {
  return (
    <Anchor component={Link} to={`/workforce/training/people/${staff.id}`} size="sm">
      {personText(staff)}
    </Anchor>
  );
}

/** "Valid until 14 Mar 2027 (Expires in 25 days)" for a due row or completion; "Never expires" when there is no date. */
export function validityText(validUntil, daysLeft = null) {
  if (!validUntil) return "Never expires";
  const left = daysLeft !== null && daysLeft !== undefined && daysLeft >= 0 && daysLeft <= 30 ? ` (${daysLeftLabel(daysLeft)})` : "";
  return `Valid until ${formatDay(validUntil)}${left}`;
}

/** "22 Dec 2026, 10:00 to 12:00" (hospital time). */
export function sessionWhen(s) {
  const start = formatInstant(s.startsAt);
  const end = formatInstant(s.endsAt);
  return start.slice(0, start.indexOf(",")) === end.slice(0, end.indexOf(",")) ? `${start} to ${end.slice(end.indexOf(",") + 2)}` : `${start} to ${end}`;
}

/** The mandatory courses of one person with their status (a Training card and My training). */
export function DueTable({ due, label = "Mandatory courses" }) {
  if (due.length === 0) {
    return (
      <Text size="sm" c="dimmed" role="status">
        No mandatory course for this person.
      </Text>
    );
  }
  return (
    <Table withTableBorder aria-label={label}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Course</Table.Th>
          <Table.Th>Status</Table.Th>
          <Table.Th>Last done</Table.Th>
          <Table.Th>Validity</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {due.map((d) => (
          <Table.Tr key={d.course.id}>
            <Table.Td>{d.course.name}</Table.Td>
            <Table.Td>
              <DueBadge status={d.status} />
            </Table.Td>
            <Table.Td>{d.completedOn ? formatDay(d.completedOn) : "Never"}</Table.Td>
            <Table.Td>{d.completedOn ? validityText(d.validUntil, d.daysLeft) : "-"}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/** The sessions a person is booked on or attended (a Training card and My training). */
export function BookedSessionsTable({ sessions }) {
  if (sessions.length === 0) {
    return (
      <Text size="sm" c="dimmed" role="status">
        No booked sessions.
      </Text>
    );
  }
  return (
    <Table withTableBorder aria-label="Booked sessions">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Course</Table.Th>
          <Table.Th>When</Table.Th>
          <Table.Th>Place</Table.Th>
          <Table.Th>Session</Table.Th>
          <Table.Th>Attendance</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {sessions.map((s) => (
          <Table.Tr key={s.session.id}>
            <Table.Td>{s.session.course.name}</Table.Td>
            <Table.Td>{sessionWhen(s.session)}</Table.Td>
            <Table.Td>{s.session.place}</Table.Td>
            <Table.Td>
              <SessionBadge status={s.session.status} />
            </Table.Td>
            <Table.Td>
              {attendanceStateWords(s.attendance)}
              {s.result ? `, ${trainingResultWords(s.result).toLowerCase()}` : ""}
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/**
 * The person finder: type 2 or more characters of the employee number or name (sent in the body of a POST), then Choose on a person. `courseId` adds each
 * person's due status for that course. `taken` ids are not offered. onChoose(person).
 */
export function PersonFinder({ courseId = "", taken = [], onChoose, label = "Find the person", chosenLabel = "Choose" }) {
  const [typed, setTyped] = useState("");
  const [q] = useDebouncedValue(typed, 250);
  const found = usePeopleSearch({ q, courseId });
  const people = (found.data?.staff ?? []).filter((p) => !taken.includes(p.id));
  return (
    <Stack gap="xs">
      <TextInput label={label} description="Type at least 2 characters of the employee number or name" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} w={360} />
      <QueryState query={found} what="people" />
      {found.isSuccess && people.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No one matches.
        </Text>
      )}
      {people.map((p) => (
        <Group key={p.id} justify="space-between" wrap="nowrap">
          <Text size="sm">
            {personText(p)}
            {p.designation ? `, ${p.designation}` : ""}
          </Text>
          <Group gap="xs" wrap="nowrap">
            {courseId && p.dueStatus && <DueBadge status={p.dueStatus} />}
            <Button size="xs" variant="light" aria-label={`${chosenLabel} ${p.fullName}`} onClick={() => onChoose(p)}>
              {chosenLabel}
            </Button>
          </Group>
        </Group>
      ))}
    </Stack>
  );
}

/** A refusal in plain words, for a mutation. */
export function MutationError({ mutation }) {
  if (!mutation.isError) return null;
  return (
    <Alert color="red" role="alert">
      {workforceRefusalText(mutation.error)}
    </Alert>
  );
}

/** A datetime-local value in hospital time from an ISO instant ("2026-12-23T10:00"). */
export const localFromInstant = (iso) => new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);

/** The first and last hospital date of a month "YYYY-MM". */
export function monthRange(month) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}
/** The month before or after "YYYY-MM". */
export const shiftMonth = (month, by) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthLabel = (month) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
