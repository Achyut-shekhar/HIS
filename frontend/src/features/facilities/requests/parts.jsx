// Small pieces the request screens share (slice 32, requests builder): the loading and refusal line of a read, the state and priority badges, the badge row of
// a request (Repeat fault, Overdue, Escalated, Waiting for parts, Closed without sign-off), the requests table and its Show more, the guard for a route that any
// one of several permissions opens, and minutes in words. Plain text only: a place or a description is shown on the screen, never put in an address.
import { Alert, Anchor, Badge, Button, Center, Group, Loader, Table, Text } from "@mantine/core";
import { Link, Outlet } from "react-router";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { facilitiesRefusalText, overdueWords, priorityWords, requestCategoryWords, requestStateWords } from "../words.js";

/** The loading line, or the refusal in plain words, of a read; nothing once it succeeded. */
export function QueryState({ query, what }) {
  if (query.isPending && query.fetchStatus !== "idle") {
    return (
      <Center py="md" role="status" aria-label={`Loading ${what}`}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (query.isError) {
    return (
      <Alert color="red" role="alert">
        {facilitiesRefusalText(query.error)}
      </Alert>
    );
  }
  return null;
}

/** Route guard: renders the child routes when the login holds any one of `codes` (the server narrows what it lists), else says there is no access. */
export function RequireAnyPermission({ codes }) {
  const { can } = useAuth();
  if (!codes.some((code) => can(code))) {
    return (
      <Center mt="xl">
        <Alert color="gray" role="status" maw={480}>
          You do not have access to this screen. Ask IT if you need it.
        </Alert>
      </Center>
    );
  }
  return <Outlet />;
}

const STATE_COLOR = { NEW: "blue", ASSIGNED: "indigo", IN_PROGRESS: "yellow", DONE: "orange", CLOSED: "green", CANCELLED: "gray" };
const PRIORITY_COLOR = { CRITICAL: "red", HIGH: "orange", NORMAL: "blue", LOW: "gray" };

export const StateBadge = ({ state }) => (
  <Badge color={STATE_COLOR[state] ?? "gray"} variant="light">
    {requestStateWords(state)}
  </Badge>
);
export const PriorityBadge = ({ priority }) => (
  <Badge color={PRIORITY_COLOR[priority] ?? "gray"} variant="light">
    {priorityWords(priority)}
  </Badge>
);

/** The flags of a request: Repeat fault, Overdue (each kind), Escalated, Waiting for parts, Closed without sign-off. */
export function RequestFlags({ request }) {
  return (
    <Group gap={4}>
      {request.repeatFault && (
        <Badge color="grape" variant="light">
          Repeat fault
        </Badge>
      )}
      {request.overdue.map((kind) => (
        <Badge key={kind} color="red" variant="filled">
          Overdue: {overdueWords(kind).toLowerCase()}
        </Badge>
      ))}
      {request.escalated.length > 0 && (
        <Badge color="red" variant="light">
          Escalated
        </Badge>
      )}
      {request.waitingForParts && (
        <Badge color="yellow" variant="light">
          Waiting for parts
        </Badge>
      )}
      {request.closedWithoutSignOff && (
        <Badge color="gray" variant="light">
          Closed without sign-off
        </Badge>
      )}
    </Group>
  );
}

/** The requests of a list: number (linking to the request by id), priority, state, flags, where, what, raised, assignee. */
export function RequestsTable({ requests, label }) {
  return (
    <Table withTableBorder aria-label={label}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Request</Table.Th>
          <Table.Th>Priority</Table.Th>
          <Table.Th>State</Table.Th>
          <Table.Th>Where</Table.Th>
          <Table.Th>Kind of work</Table.Th>
          <Table.Th>Raised</Table.Th>
          <Table.Th>Assigned to</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {requests.map((r) => (
          <Table.Tr key={r.id}>
            <Table.Td>
              <Anchor component={Link} to={`/facilities/requests/${r.id}`} size="sm">
                {r.number}
              </Anchor>
              <RequestFlags request={r} />
            </Table.Td>
            <Table.Td>
              <PriorityBadge priority={r.priority} />
            </Table.Td>
            <Table.Td>
              <StateBadge state={r.state} />
            </Table.Td>
            <Table.Td>
              <Text size="sm">{r.unit.name}</Text>
              <Text size="xs" c="dimmed">
                {r.place}
              </Text>
            </Table.Td>
            <Table.Td>
              <Text size="sm">{requestCategoryWords(r.category)}</Text>
              {r.asset && (
                <Text size="xs" c="dimmed">
                  {r.asset.code} {r.asset.name}
                </Text>
              )}
            </Table.Td>
            <Table.Td>{formatInstant(r.raisedAt)}</Table.Td>
            <Table.Td>{r.assignee ? r.assignee.fullName : "Not assigned"}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/** The list of an infinite query with its empty line and Show more. `rows` is read from the pages by `pick`. */
export function ListBody({ query, pick, label, what, empty, children }) {
  const rows = (query.data?.pages ?? []).flatMap((p) => p[pick]);
  return (
    <>
      <QueryState query={query} what={what} />
      {query.isSuccess && rows.length === 0 && (
        <Text c="dimmed" role="status">
          {empty}
        </Text>
      )}
      {rows.length > 0 && (children ? children(rows) : <RequestsTable requests={rows} label={label} />)}
      {query.hasNextPage && (
        <Group>
          <Button variant="default" onClick={() => query.fetchNextPage()} loading={query.isFetchingNextPage}>
            Show more
          </Button>
        </Group>
      )}
    </>
  );
}

/** 30 -> "30 minutes", 240 -> "4 hours", 1440 -> "1 day", 90 -> "1 hour 30 minutes". */
export function minutesText(minutes) {
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (minutes % 1440 === 0) return plural(minutes / 1440, "day");
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? plural(hours, "hour") : `${plural(hours, "hour")} ${plural(rest, "minute")}`;
}

export { formatInstant };
