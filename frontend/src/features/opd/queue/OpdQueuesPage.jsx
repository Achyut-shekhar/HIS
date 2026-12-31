// OPD queues (front office, GET /opd/queues): today, one row per doctor:
// how many wait, are with the doctor, and are finished, and the longest
// current wait, and today's booked and checked-in appointments (slice 18).
// Read again every 15 seconds. No patient is named here.
import { Alert, Anchor, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { QUEUE_POLL_MS, useLeftOpenVisits, useOpdQueues } from "../opd.queries.js";
import { waitWords } from "../words.js";

const POLL_SECONDS = QUEUE_POLL_MS / 1000;
const sum = (rows, field) => rows.reduce((n, r) => n + (Number.isSafeInteger(r[field]) ? r[field] : 0), 0);

export function OpdQueuesPage() {
  const queues = useOpdQueues();
  const rows = queues.data?.doctors ?? [];
  // A line to Visits left open when earlier days have visits still open (its own read: a failure just leaves the line out).
  const leftOpen = useLeftOpenVisits();
  const hasLeftOpen = (leftOpen.data?.pages[0]?.visits?.length ?? 0) > 0;
  return (
    <Stack maw={1100}>
      <PageHeader title="OPD queues">
        <Text size="sm" c="dimmed">
          {queues.data?.serviceDate ? `Today, ${formatDay(queues.data.serviceDate)}. ` : ""}Every doctor with a visit today. The list updates every{" "}
          {POLL_SECONDS} seconds.
        </Text>
      </PageHeader>
      {hasLeftOpen && (
        <Alert color="orange" role="status">
          Visits from earlier days are still open.{" "}
          <Anchor component={Link} to="/opd/left-open">
            Open Visits left open
          </Anchor>
        </Alert>
      )}
      {queues.error && !queues.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(queues.error).message}</Text>
            <Button size="xs" onClick={() => queues.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {queues.isPending && !queues.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {queues.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No OPD visit with a token today yet.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="OPD queues">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th ta="right">Waiting</Table.Th>
              <Table.Th ta="right">With the doctor</Table.Th>
              <Table.Th ta="right">Finished</Table.Th>
              <Table.Th ta="right">Longest wait now</Table.Th>
              <Table.Th ta="right">Appointments booked</Table.Th>
              <Table.Th ta="right">Appointments checked in</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={`${r.doctor.staffId}-${r.department?.id ?? ""}`}>
                <Table.Td fw={600}>{r.doctor.fullName}</Table.Td>
                <Table.Td>{r.department?.name}</Table.Td>
                <Table.Td ta="right">{r.waiting}</Table.Td>
                <Table.Td ta="right">{r.inConsultation}</Table.Td>
                <Table.Td ta="right">{r.completed}</Table.Td>
                <Table.Td ta="right">{r.longestWaitMinutes === null || r.longestWaitMinutes === undefined ? "-" : waitWords(r.longestWaitMinutes)}</Table.Td>
                <Table.Td ta="right">{r.appointmentsBooked ?? 0}</Table.Td>
                <Table.Td ta="right">{r.appointmentsCheckedIn ?? 0}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
          <Table.Tfoot>
            <Table.Tr>
              <Table.Th colSpan={2}>All doctors</Table.Th>
              <Table.Th ta="right">{sum(rows, "waiting")}</Table.Th>
              <Table.Th ta="right">{sum(rows, "inConsultation")}</Table.Th>
              <Table.Th ta="right">{sum(rows, "completed")}</Table.Th>
              <Table.Th />
              <Table.Th ta="right">{sum(rows, "appointmentsBooked")}</Table.Th>
              <Table.Th ta="right">{sum(rows, "appointmentsCheckedIn")}</Table.Th>
            </Table.Tr>
          </Table.Tfoot>
        </Table>
      )}
    </Stack>
  );
}
