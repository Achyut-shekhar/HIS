// The actions of the reviews (the Reviews page): Overdue (the default), Open or Done, the case each belongs to, the owner and the due date.
// An action's owner sees Done on an open one. Overdue is in red.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, SegmentedControl, Stack, Table, Text, Title } from "@mantine/core";
import { REVIEW_ACTION_FILTERS, REVIEW_ACTION_STATUS_LABELS, REVIEW_KIND_LABELS } from "@his/shared/contracts/reviews";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { ActionDoneDialog } from "./ActionDoneDialog.jsx";
import { useReviewActions } from "./reviews.queries.js";

const FILTER_LABELS = Object.freeze({ OPEN: "Open", OVERDUE: "Overdue", DONE: "Done" });

/** departmentId: the page's department filter (or null). */
export function ActionsPanel({ departmentId = null }) {
  const { user } = useAuth();
  const [filter, setFilter] = useState("OVERDUE");
  const [doing, setDoing] = useState(null);
  const query = useReviewActions({ filter, departmentId });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.rows ?? []);
  return (
    <Stack gap="xs" aria-label="Review actions" role="region">
      <Group justify="space-between" align="flex-end">
        <Title order={3}>Actions</Title>
        <SegmentedControl aria-label="Actions shown" value={filter} onChange={setFilter} data={REVIEW_ACTION_FILTERS.map((f) => ({ value: f, label: FILTER_LABELS[f] }))} />
      </Group>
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
        <Center>
          <Loader size="sm" />
        </Center>
      )}
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          {filter === "OVERDUE" ? "No action is overdue." : filter === "OPEN" ? "No action is open." : "No action is done yet."}
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped aria-label="Actions list">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Action</Table.Th>
              <Table.Th>Case</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Due</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>{a.text}</Table.Td>
                <Table.Td>
                  <Anchor component={Link} to={`/quality/reviews/${a.reviewId}`} aria-label={`Open the ${REVIEW_KIND_LABELS[a.kind]} review of ${a.patient?.fullName ?? "this case"}`}>
                    {REVIEW_KIND_LABELS[a.kind]}
                    {a.patient ? `: ${a.patient.fullName}` : ""}
                  </Anchor>
                  {a.patient && (
                    <Text size="xs" c="dimmed" ff="monospace">
                      {formatUhid(a.patient.uhid)}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{a.owner.fullName}</Table.Td>
                <Table.Td>
                  {formatDay(a.dueDate)}
                  {a.overdue && (
                    <Badge ml="xs" color="red" variant="light">
                      Overdue
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{REVIEW_ACTION_STATUS_LABELS[a.status]}</Table.Td>
                <Table.Td>
                  {a.status === "OPEN" && user?.staffId && user.staffId === a.owner.staffId && (
                    <Button size="xs" variant="default" onClick={() => setDoing(a)}>
                      Done
                    </Button>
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
      {doing && <ActionDoneDialog action={doing} onClose={() => setDoing(null)} />}
    </Stack>
  );
}
