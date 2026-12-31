// Scorecards (/mis/scorecards): pick a month, then the doctors in the caller's scope: the medical superintendent and the president see every doctor, a head of
// department the doctors of their own department, and only after the pack is released (the medical superintendent from the day it is built).
import { useState } from "react";
import { Anchor, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { monthLabel } from "@his/shared/kpi-rules";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { MIS_PATHS } from "./mis-paths.js";
import { usePacks, useScorecards } from "./mis.queries.js";
import { QueryState, ShowMore } from "./parts.jsx";

export function ScorecardsPage() {
  const packsQuery = usePacks();
  const packs = packsQuery.data?.pages.flatMap((p) => p.packs) ?? [];
  const [chosen, setChosen] = useState(null);
  const packId = chosen ?? packs[0]?.id ?? null;
  const list = useScorecards(packId);
  const rows = list.data?.pages.flatMap((p) => p.scorecards) ?? [];
  const label = (p) => `${monthLabel(p.month)}${p.audience === "SHADOW" ? " (shadow)" : p.released ? "" : " (not yet shared)"}`;
  return (
    <Stack maw={1000}>
      <PageHeader title="Scorecards">
        <Text size="sm" c="dimmed">
          The monthly scorecards of the doctors you may see. A department figure appears on a scorecard only when the department has at least 3 doctors with one.
        </Text>
      </PageHeader>
      <QueryState query={packsQuery} what="the months" />
      {packsQuery.data && packs.length === 0 && <Text>No monthly pack is available to you yet.</Text>}
      {packs.length > 0 && <NativeSelect label="Month" name="month" value={packId ?? ""} data={packs.map((p) => ({ value: p.id, label: label(p) }))} onChange={(e) => setChosen(e.currentTarget.value)} maw={320} />}
      <ShowMore query={packsQuery} />
      {packId && <QueryState query={list} what="the scorecards" />}
      {list.data && rows.length === 0 && <Text>No doctor's scorecard is available to you for this month.</Text>}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Doctors">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Queries</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>
                  <Anchor component={Link} to={MIS_PATHS.scorecardOne(r.id)}>
                    {r.doctor.fullName}
                  </Anchor>
                </Table.Td>
                <Table.Td>{r.departmentName ?? "-"}</Table.Td>
                <Table.Td>{r.queryCount}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={list} />
    </Stack>
  );
}
