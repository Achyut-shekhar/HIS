// The user's own requests (GET /approvals/mine), pending or decided, newest
// first, 50 a page.
import { useState } from "react";
import { Alert, Anchor, Button, Center, Group, Loader, SegmentedControl, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useMyRequests } from "./approvals.queries.js";
import { BlockedBadge, StatusBadge } from "./RequestStatus.jsx";

const FILTERS = [
  { value: "PENDING", label: "Waiting" },
  { value: "DECIDED", label: "Decided" },
];

export function MyRequestsPage() {
  const [status, setStatus] = useState("PENDING");
  const mine = useMyRequests(status);
  const rows = mine.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Stack maw={1000}>
      <PageHeader title="My requests">
        <Text size="sm" c="dimmed">
          Changes you proposed: waiting for a decision, or decided.
        </Text>
      </PageHeader>
      <SegmentedControl data={FILTERS} value={status} onChange={setStatus} aria-label="Which requests" w={260} />
      {mine.isPending && (
        <Center>
          <Loader />
        </Center>
      )}
      {mine.error && (
        <Alert color="red" role="alert">
          {describeError(mine.error).message}
        </Alert>
      )}
      {mine.data && rows.length === 0 && (
        <Alert color="gray" role="status">
          {status === "PENDING" ? "None of your requests is waiting." : "None of your requests has been decided yet."}
        </Alert>
      )}
      {rows.length > 0 && (
        <Table striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Request</Table.Th>
              <Table.Th>Sent</Table.Th>
              <Table.Th>Status</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/approvals/${r.id}`} fw={600}>
                    {r.title}
                  </Anchor>
                  <Text size="sm">{r.summary}</Text>
                </Table.Td>
                <Table.Td>{formatInstant(r.requestedAt)}</Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    <StatusBadge status={r.status} />
                    <BlockedBadge blockedBy={r.blockedBy} />
                  </Group>
                  {r.decidedBy && (
                    <Text size="xs" c="dimmed">
                      by {r.decidedBy.displayName ?? "someone"}, {formatInstant(r.decidedAt)}
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {mine.hasNextPage && (
        <Group>
          <Button variant="default" loading={mine.isFetchingNextPage} onClick={() => mine.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}
