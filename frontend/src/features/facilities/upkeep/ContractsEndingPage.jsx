// Contracts ending (/facilities/upkeep/contracts-ending, facilities.asset.read): service contracts that end in the next 60 days and, unless hidden, those that
// ended in the last 30 (POST /facilities/contracts/ending/search), fewest days left first. A contract is recorded on the asset's page.
import { useState } from "react";
import { Checkbox, Group, Stack, Table, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { contractKindWords } from "../words.js";
import { KindSelect, UnitSelect } from "./filters.jsx";
import { AssetLink, QueryState, ShowMore } from "./parts.jsx";
import { useContractsEnding } from "./upkeep.queries.js";

const endText = (days) => (days < 0 ? `Ended ${-days} ${-days === 1 ? "day" : "days"} ago` : days === 0 ? "Ends today" : `Ends in ${days} ${days === 1 ? "day" : "days"}`);

export function ContractsEndingPage() {
  const [kind, setKind] = useState("");
  const [unitId, setUnitId] = useState("");
  const [includeEnded, setIncludeEnded] = useState(true);
  const query = useContractsEnding({ kind, unitId, includeEnded });
  const rows = query.data?.items ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader title="Contracts ending">
        <Text size="sm" c="dimmed">
          Warranties and service contracts that end within 60 days, and those that ended in the last 30. Record the renewal on the asset's page.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <KindSelect value={kind} onChange={setKind} />
        <UnitSelect value={unitId} onChange={setUnitId} />
        <Checkbox label="Show contracts that already ended" checked={includeEnded} onChange={(e) => setIncludeEnded(e.currentTarget.checked)} />
      </Group>
      <QueryState query={query} what="contracts" />
      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No contract ends soon.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Contracts ending">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Asset</Table.Th>
              <Table.Th>Unit</Table.Th>
              <Table.Th>Contract</Table.Th>
              <Table.Th>Vendor</Table.Th>
              <Table.Th>Ends on</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.contract.id}>
                <Table.Td>
                  <AssetLink asset={r.asset} />
                </Table.Td>
                <Table.Td>{r.asset.unit.name}</Table.Td>
                <Table.Td>
                  {contractKindWords(r.contract.kind)}
                  {r.contract.contractNumber ? ` ${r.contract.contractNumber}` : ""}
                </Table.Td>
                <Table.Td>{r.contract.vendor.name}</Table.Td>
                <Table.Td>
                  {formatDay(r.contract.endsOn)}
                  <Text size="xs" c={r.daysLeft < 0 ? "red" : "dimmed"}>
                    {endText(r.daysLeft)}
                  </Text>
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
