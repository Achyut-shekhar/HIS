// What the medical superintendent reads before deciding a change of a retention rule (the detail of GET /approvals/:id for records.retention_change):
// the class, the new rule against the one in force, the date it starts and the reason. Records already closed keep the date they were given.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { RETENTION_CLASS_LABELS } from "@his/shared/contracts/records";
import { formatDay } from "../../../shared/when.js";
import { Fact, Stale, Unreadable, payloadOf } from "../approvals/review-bits.jsx";
import { ruleText } from "./words.js";

const STALE_WORDS = Object.freeze({
  rule_exists: "A rule for this class already starts on that date. Reject this request.",
  effective_date_passed: "The start date has passed since this was asked. Reject this request; ask again with a later date.",
});

const hasRule = (r) => r && (r.hold === true || Number.isInteger(r.years));

export function RetentionChangeReview({ request, detail }) {
  const decided = request.status !== "PENDING";
  const p = payloadOf(detail);
  const proposed = p.proposed ?? p;
  if (!proposed.class || !hasRule(proposed)) return <Unreadable request={request} />;
  const current = hasRule(p.current) ? p.current : null;
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={8}>
          <Fact label="Class">{RETENTION_CLASS_LABELS[proposed.class] ?? proposed.class}</Fact>
          {current && <Fact label="Kept now">{ruleText(current)}</Fact>}
          <Fact label="Proposed">{ruleText(proposed)}</Fact>
          {proposed.effectiveFrom ? <Fact label="Starts on">{formatDay(proposed.effectiveFrom)}</Fact> : null}
          {(p.reason ?? proposed.reason) ? (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Reason:
              </Text>{" "}
              {p.reason ?? proposed.reason}
            </Text>
          ) : null}
        </Stack>
      </Paper>
      <Stale detail={detail} words={STALE_WORDS} decided={decided} />
      {!decided && (
        <Alert color="gray" role="note">
          Approving changes how long the records closed from that date are kept. Records already closed keep the date they were given. Nothing is deleted when a date passes.
        </Alert>
      )}
    </Stack>
  );
}
