// "Waiting for approval" marks and the list of proposals waiting, shared by the two setup screens.
import { Anchor, Badge, Card, List, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { BED_SETUP_OP_LABELS, MONEY_SETUP_OP_LABELS } from "@his/shared/contracts/inpatient-setup";
import { formatInstant } from "../../../shared/when.js";

export const OP_WORDS = Object.freeze({ ...BED_SETUP_OP_LABELS, ...MONEY_SETUP_OP_LABELS });

export function WaitingBadge() {
  return (
    <Badge color="yellow" size="sm">
      Waiting for approval
    </Badge>
  );
}

/** The proposals waiting: what, about what, who asked and when, with a link to read each. */
export function PendingCard({ pending }) {
  if (!pending || pending.length === 0) return null;
  return (
    <Card withBorder aria-label="Waiting for approval">
      <Title order={4} mb="xs">
        Waiting for approval
      </Title>
      <List size="sm" spacing={4}>
        {pending.map((p) => (
          <List.Item key={p.approvalId}>
            {OP_WORDS[p.op] ?? "Change"}: {p.subject.label}
            {p.subject.code ? ` (${p.subject.code})` : ""}, asked by {p.requestedBy?.fullName ?? "someone"} on {formatInstant(p.requestedAt)}.{" "}
            <Anchor component={Link} to={`/approvals/${p.approvalId}`} size="sm">
              Read
            </Anchor>
            {p.note && (
              <Text size="xs" c="dimmed">
                {p.note}
              </Text>
            )}
          </List.Item>
        ))}
      </List>
    </Card>
  );
}
