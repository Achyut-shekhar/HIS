// What the approver reads before deciding a patient merge (the detail of GET /approvals/:id for patients.merge): the
// reason, the two records side by side (the one that stays on the left), the warnings the proposer acknowledged, and the
// clashes as of NOW (the server re-runs them each time the request is read). Blocking clashes mean approving would be
// refused; the approver rejects it. Approve asks for the password, as for a tariff change (the approvals screen does that).
// The detail carries `preview` (shared mergeApprovalAnnotation) beside the payload's `reason` and `acknowledgedWarnings`.
import { Alert, Paper, Stack, Text, Title } from "@mantine/core";
import { ClashList, SideBySide } from "../MergePreview.jsx";

export function MergeReview({ request, detail }) {
  const decided = request.status !== "PENDING";
  const preview = detail?.preview;
  const reason = detail?.reason ?? detail?.payload?.reason ?? null;
  const acknowledged = detail?.acknowledgedWarnings ?? detail?.payload?.acknowledgedWarnings ?? [];
  if (!preview) {
    return (
      <Alert color="gray" role="status">
        The two records could not be read.
      </Alert>
    );
  }
  const blocked = preview.clashes.some((c) => c.blocking);
  return (
    <Stack gap="sm">
      {reason && (
        <Paper withBorder p="sm">
          <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
            <Text span fw={600}>
              Reason:
            </Text>{" "}
            {reason}
          </Text>
        </Paper>
      )}
      <Text size="sm" c="dimmed">
        Approving merges the second record into the first: it is kept, read-only, and points to the first. Its identifiers and allergies move to the first.
        A merge can be reversed later.
      </Text>
      <SideBySide survivor={preview.survivor} merged={preview.merged} />
      {blocked && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          See the red lines below. Reject this request; the proposer can start again.
        </Alert>
      )}
      {!decided && (
        <>
          <Title order={4}>Clashes as of now</Title>
          <ClashList clashes={preview.clashes} acknowledged={acknowledged} />
        </>
      )}
    </Stack>
  );
}
