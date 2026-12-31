// Bed operations (admission desk and medical superintendent; GET /inpatient/operations/board): occupancy by ward
// (occupied of available beds, blocked beds excluded), beds to clean and cleaning with their waiting time, today's
// turnaround (vacated to ready: average and longest), admission requests waiting for a bed, transfers waiting and
// reservations about to expire. Read again every 30 seconds. No money is on this screen.
import { Alert, Button, Card, Center, Group, Loader, SimpleGrid, Stack, Table, Text, Title } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { OPERATIONS_POLL_MS, useOperationsBoard } from "../inpatient.queries.js";
import { bedStateWords, readRefusalText, transferStatusWords, urgencyWords, waitingWords, wardTypeWords } from "../words.js";

function Section({ title, empty, children, isEmpty }) {
  return (
    <Card withBorder aria-label={title}>
      <Stack gap="xs">
        <Title order={3} size="h4">
          {title}
        </Title>
        {isEmpty ? (
          <Text size="sm" c="dimmed">
            {empty}
          </Text>
        ) : (
          children
        )}
      </Stack>
    </Card>
  );
}

export function OperationsPage() {
  const query = useOperationsBoard();
  const b = query.data;
  return (
    <Stack maw={1300}>
      <PageHeader title="Bed operations">
        <Text size="sm" c="dimmed">
          How full each ward is, what is waiting for a bed and how fast beds are turned round. The board updates every {OPERATIONS_POLL_MS / 1000} seconds.
        </Text>
      </PageHeader>
      {query.error && !b && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{readRefusalText(query.error)}</Text>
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
      {b && (
        <>
          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            <Section title="Occupancy" isEmpty={b.wards.length === 0} empty="There are no wards.">
              <Table aria-label="Occupancy by ward">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Ward</Table.Th>
                    <Table.Th ta="right">Occupied</Table.Th>
                    <Table.Th ta="right">Available</Table.Th>
                    <Table.Th ta="right">Blocked</Table.Th>
                    <Table.Th ta="right">Occupancy</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {b.wards.map((w) => (
                    <Table.Tr key={w.unitId}>
                      <Table.Td>{w.name}</Table.Td>
                      <Table.Td ta="right">{w.occupied}</Table.Td>
                      <Table.Td ta="right">{w.available}</Table.Td>
                      <Table.Td ta="right">{w.blocked}</Table.Td>
                      <Table.Td ta="right">{w.occupancyPercent === null ? "-" : `${w.occupancyPercent}%`}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Section>
            <Section title="Turnaround today" isEmpty={b.turnaround.count === 0} empty="No bed was made ready today yet.">
              <Text size="sm">Beds made ready: {b.turnaround.count}</Text>
              <Text size="sm">Average time from vacated to ready: {waitingWords(b.turnaround.averageMinutes)}</Text>
              <Text size="sm">Longest: {waitingWords(b.turnaround.longestMinutes)}</Text>
            </Section>
            <Section title="Beds to clean" isEmpty={b.toClean.length === 0} empty="No bed needs cleaning.">
              <Table aria-label="Beds waiting to be cleaned">
                <Table.Tbody>
                  {b.toClean.map((x) => (
                    <Table.Tr key={x.id}>
                      <Table.Td>{x.code}</Table.Td>
                      <Table.Td>{x.unitName}</Table.Td>
                      <Table.Td>{bedStateWords(x.state)}</Table.Td>
                      <Table.Td ta="right">{waitingWords(x.waitingMinutes)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Section>
            <Section title="Waiting for a bed" isEmpty={b.waitingForBed.length === 0} empty="No admission request is waiting.">
              <Table aria-label="Admission requests waiting for a bed">
                <Table.Tbody>
                  {b.waitingForBed.map((x) => (
                    <Table.Tr key={x.admissionRequestId}>
                      <Table.Td>{x.patient.fullName}</Table.Td>
                      <Table.Td>{wardTypeWords(x.wardType)}</Table.Td>
                      <Table.Td>{urgencyWords(x.urgency)}</Table.Td>
                      <Table.Td ta="right">{waitingWords(x.waitingMinutes)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Section>
            <Section title="Transfers waiting" isEmpty={b.transfersWaiting.length === 0} empty="No transfer is waiting.">
              <Table aria-label="Transfers waiting">
                <Table.Tbody>
                  {b.transfersWaiting.map((t) => (
                    <Table.Tr key={t.id}>
                      <Table.Td>{t.patient.fullName}</Table.Td>
                      <Table.Td>{wardTypeWords(t.requestedWardType)}</Table.Td>
                      <Table.Td>{transferStatusWords(t.status)}</Table.Td>
                      <Table.Td ta="right">{waitingWords(t.waitingMinutes)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Section>
            <Section title="Reservations about to expire" isEmpty={b.expiringReservations.length === 0} empty="No reservation is about to expire.">
              <Table aria-label="Reservations about to expire">
                <Table.Tbody>
                  {b.expiringReservations.map((r) => (
                    <Table.Tr key={r.reservationId}>
                      <Table.Td>{r.bed.code}</Table.Td>
                      <Table.Td>{r.bed.unitName}</Table.Td>
                      <Table.Td>{formatInstant(r.expiresAt)}</Table.Td>
                      <Table.Td ta="right">{r.expired || r.minutesLeft <= 0 ? "expired" : `${r.minutesLeft} min left`}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Section>
          </SimpleGrid>
          <Text size="xs" c="dimmed">
            Read {formatInstant(b.now)}.
          </Text>
        </>
      )}
    </Stack>
  );
}
