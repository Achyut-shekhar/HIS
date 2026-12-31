// A patient's diet (Inpatient care 7): the current order in words with its details and who ordered it, "Change diet" for
// those who may, and the history newest first. Used by the chart's Diet tab and the dietician's patient page.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { formatInstant } from "../../../shared/when.js";
import { DietOrderDialog } from "./DietOrderDialog.jsx";
import { dietFlagWords, dietRefusalText, orderedByWords } from "./diet-words.js";
import { useDiet } from "./diet.queries.js";

function Details({ order }) {
  const bits = [
    order.fluidLimitMl ? `Fluid limit ${order.fluidLimitMl} mL a day` : null,
    order.energyKcal ? `Energy ${order.energyKcal} kcal` : null,
    order.proteinG ? `Protein ${order.proteinG} g` : null,
    order.foodAllergies ? `Food allergies for the kitchen: ${order.foodAllergies}` : null,
    order.nbmReason ? `Nil by mouth reason: ${order.nbmReason}` : null,
    order.instructions ? `Instructions: ${order.instructions}` : null,
  ].filter(Boolean);
  return bits.length === 0 ? null : (
    <Stack gap={0}>
      {bits.map((b) => (
        <Text key={b} size="sm">
          {b}
        </Text>
      ))}
    </Stack>
  );
}

const orderedLine = (o) => `${o.orderedBy.fullName} (${orderedByWords(o.orderedByRole)}), ${formatInstant(o.orderedAt)}`;

/** admissionId: the admission. */
export function DietPanel({ admissionId }) {
  const query = useDiet(admissionId);
  const [open, setOpen] = useState(false);
  if (query.isPending && !query.error) {
    return (
      <Center>
        <Loader size="sm" aria-label="Reading the diet" />
      </Center>
    );
  }
  if (query.error && !query.data) {
    return (
      <Alert color="red" role="alert">
        <Stack gap="xs">
          <Text size="sm">{dietRefusalText(query.error)}</Text>
          <Group>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Stack>
      </Alert>
    );
  }
  const { admission, current, history, youCan } = query.data;
  const ended = current?.nbmState === "ENDED";
  return (
    <Stack gap="md">
      <Card withBorder aria-label="Current diet">
        <Stack gap="xs">
          <Group justify="space-between" align="flex-start">
            <Title order={4} component="h3">
              Current diet
            </Title>
            {youCan?.order && (
              <Button size="xs" onClick={() => setOpen(true)}>
                {current ? "Change diet" : "Order diet"}
              </Button>
            )}
          </Group>
          {current ? (
            <>
              <Group gap="xs">
                <Text fw={600}>{current.words}</Text>
                {current.dietType === "NIL_BY_MOUTH" && !ended && (
                  <Badge color="red" variant="filled">
                    Nil by mouth
                  </Badge>
                )}
                {ended && (
                  <Badge color="orange" variant="light" tt="none">
                    {dietFlagWords("DIET_TO_CONFIRM")}
                  </Badge>
                )}
              </Group>
              <Details order={current} />
              <Text size="xs" c="dimmed">
                Ordered by {orderedLine(current)}
              </Text>
            </>
          ) : (
            <Text size="sm" role="status">
              No diet order. {youCan?.order ? "Order the diet so the kitchen knows." : ""}
            </Text>
          )}
        </Stack>
      </Card>
      <Card withBorder aria-label="Diet history">
        <Stack gap="xs">
          <Title order={4} component="h3">
            History
          </Title>
          {history.length === 0 ? (
            <Text size="sm" c="dimmed">
              No diet has been ordered.
            </Text>
          ) : (
            <Table aria-label="Diets ordered" striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Diet</Table.Th>
                  <Table.Th>Ordered by</Table.Th>
                  <Table.Th>When</Table.Th>
                  <Table.Th>Status</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {history.map((o) => (
                  <Table.Tr key={o.id}>
                    <Table.Td>{o.words}</Table.Td>
                    <Table.Td>
                      {o.orderedBy.fullName} ({orderedByWords(o.orderedByRole)})
                    </Table.Td>
                    <Table.Td>{formatInstant(o.orderedAt)}</Table.Td>
                    <Table.Td>{o.status === "ACTIVE" ? "Current" : "Replaced"}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>
      {open && <DietOrderDialog admission={admission} current={current} onClose={() => setOpen(false)} />}
    </Stack>
  );
}
