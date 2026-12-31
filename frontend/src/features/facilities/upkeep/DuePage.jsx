// PM and calibration due (/facilities/upkeep/due, facilities.asset.read): one row per asset and kind of upkeep that is overdue or due within 14 days, overdue
// first (POST /facilities/upkeep/due/search). Overdue is a flag only: the equipment is not blocked from use. The server narrows the rows to what the user may see.
import { useState } from "react";
import { Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { DUE_FLAGS } from "@his/shared/facilities-rules";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { assetFlagWords, assetStatusWords } from "../words.js";
import { CategorySelect, KindSelect, UnitSelect } from "./filters.jsx";
import { AssetLink, daysLeftText, FlagBadges, QueryState, ShowMore } from "./parts.jsx";
import { useUpkeepDue } from "./upkeep.queries.js";

export function DuePage() {
  const [kind, setKind] = useState("");
  const [unitId, setUnitId] = useState("");
  const [category, setCategory] = useState("");
  const [flag, setFlag] = useState("");
  const query = useUpkeepDue({ kind, unitId, category, flag });
  const rows = query.data?.items ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader title="PM and calibration due">
        <Text size="sm" c="dimmed">
          Preventive maintenance and calibration that is overdue or due within 14 days. Overdue equipment is flagged only; it is not blocked from use.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <KindSelect value={kind} onChange={(v) => { setKind(v); setCategory(""); }} />
        <UnitSelect value={unitId} onChange={setUnitId} />
        <CategorySelect kind={kind} value={category} onChange={setCategory} />
        <NativeSelect label="Flag" data={[{ value: "", label: "Every flag" }, ...DUE_FLAGS.map((f) => ({ value: f, label: assetFlagWords(f) }))]} value={flag} onChange={(e) => setFlag(e.currentTarget.value)} w={240} />
      </Group>
      <QueryState query={query} what="what is due" />
      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          Nothing is overdue or due soon.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="PM and calibration due">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Asset</Table.Th>
              <Table.Th>Unit and place</Table.Th>
              <Table.Th>What</Table.Th>
              <Table.Th>Due on</Table.Th>
              <Table.Th>Last done</Table.Th>
              <Table.Th>Flag</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={`${r.asset.id}-${r.dueKind}`}>
                <Table.Td>
                  <AssetLink asset={r.asset} />
                  {r.asset.status !== "IN_SERVICE" && (
                    <Text size="xs" c="dimmed">
                      {assetStatusWords(r.asset.status)}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  {r.asset.unit.name}, {r.asset.place}
                </Table.Td>
                <Table.Td>{r.dueKind === "PM" ? "Preventive maintenance" : "Calibration"}</Table.Td>
                <Table.Td>
                  {formatDay(r.dueOn)}
                  <Text size="xs" c="dimmed">
                    {daysLeftText(r.daysLeft)}
                  </Text>
                </Table.Td>
                <Table.Td>{r.lastDoneOn ? formatDay(r.lastDoneOn) : "Never"}</Table.Td>
                <Table.Td>
                  <FlagBadges flags={[r.flag]} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
    </Stack>
  );
}
