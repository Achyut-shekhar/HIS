// One leave (/workforce/leave/:leaveId): the person, kind, dates, status, who asked and who decided, each rostered shift inside the dates with its cover, and
// the reason (only when the server sends it: the person, HR and the decider). "Cancel the leave" (HR or the roster's keeper, an approved leave before its first
// day) asks for a reason; its shifts are NOT put back on the roster, the keeper rosters them again.
import { useState } from "react";
import { Anchor, Button, Card, Group, Stack, Table, Text, Textarea, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatInstant } from "../../../shared/when.js";
import { cancelLeaveRequest } from "@his/shared/contracts/workforce";
import { useAuth } from "../../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS } from "../permissions.js";
import { leaveTypeWords, workforceRefusalText } from "../words.js";
import { useCancelLeave, useLeave } from "./leave.queries.js";
import { dayAndShift, LeaveStatusBadge, personText, QueryState, rangeText, timesOf } from "./parts.jsx";

function Fact({ label, children }) {
  return (
    <Text size="sm" component="div">
      <Text span fw={600}>
        {label}:
      </Text>{" "}
      {children}
    </Text>
  );
}

/** The body of a leave, shared with the approval Review: person, kind, dates, reason, shifts with covers. */
export function LeaveFacts({ leave }) {
  return (
    <Stack gap={6}>
      <Fact label="Person">{personText(leave.staff)}</Fact>
      {leave.staff.designation && <Fact label="Designation">{leave.staff.designation}</Fact>}
      <Fact label="Kind">{leaveTypeWords(leave.type)}</Fact>
      <Fact label="Dates">{rangeText(leave.from, leave.to)}</Fact>
      <Fact label="Asked by">{leave.requestedByName}</Fact>
      {leave.reason && <Fact label="Reason">{leave.reason}</Fact>}
    </Stack>
  );
}

export function LeaveShiftsTable({ shifts }) {
  if (shifts.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        No rostered shift falls inside these dates.
      </Text>
    );
  }
  return (
    <Table withTableBorder aria-label="Shifts inside the leave">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Shift</Table.Th>
          <Table.Th>Time</Table.Th>
          <Table.Th>Where</Table.Th>
          <Table.Th>Cover</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {shifts.map((s) => (
          <Table.Tr key={s.entryId}>
            <Table.Td>{dayAndShift(s)}</Table.Td>
            <Table.Td>{timesOf(s)}</Table.Td>
            <Table.Td>{s.scopeName}</Table.Td>
            <Table.Td>{s.cover ? s.cover.fullName : "No cover"}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

export function LeavePage() {
  const { leaveId } = useParams();
  const { can } = useAuth();
  const query = useLeave(leaveId);
  const cancel = useCancelLeave();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);
  const leave = query.data?.leave;
  const trimmed = reason.trim();
  return (
    <Stack maw={900}>
      <PageHeader title="Leave" parents={[{ label: "Leave", to: "/workforce/leave" }]} />
      <QueryState query={query} what="the leave" />
      {leave && (
        <Card withBorder>
          <Stack gap="md">
            <Group justify="space-between">
              <Title order={3} size="h4">
                {leave.staff.fullName}
              </Title>
              <LeaveStatusBadge status={leave.status} />
            </Group>
            <LeaveFacts leave={leave} />
            {leave.decidedByName && (
              <Text size="sm">
                Decided by {leave.decidedByName}
                {leave.decidedAt ? `, ${formatInstant(leave.decidedAt)}` : ""}.
              </Text>
            )}
            {leave.cancelReason && <Fact label="Cancelled because">{leave.cancelReason}</Fact>}
            <Stack gap="xs">
              <Text fw={600}>Shifts inside the leave</Text>
              <LeaveShiftsTable shifts={leave.shifts} />
              {leave.shifts.length > 0 && leave.uncoveredCount > 0 && (
                <Text size="sm" c="dimmed">
                  {leave.uncoveredCount === 1 ? "1 shift has no cover." : `${leave.uncoveredCount} shifts have no cover.`}
                </Text>
              )}
            </Stack>
            {leave.status === "WAITING" && leave.approvalRequestId && (leave.requestedByYou || leave.youCan.decide || can(WORKFORCE_PERMISSIONS.leaveRecord)) && (
              <Text size="sm">
                This leave is waiting for approval.{" "}
                <Anchor component={Link} to={`/approvals/${leave.approvalRequestId}`} size="sm">
                  Open the request
                </Anchor>
              </Text>
            )}
            {leave.youCan.cancel && (
              <Group>
                <Button color="red" variant="light" onClick={() => setCancelling(true)}>
                  Cancel the leave
                </Button>
              </Group>
            )}
          </Stack>
        </Card>
      )}
      <ConfirmDialog
        opened={cancelling}
        title="Cancel this leave?"
        confirmLabel="Cancel the leave"
        cancelLabel="Keep the leave"
        tone="danger"
        pending={cancel.isPending}
        error={problem ?? (cancel.isError ? workforceRefusalText(cancel.error) : null)}
        onCancel={() => {
          setCancelling(false);
          setProblem(null);
          cancel.reset();
        }}
        onConfirm={() => {
          const parsed = cancelLeaveRequest.safeParse({ reason: trimmed });
          if (!parsed.success) {
            setProblem(parsed.error.issues[0]?.message ?? "Write the reason");
            return;
          }
          setProblem(null);
          cancel.mutate(
            { id: leaveId, body: parsed.data },
            {
              onSuccess: () => {
                setCancelling(false);
                setReason("");
              },
            },
          );
        }}
      >
        <Stack gap="xs">
          <Text size="sm">
            The leave is cancelled. Its shifts are not put back on the roster: whoever keeps the roster puts them back. Only approved leave can be cancelled, and only before its first day.
          </Text>
          <Textarea label="Why" description="At least 5 characters" maxLength={200} value={reason} onChange={(e) => setReason(e.currentTarget.value)} error={trimmed.length > 0 && trimmed.length < 5 ? "Write at least 5 characters" : null} />
        </Stack>
      </ConfirmDialog>
    </Stack>
  );
}
