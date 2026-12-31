// What the roster's keeper reads before deciding an hr.shift_swap request (the detail of GET /approvals/:id, shape swapApprovalDetail):
//   { swap: Swap, stale?: boolean, cannotApprove?: "swap_unavailable" }
// Who gives which shift, and what they get back (the other person's shift, or nothing: the partner takes over). Both people have agreed. Approving moves the
// shifts between them and is refused if a check fails (overlap, leave, a person who has left). Approving asks for the password again.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { dayAndShift, personText, timesOf } from "./parts.jsx";

function Line({ who, verb, entry }) {
  return (
    <Text size="sm" component="div">
      <Text span fw={600}>
        {who}
      </Text>{" "}
      {verb} {entry ? `${dayAndShift(entry)}, ${timesOf(entry)} (${entry.scopeName})` : ""}
    </Text>
  );
}

export function SwapReview({ request, detail }) {
  const swap = detail?.swap;
  const waiting = request.status === "PENDING";
  if (!swap) {
    return (
      <Alert color="gray" role="status">
        The swap could not be shown. Reload the page.
      </Alert>
    );
  }
  const blocked = detail?.cannotApprove === "swap_unavailable" || request.blockedBy === "swap_unavailable";
  return (
    <Stack gap="sm">
      {waiting && blocked && (
        <Alert color="orange" role="status" title="This request can no longer be approved">
          A shift or a person changed since the swap was agreed. Reject it with a note; the shifts stay as they are.
        </Alert>
      )}
      {waiting && swap && detail?.stale && !blocked && (
        <Alert color="orange" role="status" title="This swap has changed">
          A shift changed since it was agreed. Approving would be refused if it no longer fits.
        </Alert>
      )}
      <Paper withBorder p="md">
        <Stack gap="sm">
          <Text size="sm">
            {personText(swap.proposer)} proposed this swap and {personText(swap.partner)} agreed.
          </Text>
          <Line who={swap.proposer.fullName} verb="gives" entry={swap.give} />
          {swap.take ? <Line who={swap.partner.fullName} verb="gives" entry={swap.take} /> : <Text size="sm">{swap.partner.fullName} takes the shift and gives nothing back.</Text>}
          {waiting && (
            <Text size="sm" c="dimmed">
              Approving moves the shifts between them on the roster. You confirm your password first.
            </Text>
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
