// The Emergency board (/ed/board): every open case, sorted Red, Yellow, Green, then not yet triaged, earlier arrival
// first (the server sorts; POST /ed/board, read again every 30 seconds with the passive header).
//
// Each row shows the patient, the category, the MLC badge (never a detail), when the patient arrived and how long ago,
// the time from arrival to triage, the time from arrival to a doctor (or "waiting N min (target M)", in red once the
// category's target is passed), the doctor and the state. A case drops off the board 2 hours after hand-over.
// The footer gives today's arrivals, the count by disposition and the conversion rate.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Switch, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { BOARD_HANDED_OVER_EXTENDED_HOURS, BOARD_HANDED_OVER_HOURS, BOARD_REFRESH_SECONDS, DISPOSITION_KINDS } from "@his/shared/emergency-rules";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatTime } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { StaffThisShiftCard } from "../../workforce/index.js";
import { ED_PERMISSIONS } from "../permissions.js";
import { useBoard, useToday } from "../emergency.queries.js";
import { ageSexText, CategoryBadge, MlcBadge, StateBadge, UhidText, UnknownBadge } from "../parts.jsx";
import { dispositionWords, minutesWords } from "../words.js";


/** The "arrival to doctor" cell: minutes, or "waiting N min (target M)" (red once over the target). */
export function DoctorWait({ row }) {
  if (row.arrivalToDoctorMinutes !== null && row.arrivalToDoctorMinutes !== undefined) return <Text size="sm">{minutesWords(row.arrivalToDoctorMinutes)}</Text>;
  if (!row.category) return <Text size="sm" c="dimmed">waiting {minutesWords(row.minutesSinceArrival)}</Text>;
  const text = `waiting ${minutesWords(row.minutesSinceArrival)} (target ${minutesWords(row.targetMinutes ?? 0)})`;
  return row.overdue ? (
    <Text size="sm" c="red.8" fw={700} data-overdue="true">
      {text}
    </Text>
  ) : (
    <Text size="sm">{text}</Text>
  );
}

function TriageWait({ row }) {
  if (row.arrivalToTriageMinutes !== null && row.arrivalToTriageMinutes !== undefined) return <Text size="sm">{minutesWords(row.arrivalToTriageMinutes)}</Text>;
  return (
    <Text size="sm" c="dimmed">
      waiting {minutesWords(row.minutesSinceArrival)}
    </Text>
  );
}

function TodayFooter() {
  const today = useToday();
  const t = today.data;
  if (today.isError && !t) {
    return (
      <Alert color="orange" role="status">
        Today&apos;s counts could not be read: {describeError(today.error).message}
      </Alert>
    );
  }
  if (!t) return null;
  return (
    <Card withBorder aria-label="Today's counts">
      <Stack gap="xs">
        <Group gap="lg" wrap="wrap">
          <Text size="sm">
            Arrivals today: <strong>{t.arrivals}</strong>
          </Text>
          <Text size="sm">
            Open now: <strong>{t.open}</strong>
          </Text>
          <Text size="sm">
            Conversion rate: <strong>{t.conversionRatePercent === null || t.conversionRatePercent === undefined ? "no arrivals yet" : `${t.conversionRatePercent}%`}</strong>
          </Text>
        </Group>
        <Group gap="md" wrap="wrap" aria-label="Disposition counts">
          {DISPOSITION_KINDS.map((k) => (
            <Text key={k} size="sm">
              {dispositionWords(k)}: <strong>{t.byDisposition?.[k] ?? 0}</strong>
            </Text>
          ))}
        </Group>
        <Text size="xs" c="dimmed">
          The conversion rate is the patients admitted, sent home or sent to OPD, out of all arrivals today.
        </Text>
      </Stack>
    </Card>
  );
}

const BOARD_WIDER_HOURS = BOARD_HANDED_OVER_EXTENDED_HOURS;

export function BoardPage() {
  const { can } = useAuth();
  const [includeHandedOver, setIncludeHandedOver] = useState(false);
  const board = useBoard({ includeHandedOver });
  const rows = board.data?.cases ?? [];
  return (
    <Stack maw={1300}>
      <PageHeader
        title="Emergency board"
        action={
          <>
            {can(ED_PERMISSIONS.caseRegister) && (
              <Button component={Link} to="/ed/arrival">
                New arrival
              </Button>
            )}
            <Button variant="default" loading={board.isFetching && !board.isLoading} onClick={() => board.refetch()}>
              Refresh
            </Button>
          </>
        }
      >
        <Text size="sm" c="dimmed">
          Every open emergency case: Red first, then Yellow, Green and the patients not yet triaged. The board updates every {BOARD_REFRESH_SECONDS} seconds. A case
          leaves the board {BOARD_HANDED_OVER_HOURS} hours after the hand-over.
        </Text>
      </PageHeader>
      <Switch
        label={`Also show the cases handed over in the last ${BOARD_WIDER_HOURS} hours`}
        checked={includeHandedOver}
        onChange={(e) => setIncludeHandedOver(e.currentTarget.checked)}
      />
      {board.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {board.isError && !board.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(board.error).message}</Text>
            <Button size="xs" onClick={() => board.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {board.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No emergency case is open.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Emergency cases">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Category</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Arrived</Table.Th>
              <Table.Th>Arrival to triage</Table.Th>
              <Table.Th>Arrival to doctor</Table.Th>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>State</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.encounterId} data-overdue={r.overdue ? "true" : undefined} bg={r.overdue ? "var(--mantine-color-red-0)" : undefined}>
                <Table.Td>
                  <CategoryBadge category={r.category} name={r.categoryName} />
                </Table.Td>
                <Table.Td>
                  <Group gap={6}>
                    <Anchor component={Link} to={`/ed/cases/${r.encounterId}`} fw={600} aria-label={`Open the case of ${r.patient.fullName}`}>
                      {r.patient.fullName}
                    </Anchor>
                    {r.isMlc && <MlcBadge />}
                    {r.patient.isUnknown && <UnknownBadge />}
                  </Group>
                  <Text size="xs" c="dimmed">
                    {ageSexText(r.patient)} · <UhidText uhid={r.patient.uhid} /> · visit {r.visitNo}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{formatTime(r.arrivedAt)}</Text>
                  <Text size="xs" c="dimmed">
                    {minutesWords(r.minutesSinceArrival)} ago
                  </Text>
                </Table.Td>
                <Table.Td>
                  <TriageWait row={r} />
                </Table.Td>
                <Table.Td>
                  <DoctorWait row={r} />
                  {r.overdue && (
                    <Badge color="red" variant="filled" size="sm">
                      Overdue
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{r.doctor?.fullName ?? <Text c="dimmed" size="sm">No doctor yet</Text>}</Table.Td>
                <Table.Td>
                  <StateBadge row={r} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <StaffThisShiftCard unitKind="EMERGENCY" />
      <TodayFooter />
    </Stack>
  );
}
