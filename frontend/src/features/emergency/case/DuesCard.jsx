// The Dues card: the amount still unpaid on this case, as billing works it out (read-only: nothing is typed or
// collected here). The patient pays at the cashier at any time; care is never held for payment.
import { Badge, Card, Group, Stack, Text, Title } from "@mantine/core";
import { Money } from "../../../shared/Money.jsx";
import { duesWords } from "../words.js";

const COLOR = Object.freeze({ SETTLED: "green", OUTSTANDING: "orange", PANEL: "blue" });

export function DuesCard({ dues }) {
  return (
    <Card withBorder aria-label="Dues">
      <Stack gap="xs">
        <Title order={4} component="h3">
          Dues
        </Title>
        <Group gap="sm">
          <Text fw={700} size="lg" aria-label="Amount unpaid">
            <Money paise={dues.duesPaise} />
          </Text>
          <Badge color={COLOR[dues.status] ?? "gray"} variant="light">
            {duesWords(dues.status)}
          </Badge>
          <Text size="sm" c="dimmed">
            {dues.payerKind === "PANEL" ? "Panel patient" : "Cash patient"}
          </Text>
        </Group>
        <Text size="sm" c="dimmed">
          Pay at the cashier any time; care is never held for payment.
        </Text>
      </Stack>
    </Card>
  );
}
