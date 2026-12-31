// What the medical superintendent reads before deciding a change to a purchase approval limit (the detail of GET /approvals/:id for
// pharmacy.approval_limit_change): the role, what the limit covers (purchase order or stock adjustment), the limit now, the limit proposed, the day it
// starts and the reason. Approving ends the current limit and starts the new one; nothing is edited in place. It is refused when another change for the same
// role and kind was approved after this was proposed.
// Detail shape read (as the server sends it, slice 29 E10, the same as billing's):
//   { limitChange: { role: { code, name }, roleCode, roleName, scope, currentExists, currentMaxPaise, proposedMaxPaise, validFrom, reason }, stale: string | null }
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { limitText } from "@his/shared/stores-rules";
import { formatRupees } from "../../../shared/Money.jsx";
import { formatDay } from "../../../shared/when.js";
import { Fact } from "../../billing/approvals/Fact.jsx";
import { limitScopeWords } from "../words.js";

export function PurchaseLimitChangeReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const c = answer?.limitChange ?? {};
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Role">{c.roleName ?? c.role?.name ?? c.roleCode ?? c.role?.code}</Fact>
          <Fact label="Covers">{limitScopeWords(c.scope)}</Fact>
          <Fact label="Limit now">{c.currentExists === false ? "None (the role cannot approve this yet)" : limitText(c.currentMaxPaise, formatRupees)}</Fact>
          <Fact label="Limit proposed">
            <Text span fw={700} inherit>
              {limitText(c.proposedMaxPaise, formatRupees)}
            </Text>
          </Fact>
          {c.validFrom && <Fact label="Starts on">{formatDay(c.validFrom)}</Fact>}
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
          Approving ends the limit now and starts the new one. It applies to requests decided from then on.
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
