// Pre-anaesthetic checks (Inpatient care 8; GET /ot/pac-queue): the anaesthetist's list of bookings that have no valid check
// that says fit, soonest operation first, each with why it is on the list. Record check opens the form.
import { Alert, Badge, Button, Group, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { formatInstant } from "../../shared/when.js";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { usePacQueue } from "./ot.queries.js";
import { anaesthesiaWords, otRefusalText, pacWhyWords, sideWords } from "./words.js";

export function PacQueuePage() {
  const query = usePacQueue();
  return (
    <Stack maw={1200}>
      <PageHeader title="Pre-anaesthetic checks" />
      <Text size="sm" c="dimmed">
        Operations booked without a valid pre-anaesthetic check that says fit, soonest first. A booking is confirmed only after the check and the procedure consent.
      </Text>
      {query.error ? (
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
      ) : query.data.rows.length === 0 ? (
        <Alert color="gray" role="status">
          No booking is waiting for a pre-anaesthetic check.
        </Alert>
      ) : (
        <Table.ScrollContainer minWidth={900}>
          <Table aria-label="Bookings waiting for a check">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Operation</Table.Th>
                <Table.Th>Patient</Table.Th>
                <Table.Th>Procedure</Table.Th>
                <Table.Th>Surgeon</Table.Th>
                <Table.Th>Planned anaesthesia</Table.Th>
                <Table.Th>Why it is here</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {query.data.rows.map((r) => (
                <Table.Tr key={r.bookingId}>
                  <Table.Td>
                    {formatInstant(r.startAt)}
                    <Text size="xs" c="dimmed">
                      {r.theatre.name}, {r.durationMin} minutes
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {r.patient.fullName}
                    <Text size="xs" c="dimmed">
                      {r.patient.ageText}, {r.ipNo}, {r.wardName ?? "no bed"}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {r.procedureText}
                    <Text size="xs" c="dimmed">
                      {sideWords(r.side)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{r.surgeon.fullName}</Table.Td>
                  <Table.Td>{anaesthesiaWords(r.plannedAnaesthesia)}</Table.Td>
                  <Table.Td>
                    <Badge color={r.why === "NO_CHECK" ? "orange" : "red"} variant="light" tt="none">
                      {pacWhyWords(r.why)}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Button component={Link} to={`/ot/pre-anaesthetic/${encodeURIComponent(r.bookingId)}`} size="xs" aria-label={`Record check for ${r.patient.fullName}`}>
                      Record check
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}
