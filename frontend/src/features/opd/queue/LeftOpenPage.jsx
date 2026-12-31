// Visits left open (front office, GET /opd/visits/left-open): visits of earlier
// days still REGISTERED, WAITING or IN_CONSULTATION, oldest day first. A visit
// whose patient was never seen is closed with Close as not seen (needs
// opd.visit.close); one with the doctor shows "Doctor to finish". No clinical
// data is shown. The list is read afresh each time the screen opens.
import { useState } from "react";
import { Alert, Anchor, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useLeftOpenVisits } from "../opd.queries.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { visitStatusWords } from "../words.js";
import { CloseNotSeenDialog } from "../visits/CloseNotSeenDialog.jsx";

export function LeftOpenPage() {
  const { can } = useAuth();
  const query = useLeftOpenVisits();
  const [closing, setClosing] = useState(null);
  const rows = query.data?.pages.flatMap((p) => p.visits) ?? [];
  const mayClose = can(OPD_PERMISSIONS.visitClose, { hospitalWide: true });
  return (
    <Stack maw={1200}>
      <PageHeader title="Visits left open">
        <Text size="sm" c="dimmed">
          Visits from earlier days that were not finished. Close a visit whose patient was never seen as not seen; a consultation still with the doctor is finished by the doctor.
        </Text>
      </PageHeader>
      {query.error && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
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
          No visits were left open.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Visits left open">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Day</Table.Th>
              <Table.Th>Token</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Fee paid</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((v) => {
              const unseen = v.status === "REGISTERED" || v.status === "WAITING";
              return (
                <Table.Tr key={v.id}>
                  <Table.Td>
                    <Anchor component={Link} to={`/opd/visits/${v.id}`} aria-label={`Open the visit of ${formatDay(v.serviceDate)} to ${v.doctor?.fullName}`}>
                      {formatDay(v.serviceDate)}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>{v.tokenNo ?? "-"}</Table.Td>
                  <Table.Td>
                    <Text fw={600} size="sm">
                      {v.patient?.fullName}
                    </Text>
                    <Text ff="monospace" size="xs" c="dimmed">
                      {formatUhid(v.patient?.uhid)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{v.doctor?.fullName}</Table.Td>
                  <Table.Td>{v.department?.name}</Table.Td>
                  <Table.Td>{visitStatusWords(v.status)}</Table.Td>
                  <Table.Td>{v.feePaid ? "Yes" : "No"}</Table.Td>
                  <Table.Td ta="right">
                    {unseen && mayClose && (
                      <Button size="xs" variant="default" color="red" aria-label={`Close as not seen: visit of ${formatDay(v.serviceDate)} to ${v.doctor?.fullName}`} onClick={() => setClosing(v)}>
                        Close as not seen
                      </Button>
                    )}
                    {v.status === "IN_CONSULTATION" && <Text size="sm">Doctor to finish</Text>}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      )}
      {query.hasNextPage && (
        <Group>
          <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
      {closing && <CloseNotSeenDialog visit={closing} opened onClose={() => setClosing(null)} onRefused={() => query.refetch()} />}
    </Stack>
  );
}
