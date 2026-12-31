// My shifts for the next 4 weeks (GET /hr/me/shifts), each with Propose a swap where the server says it can be (youCan.proposeSwap).
import { useState } from "react";
import { Badge, Button, Card, Stack, Table, Text, Title } from "@mantine/core";
import { addDays, hospitalDate } from "@his/shared/dates";
import { entrySourceWords } from "../words.js";
import { QueryState, shiftLabel, timesOf } from "../leave/parts.jsx";
import { useMyShifts } from "../leave/leave.queries.js";
import { formatDay } from "../../../shared/when.js";
import { ProposeSwapDialog } from "./ProposeSwapDialog.jsx";

export const SHIFT_WINDOW_DAYS = 28;

export function MyShiftsCard({ today = hospitalDate(new Date()) }) {
  const shifts = useMyShifts({ from: today, to: addDays(today, SHIFT_WINDOW_DAYS - 1) });
  const [swapFor, setSwapFor] = useState(null);
  const rows = shifts.data?.shifts ?? [];
  return (
    <Card withBorder aria-label="My shifts">
      <Stack gap="sm">
        <Title order={3} size="h4">
          My shifts, next 4 weeks
        </Title>
        <QueryState query={shifts} what="your shifts" />
        {shifts.isSuccess && rows.length === 0 && (
          <Text size="sm" c="dimmed" role="status">
            You have no published shift in the next 4 weeks.
          </Text>
        )}
        {rows.length > 0 && (
          <Table withTableBorder aria-label="My shifts, next 4 weeks">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Day</Table.Th>
                <Table.Th>Shift</Table.Th>
                <Table.Th>Time</Table.Th>
                <Table.Th>Where</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((s) => (
                <Table.Tr key={s.entryId}>
                  <Table.Td>{formatDay(s.date)}</Table.Td>
                  <Table.Td>{shiftLabel(s.shift)}</Table.Td>
                  <Table.Td>{timesOf(s)}</Table.Td>
                  <Table.Td>{s.scopeName}</Table.Td>
                  <Table.Td>
                    {s.status === "ON_LEAVE" ? (
                      <Badge color="gray" variant="light">
                        On leave
                      </Badge>
                    ) : (
                      <Text span size="sm">
                        On duty{s.source === "PLANNED" ? "" : ` (${entrySourceWords(s.source).toLowerCase()})`}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    {s.youCan.proposeSwap && (
                      <Button size="xs" variant="light" aria-label={`Propose a swap for ${formatDay(s.date)}, ${shiftLabel(s.shift)}`} onClick={() => setSwapFor(s)}>
                        Propose a swap
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
      {swapFor && <ProposeSwapDialog shift={swapFor} onClose={() => setSwapFor(null)} />}
    </Card>
  );
}
