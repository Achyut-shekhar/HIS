// Extra cleaning (/facilities/cleaning/extra, facilities.cleaning.request): a nurse asks for an extra cleaning of an area of their unit (for example after a
// spill) and sees the state of the extra cleanings of their units over the last 7 days (POST /facilities/cleaning/rounds/search with kind EXTRA).
import { useState } from "react";
import { Alert, Button, Stack, Table, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { extraUrgencyWords } from "../words.js";
import { useCleaningLookups, useCleaningRounds } from "./cleaning.queries.js";
import { AskDialog } from "./dialogs.jsx";
import { QueryState, RoundStateBadges, ShowMore } from "./parts.jsx";

export function ExtraPage() {
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState(null);
  const lookups = useCleaningLookups();
  const query = useCleaningRounds({ day: "LAST_7_DAYS", kind: "EXTRA" });
  const rounds = query.data?.items ?? [];
  const units = (lookups.data?.units ?? []).filter((u) => u.mayRequest);
  return (
    <Stack maw={1100}>
      <PageHeader title="Extra cleaning" action={units.length > 0 ? <Button onClick={() => setAsking(true)}>Ask for cleaning</Button> : null}>
        <Text size="sm" c="dimmed">
          Ask for an extra cleaning of an area in your unit, for example after a spill. The extra cleanings of your units in the last 7 days are below.
        </Text>
      </PageHeader>
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <QueryState query={query} what="the extra cleanings" />
      {query.isSuccess && rounds.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No extra cleaning was asked for in the last 7 days.
        </Text>
      )}
      {rounds.length > 0 && (
        <Table withTableBorder aria-label="Extra cleanings">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Area</Table.Th>
              <Table.Th>How soon</Table.Th>
              <Table.Th>Why</Table.Th>
              <Table.Th>Asked</Table.Th>
              <Table.Th>State</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rounds.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>
                  {r.area.name}
                  <Text size="xs" c="dimmed">
                    {r.area.unit.name}
                  </Text>
                </Table.Td>
                <Table.Td>{r.urgency ? extraUrgencyWords(r.urgency) : ""}</Table.Td>
                <Table.Td>{r.requestReason}</Table.Td>
                <Table.Td>
                  {formatInstant(r.requestedAt)}
                  <Text size="xs" c="dimmed">
                    {r.requestedBy?.fullName}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <RoundStateBadges round={r} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
      {asking && (
        <AskDialog
          opened
          units={units}
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            setNotice("Cleaning is asked for. It is due now.");
          }}
        />
      )}
    </Stack>
  );
}
