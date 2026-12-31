// "In view while you write": beside the round note form, the latest observations with their early-warning score, today's
// fluid balance and the orders with their progress, so the doctor writes with them in front of them (W2).
import { Card, Group, Stack, Text, Title } from "@mantine/core";
import { formatInstant } from "../../../shared/when.js";
import { BandBadge } from "./BandBadge.jsx";
import { balanceWords, measuresWords, progressWords, scoreWords } from "./chart-words.js";
import { useInpatientOrders, useObservationsInView } from "./chart.queries.js";

const LATEST_SHOWN = 3;

export function InViewPanel({ chart }) {
  const observations = useObservationsInView(chart.admissionId);
  const orders = useInpatientOrders(chart.admissionId);
  const recent = (observations.data?.observations ?? [])
    .filter((o) => o.status !== "ENTERED_IN_ERROR")
    .slice(-LATEST_SHOWN)
    .reverse();
  const items = orders.data?.items ?? [];
  return (
    <Card withBorder aria-label="In view">
      <Stack gap="sm">
        <Title order={4} component="h3">
          In view while you write
        </Title>
        <Stack gap={4} aria-label="Latest observations">
          <Text size="sm" fw={600}>
            Latest observations
          </Text>
          {observations.isPending && (
            <Text size="sm" c="dimmed">
              Reading observations...
            </Text>
          )}
          {observations.isSuccess && recent.length === 0 && (
            <Text size="sm" c="dimmed">
              No observation in the last 48 hours.
            </Text>
          )}
          {recent.map((o) => (
            <div key={o.id}>
              <Group gap="xs">
                <Text size="sm" fw={600}>
                  {formatInstant(o.observedAt)}
                </Text>
                <Text size="sm">{scoreWords(o.score)}</Text>
                <BandBadge band={o.score?.band} />
              </Group>
              <Text size="xs" c="dimmed">
                {measuresWords(o)}
              </Text>
            </div>
          ))}
        </Stack>
        <div>
          <Text size="sm" fw={600}>
            Fluid balance today
          </Text>
          <Text size="sm">{balanceWords(chart.fluidBalanceTodayMl)}</Text>
        </div>
        <Stack gap={4} aria-label="Orders in view">
          <Text size="sm" fw={600}>
            Orders and results
          </Text>
          {orders.isSuccess && items.length === 0 && (
            <Text size="sm" c="dimmed">
              Nothing ordered yet.
            </Text>
          )}
          {items.map((i) => (
            <Group key={i.id} justify="space-between" wrap="nowrap">
              <Text size="sm" td={i.status === "CANCELLED" ? "line-through" : undefined}>
                {i.service.name}
              </Text>
              <Text size="xs" c="dimmed">
                {progressWords(i.progress)}
                {i.critical ? " · Critical value" : ""}
              </Text>
            </Group>
          ))}
        </Stack>
      </Stack>
    </Card>
  );
}
