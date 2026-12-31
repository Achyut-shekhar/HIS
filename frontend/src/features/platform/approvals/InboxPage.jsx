// The approvals inbox (GET /approvals/inbox): requests of the kinds the user
// may approve, made by someone else, oldest first. Users who may approve
// nothing go to their own requests instead.
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { Link, Navigate } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ageText } from "../../../shared/when.js";
import { useAuth } from "../auth/index.js";
import { useInbox } from "./approvals.queries.js";
import { mayApproveAny, useApprovalKinds } from "./kinds.jsx";
import { BlockedBadge } from "./RequestStatus.jsx";

export function InboxPage() {
  const { can } = useAuth();
  const kinds = useApprovalKinds();
  const mayApprove = mayApproveAny(can, kinds);
  const inbox = useInbox({ enabled: mayApprove });
  if (!mayApprove) return <Navigate to="/approvals/mine" replace />;

  const rows = inbox.data?.data ?? [];
  const now = new Date();
  return (
    <Stack maw={1000}>
      <PageHeader
        title="Approvals inbox"
        action={
          <Button component={Link} to="/approvals/mine" variant="default">
            My requests
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          Changes proposed by someone else, waiting for your decision.
        </Text>
      </PageHeader>
      {inbox.isPending && (
        <Center>
          <Loader />
        </Center>
      )}
      {inbox.error && (
        <Alert color="red" role="alert">
          {describeError(inbox.error).message}
        </Alert>
      )}
      {inbox.data && rows.length === 0 && (
        <Alert color="gray" role="status">
          Nothing is waiting for your decision.
        </Alert>
      )}
      {rows.length > 0 && (
        <>
          <Text size="sm" c="dimmed">
            {inbox.data.total} waiting, oldest first{inbox.data.total > rows.length ? ` (the oldest ${rows.length} shown)` : ""}.
          </Text>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Request</Table.Th>
                <Table.Th>Requested by</Table.Th>
                <Table.Th>Waiting</Table.Th>
                <Table.Th />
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
                  <Table.Td>{r.requestedBy?.displayName ?? "Unknown"}</Table.Td>
                  <Table.Td>{ageText(r.requestedAt, now)}</Table.Td>
                  <Table.Td>
                    <Group gap={4}>
                      <BlockedBadge blockedBy={r.blockedBy} />
                      {!kinds[r.kind] && <Badge color="gray">Unknown kind</Badge>}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </>
      )}
    </Stack>
  );
}
