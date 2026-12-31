// Beds to clean (housekeeping, Admission 8; GET /inpatient/beds/to-clean): the beds To clean and Cleaning in the user's
// wards, the longest waiting first. Start cleaning moves a bed to Cleaning; Mark ready makes it Vacant. Read again
// every 20 seconds. No patient and no money is on this screen.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { BOARD_POLL_MS, useBedAction, useBedsToClean } from "../inpatient.queries.js";
import { admissionRefusalText, bedStateWords, readRefusalText, waitingWords } from "../words.js";

// Written out here: the colour contrast check reads the names in the file.
const BED_STATE_COLOR = Object.freeze({ VACANT_CLEAN: "green", RESERVED: "blue", OCCUPIED: "red", VACANT_DIRTY: "orange", CLEANING: "yellow", BLOCKED: "gray" });

export function BedsToCleanPage() {
  const query = useBedsToClean();
  const action = useBedAction();
  const [busy, setBusy] = useState(null);
  const rows = query.data?.beds ?? [];
  function run(row, path) {
    setBusy(row.bed.id);
    action.mutate({ bedId: row.bed.id, action: path, body: { version: row.version } }, { onSettled: () => setBusy(null) });
  }
  return (
    <Stack maw={1000}>
      <PageHeader title="Beds to clean">
        <Text size="sm" c="dimmed">
          Beds left dirty and beds being cleaned, the longest waiting first. The list updates every {BOARD_POLL_MS / 1000} seconds.
        </Text>
      </PageHeader>
      {query.error && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{readRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {action.isError && (
        <Alert color="red" role="alert">
          {admissionRefusalText(action.error)}
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No bed needs cleaning.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped aria-label="Beds to clean">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Bed</Table.Th>
              <Table.Th>Ward</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th ta="right">Waiting</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.bed.id}>
                <Table.Td fw={600}>{r.bed.code}</Table.Td>
                <Table.Td>{r.bed.unitName}</Table.Td>
                <Table.Td>
                  <Badge color={BED_STATE_COLOR[r.state]} variant="light">
                    {bedStateWords(r.state)}
                  </Badge>
                </Table.Td>
                <Table.Td ta="right">{waitingWords(r.waitingMinutes)}</Table.Td>
                <Table.Td ta="right">
                  {r.state === "VACANT_DIRTY" ? (
                    <Button size="xs" loading={busy === r.bed.id} onClick={() => run(r, "cleaning/start")} aria-label={`Start cleaning bed ${r.bed.code}`}>
                      Start cleaning
                    </Button>
                  ) : (
                    <Button size="xs" loading={busy === r.bed.id} onClick={() => run(r, "cleaning/done")} aria-label={`Mark bed ${r.bed.code} ready`}>
                      Mark ready
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
