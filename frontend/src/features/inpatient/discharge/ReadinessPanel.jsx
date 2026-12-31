// The readiness of the final bill and the gate pass, as read-only ticks for the clinical team, and what has happened after (gate pass, left).
// Nothing here is a button and no amount is shown: the bill is made, collected and the gate pass issued on the billing side.
import { Card, Group, List, Stack, Text, ThemeIcon, Title } from "@mantine/core";
import { GATE_PASS_STATUS_LABELS, ADMISSION_END_KIND_LABELS } from "@his/shared/contracts/discharge";
import { formatInstant } from "../../../shared/when.js";

function Check({ label, ready, reasons }) {
  return (
    <Stack gap={2}>
      <Group gap="xs">
        <ThemeIcon size="sm" radius="xl" color={ready ? "green" : "gray"} variant={ready ? "filled" : "light"} aria-hidden>
          {ready ? "✓" : "·"}
        </ThemeIcon>
        <Text size="sm" fw={600}>
          {label}: {ready ? "ready" : "not yet"}
        </Text>
      </Group>
      {!ready && reasons.length > 0 && (
        <List size="sm" ml="xl" aria-label={`${label}: what is missing`}>
          {reasons.map((r) => (
            <List.Item key={r.code}>{r.text}</List.Item>
          ))}
        </List>
      )}
    </Stack>
  );
}

export function ReadinessPanel({ discharge }) {
  const { readiness, gatePass, end } = discharge;
  return (
    <Card withBorder aria-label="Readiness">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Bill and gate pass
        </Title>
        <Check label="Final bill can be made" ready={readiness.finalBill.ready} reasons={readiness.finalBill.reasons} />
        <Check label="Gate pass can be issued" ready={readiness.gatePass.ready} reasons={readiness.gatePass.reasons} />
        {gatePass && (
          <Text size="sm">
            Gate pass {gatePass.number}: {GATE_PASS_STATUS_LABELS[gatePass.status]}
          </Text>
        )}
        {end && (
          <Text size="sm" fw={600}>
            {ADMISSION_END_KIND_LABELS[end.kind]} on {formatInstant(end.endedAt)} (recorded by {end.recordedBy.fullName}).
          </Text>
        )}
      </Stack>
    </Card>
  );
}
