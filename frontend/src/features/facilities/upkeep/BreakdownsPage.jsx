// Breakdowns (/facilities/breakdowns, facilities.asset.read): open ones first, then the newest (POST /facilities/breakdowns/search), with a link to the
// Downtime report. Logging a breakdown and Back in service are on the asset's page and on the breakdown's own page.
import { useState } from "react";
import { Anchor, Badge, Button, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { breakdownStatusWords } from "../words.js";
import { KindSelect, UnitSelect } from "./filters.jsx";
import { AssetLink, minutesText, QueryState, ShowMore } from "./parts.jsx";
import { useBreakdowns } from "./upkeep.queries.js";

const STATUS_OPTIONS = [
  { value: "ALL", label: "Open and back in service" },
  { value: "OPEN", label: "Open" },
  { value: "REPAIRED", label: "Back in service" },
];

export function BreakdownsPage() {
  const [status, setStatus] = useState("ALL");
  const [kind, setKind] = useState("");
  const [unitId, setUnitId] = useState("");
  const query = useBreakdowns({ status, kind, unitId });
  const rows = query.data?.items ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader
        title="Breakdowns"
        action={
          <Button component={Link} to="/facilities/downtime" variant="default">
            Downtime report
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          Equipment that is out of service, then recent breakdowns with their downtime. Log a breakdown on the asset's page.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect label="State" data={STATUS_OPTIONS} value={status} onChange={(e) => setStatus(e.currentTarget.value)} w={240} />
        <KindSelect value={kind} onChange={setKind} />
        <UnitSelect value={unitId} onChange={setUnitId} />
      </Group>
      <QueryState query={query} what="breakdowns" />
      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No breakdown matches.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Breakdowns">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Asset</Table.Th>
              <Table.Th>Unit</Table.Th>
              <Table.Th>Started</Table.Th>
              <Table.Th>Expected back</Table.Th>
              <Table.Th>Down</Table.Th>
              <Table.Th>What is wrong</Table.Th>
              <Table.Th>State</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((b) => (
              <Table.Tr key={b.id}>
                <Table.Td>
                  <AssetLink asset={b.asset} />
                </Table.Td>
                <Table.Td>{b.asset.unit.name}</Table.Td>
                <Table.Td>
                  <Anchor component={Link} to={`/facilities/breakdowns/${b.id}`} size="sm">
                    {formatInstant(b.startedAt)}
                  </Anchor>
                </Table.Td>
                <Table.Td>{b.status === "OPEN" ? (b.expectedBackAt ? formatInstant(b.expectedBackAt) : "Not known") : "-"}</Table.Td>
                <Table.Td>{minutesText(b.downtimeMinutes)}</Table.Td>
                <Table.Td>{b.description}</Table.Td>
                <Table.Td>
                  <Badge color={b.status === "OPEN" ? "red" : "green"} variant="light">
                    {breakdownStatusWords(b.status)}
                  </Badge>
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
