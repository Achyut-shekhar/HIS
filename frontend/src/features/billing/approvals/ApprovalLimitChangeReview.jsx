// What the medical superintendent reads before deciding a change to an approval limit (the detail of GET /approvals/:id for billing.approval_limit_change):
// the role, what the limit covers, the limit now and the limit proposed, and the reason. Approving ends the current limit and starts the new one from the day of
// approval; nothing is edited in place. It is refused when another change for the same role and kind was approved after this was proposed.
// Detail shape read (as the server sends it): { limitChange: { role: { code, name }, scope, currentExists, currentMaxPaise, proposedMaxPaise, reason }, stale: boolean }.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { limitText } from "@his/shared/billing-control-rules";
import { formatRupees } from "../../../shared/Money.jsx";
import { scopeLabel } from "../limits/words.js";
import { Fact } from "./Fact.jsx";

export function ApprovalLimitChangeReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const c = answer?.limitChange ?? {};
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Role">{c.role?.name ?? c.role?.code}</Fact>
          <Fact label="Covers">{scopeLabel(c.scope)}</Fact>
          <Fact label="Limit now">{c.currentExists === false ? "None (the role cannot approve this yet)" : limitText(c.currentMaxPaise, formatRupees)}</Fact>
          <Fact label="Limit proposed">
            <Text span fw={700} inherit>
              {limitText(c.proposedMaxPaise, formatRupees)}
            </Text>
          </Fact>
          {c.reason && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Reason:
              </Text>{" "}
              {c.reason}
            </Text>
          )}
        </Stack>
      </Paper>
      {!decided && (
        <Alert color="gray" role="note">
          Approving ends the limit now and starts the new one from today. It applies to requests decided from then on.
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          Another change to this limit was approved since this was proposed. Reject it, and propose again if it is still needed.
        </Alert>
      )}
    </Stack>
  );
}
