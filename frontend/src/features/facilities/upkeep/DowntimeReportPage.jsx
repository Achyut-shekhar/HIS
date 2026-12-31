// Downtime report (/facilities/downtime, facilities.asset.read): for a month, per asset the number of breakdowns, the downtime and the uptime percentage, and
// the same by kind and category for the whole hospital (GET /facilities/downtime/report?month=YYYY-MM&kind=). The running month counts to now.
import { useState } from "react";
import { Group, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { hospitalDate } from "@his/shared/dates";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { assetCategoryWords, assetKindWords } from "../words.js";
import { KindSelect } from "./filters.jsx";
import { AssetLink, minutesText, QueryState } from "./parts.jsx";
import { useDowntimeReport } from "./upkeep.queries.js";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const percent = (n) => `${n.toFixed(1)}%`;

export function DowntimeReportPage() {
  const [month, setMonth] = useState(() => hospitalDate().slice(0, 7));
  const [kind, setKind] = useState("");
  const valid = MONTH.test(month);
  const query = useDowntimeReport(valid ? month : hospitalDate().slice(0, 7), kind);
  const data = valid ? query.data : undefined;
  return (
    <Stack maw={1100}>
      <PageHeader title="Downtime report" parents={[{ label: "Breakdowns", to: "/facilities/breakdowns" }]}>
        <Text size="sm" c="dimmed">
          How long equipment was out of service in a month, and what share of the month it was in service.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput type="month" label="Month" value={month} onChange={(e) => setMonth(e.currentTarget.value)} error={valid ? undefined : "Choose a month"} w={200} />
        <KindSelect value={kind} onChange={setKind} />
      </Group>
      {valid && <QueryState query={query} what="the report" />}
      {data && (
        <>
          <Title order={3} size="h4">
            By kind and category
          </Title>
          {data.groups.length === 0 ? (
            <Text size="sm" c="dimmed" role="status">
              No asset to report on.
            </Text>
          ) : (
            <Table withTableBorder aria-label="Downtime by kind and category">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Kind</Table.Th>
                  <Table.Th>Category</Table.Th>
                  <Table.Th>Assets</Table.Th>
                  <Table.Th>Breakdowns</Table.Th>
                  <Table.Th>Downtime</Table.Th>
                  <Table.Th>Uptime</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.groups.map((g) => (
                  <Table.Tr key={`${g.kind}-${g.category}`}>
                    <Table.Td>{assetKindWords(g.kind)}</Table.Td>
                    <Table.Td>{assetCategoryWords(g.category)}</Table.Td>
                    <Table.Td>{g.assetCount}</Table.Td>
                    <Table.Td>{g.breakdowns}</Table.Td>
                    <Table.Td>{minutesText(g.downtimeMinutes)}</Table.Td>
                    <Table.Td>{percent(g.uptimePercent)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          <Title order={3} size="h4">
            By asset
          </Title>
          {data.assets.length === 0 ? (
            <Text size="sm" c="dimmed" role="status">
              No asset had a breakdown in this month.
            </Text>
          ) : (
            <Table withTableBorder aria-label="Downtime by asset">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Asset</Table.Th>
                  <Table.Th>Unit</Table.Th>
                  <Table.Th>Breakdowns</Table.Th>
                  <Table.Th>Downtime</Table.Th>
                  <Table.Th>Uptime</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.assets.map((a) => (
                  <Table.Tr key={a.asset.id}>
                    <Table.Td>
                      <AssetLink asset={a.asset} />
                    </Table.Td>
                    <Table.Td>{a.asset.unit.name}</Table.Td>
                    <Table.Td>{a.breakdowns}</Table.Td>
                    <Table.Td>{minutesText(a.downtimeMinutes)}</Table.Td>
                    <Table.Td>{percent(a.uptimePercent)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </>
      )}
    </Stack>
  );
}
