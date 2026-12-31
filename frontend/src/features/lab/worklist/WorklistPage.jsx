// The Lab worklist (/lab/worklist): the technician's and the pathologist's
// lists in four tabs (POST /lab/worklist/search, read again every 30 s):
// To enter, To verify, Awaiting pathologist and Released today. Urgent tests
// come first (the server sorts). Open goes to the test's page. The tab is in
// the page, never in the address.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, Stack, Table, Tabs, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatTime } from "../../../shared/when.js";
import { useWorklist } from "../lab.queries.js";
import { containerWords, priorityWords, testStatusWords } from "../words.js";

export const TABS = Object.freeze([
  { value: "to_enter", label: "To enter", empty: "No received test is waiting for a result." },
  { value: "to_verify", label: "To verify", empty: "No entered result is waiting to be verified." },
  { value: "to_release", label: "Awaiting pathologist", empty: "No verified result is waiting for a pathologist." },
  { value: "released", label: "Released today", empty: "Nothing released yet today." },
]);

function TabList({ tab }) {
  const list = useWorklist(tab.value);
  const tests = list.data?.pages.flatMap((p) => p.tests) ?? [];
  return (
    <Stack mt="md">
      {list.isLoading && (
        <Center>
          <Loader />
        </Center>
      )}
      {list.isError && !list.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(list.error).message}</Text>
            <Button size="xs" onClick={() => list.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {list.isSuccess && tests.length === 0 && (
        <Alert color="gray" role="status">
          {tab.empty}
        </Alert>
      )}
      {tests.length > 0 && (
        <Table withTableBorder aria-label={tab.label}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Test</Table.Th>
              <Table.Th>Sample</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Time</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {tests.map((t) => (
              <Table.Tr key={t.orderItemId}>
                <Table.Td>
                  <Group gap={6}>
                    <Text size="sm" fw={600}>
                      {t.name}
                    </Text>
                    {t.priority === "URGENT" && (
                      <Badge color="red" variant="filled">
                        {priorityWords(t.priority)}
                      </Badge>
                    )}
                    {t.hasCritical && (
                      <Badge color="red" variant="light">
                        Critical
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Text size="sm" ff="monospace">
                    {t.sampleNo}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {containerWords(t.container)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {t.patient?.fullName}
                  </Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(t.patient?.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td>{t.doctor?.fullName}</Table.Td>
                <Table.Td>{testStatusWords(t.status)}</Table.Td>
                <Table.Td>{formatTime(t.releasedAt ?? t.verifiedAt ?? t.resultedAt ?? t.receivedAt)}</Table.Td>
                <Table.Td>
                  <Button component={Link} to={`/lab/tests/${t.orderItemId}`} size="xs" variant="light" aria-label={`Open ${t.name} of ${t.patient?.fullName}`}>
                    Open
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {list.hasNextPage && (
        <Button variant="default" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
          Show more
        </Button>
      )}
    </Stack>
  );
}

export function WorklistPage() {
  const [tab, setTab] = useState(TABS[0].value);
  return (
    <Stack maw={1100}>
      <PageHeader title="Lab worklist">
        <Text size="sm" c="dimmed">
          Received samples to enter, results to verify, verified results waiting for a pathologist, and what was released today. Urgent tests are first. The list updates every 30 seconds.
        </Text>
      </PageHeader>
      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List aria-label="Worklist">
          {TABS.map((t) => (
            <Tabs.Tab key={t.value} value={t.value}>
              {t.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {TABS.map((t) => (
          <Tabs.Panel key={t.value} value={t.value}>
            <TabList tab={t} />
          </Tabs.Panel>
        ))}
      </Tabs>
    </Stack>
  );
}
