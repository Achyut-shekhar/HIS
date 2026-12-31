// One breakdown (/facilities/breakdowns/:breakdownId, facilities.asset.read): the asset, when it started, expected back, what was wrong and, once repaired,
// the action taken, who did it and the downtime. For an imaging machine it lists the bookings still on the machine after the start, which the radiology desk
// moves by hand (times and study only: no patient data). Buttons follow the breakdown's own youCan flags.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Stack, Table, Text } from "@mantine/core";
import { useParams } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { breakdownStatusWords, doneByKindWords } from "../words.js";
import { BackInServiceDialog, ExpectedBackDialog } from "./dialogs.jsx";
import { AssetLink, minutesText, QueryState } from "./parts.jsx";
import { useBreakdown } from "./upkeep.queries.js";

export function BreakdownPage() {
  const { breakdownId } = useParams();
  const query = useBreakdown(breakdownId);
  const [dialog, setDialog] = useState(null);
  const b = query.data?.breakdown;
  const bookings = query.data?.bookings ?? [];
  return (
    <Stack maw={900}>
      <PageHeader title="Breakdown" parents={[{ label: "Breakdowns", to: "/facilities/breakdowns" }]}>
        <Text size="sm" c="dimmed">
          What stopped, since when and, once repaired, how long it was down.
        </Text>
      </PageHeader>
      <QueryState query={query} what="the breakdown" />
      {b && (
        <Card withBorder aria-label="Breakdown details">
          <Stack gap="xs">
            <Group justify="space-between">
              <AssetLink asset={b.asset} />
              <Badge color={b.status === "OPEN" ? "red" : "green"} variant="light">
                {breakdownStatusWords(b.status)}
              </Badge>
            </Group>
            <Text size="sm">
              {b.asset.unit.name}. Started {formatInstant(b.startedAt)}. {b.status === "OPEN" ? `Expected back: ${b.expectedBackAt ? formatInstant(b.expectedBackAt) : "not known"}.` : `Repaired ${formatInstant(b.repairedAt)}.`}
            </Text>
            <Text size="sm">Down: {minutesText(b.downtimeMinutes)}.</Text>
            <Text size="sm">What was wrong: {b.description}</Text>
            {b.request && <Text size="sm">Reported by maintenance request {b.request.number}.</Text>}
            {b.status === "REPAIRED" && (
              <Text size="sm">
                Action taken: {b.actionTaken}. Done by {b.doneBy} ({doneByKindWords(b.doneByKind)}).
              </Text>
            )}
            <Group gap="xs">
              {b.youCan.backInService && <Button onClick={() => setDialog("back")}>Back in service</Button>}
              {b.youCan.edit && (
                <Button variant="default" onClick={() => setDialog("expected")}>
                  Expected back
                </Button>
              )}
            </Group>
          </Stack>
        </Card>
      )}
      {b && b.status === "OPEN" && bookings.length > 0 && (
        <Stack gap="xs">
          <Alert color="orange" role="status" title="Bookings to move">
            This imaging machine is out of service, so nothing new can be booked on it. These studies are still booked on it. The radiology desk moves each to another machine.
          </Alert>
          <Table withTableBorder aria-label="Bookings to move">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Starts</Table.Th>
                <Table.Th>Ends</Table.Th>
                <Table.Th>Study</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {bookings.map((x) => (
                <Table.Tr key={x.bookingId}>
                  <Table.Td>{formatInstant(x.startsAt)}</Table.Td>
                  <Table.Td>{formatInstant(x.endsAt)}</Table.Td>
                  <Table.Td>{x.studyName}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Stack>
      )}
      {b && b.status === "OPEN" && bookings.length === 0 && query.isSuccess && (
        <Text size="sm" c="dimmed" role="status">
          No study is booked on a machine linked to this asset after the start.
        </Text>
      )}
      {dialog === "back" && b && <BackInServiceDialog opened breakdown={b} onClose={() => setDialog(null)} onDone={() => setDialog(null)} />}
      {dialog === "expected" && b && <ExpectedBackDialog opened breakdown={b} onClose={() => setDialog(null)} onDone={() => setDialog(null)} />}
    </Stack>
  );
}
