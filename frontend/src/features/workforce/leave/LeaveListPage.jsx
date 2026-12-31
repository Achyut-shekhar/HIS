// Leave (/workforce/leave): leave requests by status for HR (all), deciders (the people they decide for) and roster keepers (the people on their rosters),
// from POST /hr/leave/search. The list never shows a reason (the person, HR and the decider read it on the leave itself). "Record leave for someone" is
// for HR (hr.leave.record). Approving or rejecting is in the approvals inbox.
import { useState } from "react";
import { Anchor, Button, Group, NativeSelect, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { isDateOnly } from "@his/shared/dates";
import { LEAVE_STATUSES, LEAVE_STATUS_LABELS } from "@his/shared/contracts/workforce";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS } from "../permissions.js";
import { leaveTypeWords } from "../words.js";
import { useLeaveSearch } from "./leave.queries.js";
import { LeaveStatusBadge, personText, QueryState, rangeText } from "./parts.jsx";

const STATUS_OPTIONS = [{ value: "", label: "Every status" }, ...LEAVE_STATUSES.map((s) => ({ value: s, label: LEAVE_STATUS_LABELS[s] }))];

export function LeaveListPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("WAITING");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const range = { from: isDateOnly(from) ? from : "", to: isDateOnly(to) ? to : "" };
  const bad = range.from !== "" && range.to !== "" && range.to < range.from;
  const search = useLeaveSearch({ status, ...(bad ? {} : range) });
  const rows = (search.data?.pages ?? []).flatMap((p) => p.leave ?? []);
  return (
    <Stack maw={1100}>
      <PageHeader
        title="Leave"
        action={
          can(WORKFORCE_PERMISSIONS.leaveRecord) && (
            <Button component={Link} to="/workforce/leave/new">
              Record leave for someone
            </Button>
          )
        }
      >
        <Text size="sm" c="dimmed">
          Leave requests you may see. Approve or reject a request in the approvals inbox.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect label="Status" data={STATUS_OPTIONS} value={status} onChange={(e) => setStatus(e.currentTarget.value)} w={240} />
        <TextInput type="date" label="From" name="from" value={from} onChange={(e) => setFrom(e.currentTarget.value)} w={180} />
        <TextInput type="date" label="To" name="to" value={to} error={bad ? "The last date is before the first" : null} onChange={(e) => setTo(e.currentTarget.value)} w={180} />
      </Group>
      <QueryState query={search} what="leave" />
      {search.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No leave matches.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Leave requests">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Person</Table.Th>
              <Table.Th>Kind</Table.Th>
              <Table.Th>Dates</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Shifts without cover</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((l) => (
              <Table.Tr key={l.id}>
                <Table.Td>{personText(l.staff)}</Table.Td>
                <Table.Td>{leaveTypeWords(l.type)}</Table.Td>
                <Table.Td>{rangeText(l.from, l.to)}</Table.Td>
                <Table.Td>
                  <LeaveStatusBadge status={l.status} />
                </Table.Td>
                <Table.Td>{l.shifts.length === 0 ? "No shifts" : l.uncoveredCount}</Table.Td>
                <Table.Td>
                  <Anchor component={Link} to={`/workforce/leave/${l.id}`} size="sm" aria-label={`Open leave of ${l.staff.fullName}, ${rangeText(l.from, l.to)}`}>
                    Open
                  </Anchor>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {search.hasNextPage && (
        <Group>
          <Button variant="default" loading={search.isFetchingNextPage} onClick={() => search.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}
