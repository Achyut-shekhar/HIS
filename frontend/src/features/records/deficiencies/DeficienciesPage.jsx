// Records to complete (/records/to-complete; E4): the ended stays of the signed-in clinician's department or unit (or, for the nursing
// superintendent, every ward) that still lack something the clinician or ward can fix, with the days since the end (Overdue in red) and each
// missing item, who owns it and where it can still be fixed. An item only medical records can accept as missing says so.
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { ACCEPT_ONLY_RECORDS_TEXT, ITEM_OWNER_LABELS } from "@his/shared/contracts/records";
import { Link } from "react-router";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { useAuth } from "../../platform/auth/index.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useDeficiencies } from "../charts/charts.queries.js";

export function DeficienciesPage() {
  const query = useDeficiencies();
  const { can } = useAuth();
  const mayOpenChart = can("inpatient.chart.read");
  const mayOpenStayEnds = can("inpatient.stay_end.read");
  const rows = (query.data?.pages ?? []).flatMap((p) => p.rows ?? []);
  return (
    <Stack maw={1200}>
      <PageHeader title="Records to complete">
        <Text size="sm" c="dimmed">
          Ended stays with something still missing from the record. Medical records closes a record within 7 days of the end; later ones are overdue.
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
        <Center mt="md">
          <Loader />
        </Center>
      )}
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          Nothing is waiting for you: every ended stay of yours is complete.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped verticalSpacing="sm" aria-label="Records to complete">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Ended</Table.Th>
              <Table.Th>Missing</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.admissionId} data-admission={r.admissionId}>
                <Table.Td>
                  <Text fw={600}>{r.patient.fullName}</Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(r.patient.uhid)}, {r.ipNo}
                  </Text>
                  {mayOpenChart && (
                    <Anchor component={Link} to={`/inpatient/admissions/${encodeURIComponent(r.admissionId)}/chart`} size="xs">
                      Open the chart
                    </Anchor>
                  )}
                </Table.Td>
                <Table.Td>{r.department.name}</Table.Td>
                <Table.Td>
                  {formatInstant(r.endedAt)}
                  <Text size="xs" c={r.overdue ? "red.9" : "dimmed"} fw={r.overdue ? 700 : undefined} data-overdue={r.overdue ? "true" : undefined}>
                    {r.daysSinceEnd === 1 ? "1 day since the end" : `${r.daysSinceEnd} days since the end`}
                    {r.overdue ? ", overdue" : ""}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Stack gap={6}>
                    {r.items.map((i) => (
                      <div key={i.id} data-item={i.id}>
                        <Group gap={6}>
                          <Text size="sm" fw={600}>
                            {i.label}
                          </Text>
                          <Badge variant="light" color="gray">
                            {ITEM_OWNER_LABELS[i.owner]}
                          </Badge>
                        </Group>
                        <Text size="xs" c="dimmed">
                          {i.fixAt ?? ACCEPT_ONLY_RECORDS_TEXT}
                        </Text>
                        {mayOpenStayEnds && /^(Wards and beds, )?Stay ends/.test(i.fixAt ?? "") && (
                          <Anchor component={Link} to="/inpatient/stay-ends" size="xs">
                            Open Stay ends
                          </Anchor>
                        )}
                      </div>
                    ))}
                  </Stack>
                </Table.Td>
              </Table.Tr>
            ))}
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
    </Stack>
  );
}
