// What the decider reads before deciding an hr.leave request (the detail of GET /approvals/:id, shape leaveApprovalDetail in shared/src/contracts/workforce.js):
//   { leave: Leave, stale?: boolean, cannotApprove?: "cover_unavailable" }
// The person, kind and dates, each rostered shift inside them with its named cover, how many shifts have no cover, and the reason (the server sends it only to
// the person, HR and the decider). Approving puts the shifts on leave and the covers on the roster; a cover that is no longer free refuses it (reject, and ask
// again with another cover). The person never decides their own leave. Approving asks for the password again.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { LeaveFacts, LeaveShiftsTable } from "./LeavePage.jsx";

export function LeaveReview({ request, detail }) {
  const leave = detail?.leave;
  const waiting = request.status === "PENDING";
  if (!leave) {
    return (
      <Alert color="gray" role="status">
        The leave could not be shown. Reload the page.
      </Alert>
    );
  }
  const blocked = detail?.cannotApprove === "cover_unavailable" || request.blockedBy === "cover_unavailable";
  return (
    <Stack gap="sm">
      {waiting && blocked && (
        <Alert color="orange" role="status" title="This request can no longer be approved">
          A named cover is no longer free for a shift. Reject it with a note; the person asks again with another cover.
        </Alert>
      )}
      {waiting && detail?.stale && !blocked && (
        <Alert color="orange" role="status" title="This leave has changed">
          The roster or the leave changed since it was asked for. Approving would be refused if it no longer fits.
        </Alert>
      )}
      <Paper withBorder p="md">
        <Stack gap="md">
          <LeaveFacts leave={leave} />
          <Stack gap="xs">
            <Text fw={600}>Shifts inside the leave</Text>
            <LeaveShiftsTable shifts={leave.shifts} />
            {leave.shifts.length > 0 && (
              <Text size="sm" role="status">
                {leave.uncoveredCount === 0
                  ? "Every shift has a cover."
                  : leave.uncoveredCount === 1
                    ? "1 shift has no cover. It shows as short-staffed on the roster."
                    : `${leave.uncoveredCount} shifts have no cover. They show as short-staffed on the roster.`}
              </Text>
            )}
          </Stack>
          {waiting && (
            <Text size="sm" c="dimmed">
              Approving puts these shifts on leave and the named covers on the roster. You confirm your password first.
            </Text>
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
