// Today's cases (Inpatient care 9; GET /ot/day?date=): the OT nurse's list of the day's confirmed, running and closed operations
// in the unit's theatres, soonest first. Check in opens the wristband scan; a running case opens its page. No price is shown.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { CHECKLIST_PHASE_LABELS } from "@his/shared/contracts/ot";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatDay, formatTime } from "../../shared/when.js";
import { StatusBadge } from "./BookingDetails.jsx";
import { CheckInDialog } from "./CheckInDialog.jsx";
import { hospitalToday } from "./ot-forms.js";
import { useDayList } from "./case.queries.js";
import { otRefusalText, sideWords } from "./words.js";

const shift = (date, days) => {
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
};

function checklistWords(c) {
  if (!c) return "Not started";
  if (c.next === null) return "All three phases done";
  return `Done: ${c.completed.length === 0 ? "none" : c.completed.map((p) => CHECKLIST_PHASE_LABELS[p]).join(", ")}. Next: ${CHECKLIST_PHASE_LABELS[c.next]}`;
}

export function TodaysCasesPage() {
  const [date, setDate] = useState(() => hospitalToday());
  const [checkIn, setCheckIn] = useState(null);
  const query = useDayList(date);
  const rows = query.data?.rows ?? [];
  const today = hospitalToday();
  return (
    <Stack maw={1200}>
      <PageHeader title="Today's cases" />
      <Group align="flex-end" gap="xs">
        <Button variant="default" size="xs" onClick={() => setDate(shift(date, -1))}>
          Previous day
        </Button>
        <TextInput label="Date" type="date" value={date} onChange={(e) => e.currentTarget.value && setDate(e.currentTarget.value)} />
        <Button variant="default" size="xs" onClick={() => setDate(shift(date, 1))}>
          Next day
        </Button>
        <Button variant="subtle" size="xs" disabled={date === today} onClick={() => setDate(today)}>
          Today
        </Button>
        <Text size="sm" c="dimmed">
          {formatDay(date)}
        </Text>
      </Group>
      {query.error && (
        <Alert color="red" role="alert">
          {otRefusalText(query.error)}
        </Alert>
      )}
      {query.data && rows.length === 0 && (
        <Alert color="gray" role="status">
          No confirmed operation is booked in your theatres on this day.
        </Alert>
      )}
      {rows.length > 0 && (
        <Card withBorder>
          <Table.ScrollContainer minWidth={1000}>
            <Table aria-label="Cases of the day">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Time</Table.Th>
                  <Table.Th>Theatre</Table.Th>
                  <Table.Th>Patient</Table.Th>
                  <Table.Th>Operation</Table.Th>
                  <Table.Th>Surgeon</Table.Th>
                  <Table.Th>Anaesthetist</Table.Th>
                  <Table.Th>Status</Table.Th>
                  <Table.Th>Checklist</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={r.bookingId}>
                    <Table.Td>
                      {formatTime(r.startAt)} to {formatTime(r.endAt)}
                    </Table.Td>
                    <Table.Td>{r.theatre.code}</Table.Td>
                    <Table.Td>
                      {r.patient.fullName}
                      <Text size="xs" c="dimmed">
                        {r.patient.uhid}, {r.wardName ?? "no ward"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {r.procedureText}
                      <Text size="xs" c="dimmed">
                        {sideWords(r.side)}
                      </Text>
                    </Table.Td>
                    <Table.Td>{r.surgeon.fullName}</Table.Td>
                    <Table.Td>{r.anaesthetist?.fullName ?? "Not named"}</Table.Td>
                    <Table.Td>
                      <StatusBadge status={r.status} />
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{checklistWords(r.checklist)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Group gap="xs" wrap="nowrap">
                        {r.canCheckIn && (
                          <Button size="xs" onClick={() => setCheckIn(r)} aria-label={`Check in ${r.patient.fullName}`}>
                            Check in
                          </Button>
                        )}
                        {r.status === "CONFIRMED" && !r.canCheckIn && (
                          <Badge variant="light" color="gray" tt="none">
                            Check-in opens at {formatTime(r.checkInOpensAt)}
                          </Badge>
                        )}
                        {r.caseId && (
                          <Button component={Link} to={`/ot/cases/${encodeURIComponent(r.caseId)}`} size="xs" variant="default" aria-label={`Open the case of ${r.patient.fullName}`}>
                            Open the case
                          </Button>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
      {checkIn && <CheckInDialog booking={checkIn} onClose={() => setCheckIn(null)} />}
    </Stack>
  );
}
