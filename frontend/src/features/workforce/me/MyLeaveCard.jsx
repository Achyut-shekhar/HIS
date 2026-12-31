// My leave (GET /hr/me/leave), newest first, with the reason (only the owner sees it), the shifts without cover and Withdraw while it waits. A waiting
// leave is withdrawn through the approvals engine (POST /approvals/:id/withdraw), after a fresh password if asked.
import { useState } from "react";
import { Alert, Button, Card, Stack, Table, Text, Title } from "@mantine/core";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { useMyLeave, useWithdrawRequest } from "../leave/leave.queries.js";
import { LeaveStatusBadge, QueryState, rangeText } from "../leave/parts.jsx";
import { leaveTypeWords, workforceRefusalText } from "../words.js";

export function MyLeaveCard() {
  const leave = useMyLeave();
  const withdraw = useWithdrawRequest();
  const [target, setTarget] = useState(null);
  const rows = leave.data?.leave ?? [];
  return (
    <Card withBorder aria-label="My leave">
      <Stack gap="sm">
        <Title order={3} size="h4">
          My leave
        </Title>
        <QueryState query={leave} what="your leave" />
        {leave.isSuccess && rows.length === 0 && (
          <Text size="sm" c="dimmed" role="status">
            You have not asked for any leave.
          </Text>
        )}
        {withdraw.isError && !target && (
          <Alert color="red" role="alert">
            {workforceRefusalText(withdraw.error)}
          </Alert>
        )}
        {rows.length > 0 && (
          <Table withTableBorder aria-label="My leave">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Kind</Table.Th>
                <Table.Th>Dates</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Shifts without cover</Table.Th>
                <Table.Th>Reason</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((l) => (
                <Table.Tr key={l.id}>
                  <Table.Td>{leaveTypeWords(l.type)}</Table.Td>
                  <Table.Td>{rangeText(l.from, l.to)}</Table.Td>
                  <Table.Td>
                    <LeaveStatusBadge status={l.status} />
                  </Table.Td>
                  <Table.Td>{l.shifts.length === 0 ? "No shifts" : l.uncoveredCount}</Table.Td>
                  <Table.Td>{l.reason ?? ""}</Table.Td>
                  <Table.Td>
                    {l.status === "WAITING" && l.requestedByYou && l.approvalRequestId && (
                      <Button size="xs" variant="light" color="red" aria-label={`Withdraw leave ${rangeText(l.from, l.to)}`} onClick={() => setTarget(l)}>
                        Withdraw
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
      <ConfirmDialog
        opened={target !== null}
        title="Withdraw this leave request?"
        confirmLabel="Withdraw the request"
        cancelLabel="Keep it"
        tone="danger"
        pending={withdraw.isPending}
        error={withdraw.isError ? workforceRefusalText(withdraw.error) : null}
        onCancel={() => {
          setTarget(null);
          withdraw.reset();
        }}
        onConfirm={() => withdraw.mutate({ requestId: target.approvalRequestId }, { onSuccess: () => setTarget(null) })}
      >
        {target ? `Your ${leaveTypeWords(target.type).toLowerCase()} leave for ${rangeText(target.from, target.to)} will not go ahead. Nothing changes on any roster.` : ""}
      </ConfirmDialog>
    </Card>
  );
}
