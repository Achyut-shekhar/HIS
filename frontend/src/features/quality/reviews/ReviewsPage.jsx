// Reviews (/quality/reviews; E9): the death, LAMA and referral reviews the hospital owes. Two tabs, Death and LAMA (due 7 days after the
// event) and Referrals (14 days); the filters Open, Overdue and Closed; and a department filter. Each row shows the days left, or the days
// overdue in red, and a medico-legal flag (the flag only: the details stay in the MLC register). The actions of the reviews are below.
// The medical superintendent and the quality team see every case; a head of department sees its own department's cases (the server narrows).
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Select, SegmentedControl, Stack, Table, Tabs, Text } from "@mantine/core";
import { REVIEW_FILTERS, REVIEW_FILTER_LABELS, REVIEW_KIND_LABELS, REVIEW_TABS, REVIEW_TAB_LABELS } from "@his/shared/contracts/reviews";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { ActionsPanel } from "./ActionsPanel.jsx";
import { useReviews } from "./reviews.queries.js";

const EMPTY_TEXT = Object.freeze({ OPEN: "No review is open.", OVERDUE: "No review is overdue.", CLOSED: "No review is closed." });

function ReviewsList({ query, filter }) {
  const rows = (query.data?.pages ?? []).flatMap((p) => p.rows ?? []);
  const closed = filter === "CLOSED";
  return (
    <Stack>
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
          {EMPTY_TEXT[filter]}
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Reviews">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Case</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Event</Table.Th>
              <Table.Th>{closed ? "Closed" : "Due"}</Table.Th>
              <Table.Th>Actions</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/quality/reviews/${r.id}`} fw={600} aria-label={`Open the ${REVIEW_KIND_LABELS[r.kind]} review of ${r.patient.fullName}`}>
                    {REVIEW_KIND_LABELS[r.kind]}
                  </Anchor>
                  {r.medicoLegal && (
                    <Badge ml="xs" color="gray" variant="light">
                      Medico-legal case
                    </Badge>
                  )}
                  {r.broughtDead && (
                    <Badge ml="xs" color="gray" variant="light">
                      Brought dead
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>
                  {r.patient.fullName}
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(r.patient.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td>{r.department.name}</Table.Td>
                <Table.Td>{formatInstant(r.eventAt)}</Table.Td>
                <Table.Td>
                  {closed ? (
                    <>
                      {formatInstant(r.closedAt)}
                      {r.closedLate && (
                        <Badge ml="xs" color="orange" variant="light">
                          Closed late
                        </Badge>
                      )}
                    </>
                  ) : (
                    <>
                      {formatDay(r.dueDate)}
                      <Text size="xs" c={r.overdue ? "red" : "dimmed"} fw={r.overdue ? 700 : undefined} data-overdue={r.overdue ? "true" : undefined}>
                        {r.daysText}
                      </Text>
                    </>
                  )}
                </Table.Td>
                <Table.Td>
                  {r.actions.total === 0 ? (
                    "None"
                  ) : (
                    <>
                      {r.actions.open} open of {r.actions.total}
                      {r.actions.overdue > 0 && (
                        <Text size="xs" c="red" fw={700}>
                          {r.actions.overdue} overdue
                        </Text>
                      )}
                    </>
                  )}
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

export function ReviewsPage() {
  const [tab, setTab] = useState("DEATH_LAMA");
  const [filter, setFilter] = useState("OPEN");
  const [departmentId, setDepartmentId] = useState(null);
  const query = useReviews({ tab, filter, departmentId });
  const departments = query.data?.pages?.[0]?.departments ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader title="Reviews">
        <Text size="sm" c="dimmed">
          Death and LAMA reviews are due 7 days after the event, referral reviews 14 days after. Medico-legal details are not shown here: they stay in the MLC register.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <SegmentedControl aria-label="Reviews shown" value={filter} onChange={setFilter} data={REVIEW_FILTERS.map((f) => ({ value: f, label: REVIEW_FILTER_LABELS[f] }))} />
        {departments.length > 0 && (
          <Select
            label="Department"
            placeholder="All departments"
            clearable
            data={departments.map((d) => ({ value: d.id, label: d.name }))}
            value={departmentId}
            onChange={setDepartmentId}
            w={260}
          />
        )}
      </Group>
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          {REVIEW_TABS.map((t) => (
            <Tabs.Tab key={t} value={t}>
              {REVIEW_TAB_LABELS[t]}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value={tab} pt="md">
          <ReviewsList query={query} filter={filter} />
        </Tabs.Panel>
      </Tabs>
      <ActionsPanel departmentId={departmentId} />
    </Stack>
  );
}
