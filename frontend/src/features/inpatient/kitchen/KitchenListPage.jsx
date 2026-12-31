// The kitchen list (Inpatient care 7; GET /inpatient/kitchen-list): for the next meal by default, or a meal of today picked
// from the list; every patient in a bed, by ward and bed, as the patient's initials only (never a name, UHID, diagnosis or
// allergy list) with the diet in words, the food allergies text, fluid limit and instructions. "Nil by mouth: no tray" and
// "No diet order: ask the ward" rows; "Late change" (written after the cut-off, before the meal) and "New" (written after
// the kitchen last pressed Mark changes seen); totals per diet for each ward; Print. It reads again every 30 seconds.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, NativeSelect, Stack, Table, Text, Title } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay, formatInstant, formatTime } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { dietRefusalText } from "../diet/diet-words.js";
import { useKitchenList, useMarkChangesSeen } from "../diet/diet.queries.js";
import { KitchenListSlip } from "./KitchenListSlip.jsx";
import { rowNote } from "./kitchen-words.js";

const mealValue = (m) => `${m.date}|${m.meal}`;

function Row({ r }) {
  const note = rowNote(r);
  return (
    <Table.Tr>
      <Table.Td>{r.bed?.code ?? ""}</Table.Td>
      <Table.Td>
        <Text fw={600}>{r.initials}</Text>
      </Table.Td>
      <Table.Td>
        <Group gap={4}>
          {note ? (
            <Text size="sm" c={r.nilByMouth ? "red.8" : "orange.8"} fw={600}>
              {note}
            </Text>
          ) : (
            <Text size="sm">{r.words}</Text>
          )}
          {r.lateChange && (
            <Badge color="red" variant="filled" size="sm" tt="none">
              Late change
            </Badge>
          )}
          {r.isNew && (
            <Badge color="blue.9" variant="filled" size="sm" tt="none">
              New
            </Badge>
          )}
        </Group>
      </Table.Td>
      <Table.Td>{r.foodAllergies ?? ""}</Table.Td>
      <Table.Td>{r.fluidLimitMl ? `${r.fluidLimitMl} mL a day` : ""}</Table.Td>
      <Table.Td>{r.instructions ?? ""}</Table.Td>
    </Table.Tr>
  );
}

export function KitchenListPage() {
  const [pick, setPick] = useState(null);
  const query = useKitchenList(pick);
  const seen = useMarkChangesSeen();
  const attempt = useAttemptKey();
  const { printing, print } = usePrint();
  const data = query.data;

  function markSeen() {
    seen.reset();
    const body = { seenUpTo: data.asOf };
    seen.mutate({ ...body, idempotencyKey: attempt.keyFor(body) }, { onSuccess: () => attempt.renew() });
  }

  return (
    <Stack maw={1200}>
      <PageHeader title="Kitchen list" />
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.error && !data && (
        <Alert color="red" role="alert">
          {dietRefusalText(query.error)}
        </Alert>
      )}
      {data && (
        <>
          <Group align="flex-end" justify="space-between">
            <NativeSelect
              label="Meal"
              data={(data.meals.some((m) => mealValue(m) === mealValue(data.meal)) ? data.meals : [...data.meals, data.meal]).map((m) => ({ value: mealValue(m), label: `${m.label}, ${formatTime(m.at)}` }))}
              value={mealValue(data.meal)}
              onChange={(e) => {
                const [date, meal] = e.currentTarget.value.split("|");
                setPick({ date, meal });
              }}
            />
            <Group>
              <Button variant="light" onClick={markSeen} loading={seen.isPending}>
                Mark changes seen
              </Button>
              <Button variant="default" onClick={() => print("kitchen")}>
                Print
              </Button>
            </Group>
          </Group>
          <Text size="sm">
            {data.meal.label}, {formatDay(data.meal.date)} at {formatTime(data.meal.at)}. Changes after {formatTime(data.meal.cutoffAt)} are marked Late change.{" "}
            {data.lastSeenAt ? `Changes last marked seen at ${formatInstant(data.lastSeenAt)}${data.lastSeenBy ? ` by ${data.lastSeenBy.fullName}` : ""}.` : "Changes have not been marked seen yet."}
          </Text>
          {seen.isError && (
            <Alert color="red" role="alert">
              {dietRefusalText(seen.error)}
            </Alert>
          )}
          {data.units.length === 0 && (
            <Text size="sm" c="dimmed" role="status">
              No patient is in a bed.
            </Text>
          )}
          {data.units.map((u) => {
            const totals = data.totals.find((t) => t.unitId === u.unitId)?.counts ?? [];
            return (
              <Card withBorder key={u.unitId} aria-label={u.unitName}>
                <Stack gap="sm">
                  <Title order={4} component="h3">
                    {u.unitName}
                  </Title>
                  <Table aria-label={`Trays of ${u.unitName}`} striped>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Bed</Table.Th>
                        <Table.Th>Patient</Table.Th>
                        <Table.Th>Diet</Table.Th>
                        <Table.Th>Food allergies</Table.Th>
                        <Table.Th>Fluid limit</Table.Th>
                        <Table.Th>Instructions</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {u.rows.map((r) => (
                        <Row key={r.admissionId} r={r} />
                      ))}
                    </Table.Tbody>
                  </Table>
                  <Group gap="xs" aria-label={`Totals of ${u.unitName}`}>
                    <Text size="sm" fw={600}>
                      Totals:
                    </Text>
                    {totals.map((c) => (
                      <Badge key={c.dietType} color="gray" variant="light" tt="none">
                        {c.words}: {c.count}
                      </Badge>
                    ))}
                  </Group>
                </Stack>
              </Card>
            );
          })}
          <Text size="xs" c="dimmed">
            Read {formatInstant(data.asOf)}. It updates every 30 seconds.
          </Text>
          {printing === "kitchen" && (
            <PrintRoot>
              <KitchenListSlip data={data} printedAt={new Date().toISOString()} />
            </PrintRoot>
          )}
        </>
      )}
    </Stack>
  );
}
