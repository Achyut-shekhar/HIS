// What the approver reads before deciding the reversal of a patient merge (the detail of GET /approvals/:id for
// patients.unmerge): the reason, the merge (who proposed and approved it, what moved) and the clashes as of now (a blocking
// one means the merged record can no longer be separated cleanly: approving would be refused).
// The detail carries `merge` and `clashes` (shared unmergeApprovalAnnotation) beside the payload's `reason`.
import { Alert, Paper, Stack, Text, Title } from "@mantine/core";
import { hospitalDate } from "@his/shared/dates";
import { formatDate } from "../../format.js";
import { RecordLink } from "../MergeHistoryPage.jsx";
import { ClashList } from "../MergePreview.jsx";

export function UnmergeReview({ request, detail }) {
  const decided = request.status !== "PENDING";
  const merge = detail?.merge;
  const reason = detail?.reason ?? detail?.payload?.reason ?? merge?.reversal?.reason ?? null;
  if (!merge) {
    return (
      <Alert color="gray" role="status">
        The merge could not be read.
      </Alert>
    );
  }
  const clashes = detail.clashes ?? [];
  return (
    <Stack gap="sm">
      {reason && (
        <Paper withBorder p="sm">
          <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
            <Text span fw={600}>
              Reason for reversing:
            </Text>{" "}
            {reason}
          </Text>
        </Paper>
      )}
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Text size="sm" fw={600}>
            The merge
          </Text>
          <RecordLink record={merge.survivor} />
          <Text size="xs" c="dimmed">
            is the record that stays; this was merged into it:
          </Text>
          <RecordLink record={merge.merged} />
          <Text size="sm">
            Merged on {formatDate(hospitalDate(new Date(merge.mergedAt)))}. Proposed by {merge.proposedBy.fullName}, approved by {merge.approvedBy.fullName}.
          </Text>
          <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
            Reason for the merge: {merge.reason}
          </Text>
          <Text size="sm">
            Moved to the record that stays: {merge.moved.identifiers} identifiers, {merge.moved.allergies} allergies, {merge.moved.flattened} earlier merged records.
          </Text>
        </Stack>
      </Paper>
      <Text size="sm" c="dimmed">
        Approving gives the merged record back its own identifiers and allergies and makes it active again. Identifiers and allergies added to the record that stays
        since the merge stay with it.
      </Text>
      {clashes.some((c) => c.blocking) && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          See the red lines below. Reject this request.
        </Alert>
      )}
      {!decided && (
        <>
          <Title order={4}>Clashes as of now</Title>
          <ClashList clashes={clashes} />
        </>
      )}
    </Stack>
  );
}
